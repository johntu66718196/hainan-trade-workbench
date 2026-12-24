"""TASK-027. Import quote comparison from the real home page, isolated Chrome only."""
import argparse
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_document_field

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
AUTO = QA["QUOTE"]
BASE = "http://127.0.0.1:8875/"
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。两家报价的运输范围不同，请按同一收货点比价。"
AMOUNT = '#work [data-value="imported"]'
DIALOG = "dialog#supply-compare"
OPEN = "[data-offers-open]"
NEXT = '#controls [data-action="next"]:visible'
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()
STEPS = {
    "batch": ("item", "qty", "unit"),
    "goal": ("place", "deadline", "common"),
    "priceA": ("currencyA", "priceA", "fxA"),
    "carriageA": ("freightA", "insuranceA"),
    "portA": ("portA", "truckA", "taxA"),
    "termsA": ("daysA", "advanceA", "labelA"),
    "priceB": ("currencyB", "priceB", "fxB"),
    "carriageB": ("freightB", "insuranceB"),
    "portB": ("portB", "truckB", "taxB"),
    "termsB": ("daysB", "advanceB", "labelB"),
    "scope": ("scope",),
    "result": (),
}
OFFER = dict(item="6205-2RS 密封轴承，同图号、同验收要求", qty="1200", unit="套",
             place="海口工厂收货区", deadline="20", common="600", scope="same",
             labelA="横滨交运", currencyA="JPY", priceA="1100", fxA="0.047", freightA="7200",
             insuranceA="360", portA="1200", truckA="1500", taxA="2100", daysA="18", advanceA="30",
             labelB="洋浦转运", currencyB="USD", priceB="8", fxB="7.10", freightB="0",
             insuranceB="0", portB="900", truckB="1600", taxB="2600", daysB="22", advanceB="100")


def money(text):
    plain = re.sub(r"(?<=\d)[,，](?=\d{3}(?!\d))", "", text)
    return {Decimal(n) * (10000 if unit else 1)
            for n, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(万)?", plain)}


def offline():
    # Compute from the original inquiry, without relying on production JavaScript.
    expected = {"A": [62040, 69600, 72900, 75000, 18612, 2],
                "B": [68160, 68160, 71260, 73860, 68160, -2]}
    covered = [k for fields in STEPS.values() for k in fields]
    if sorted(covered) != sorted(OFFER) or max(map(len, STEPS.values())) > 3:
        raise AssertionError("字段分组不完整或超过三项")
    for side, oracle in expected.items():
        def n(key):
            return Decimal(OFFER[key + side])
        gross = Decimal(OFFER["qty"]) * n("price") * n("fx")
        document = gross + n("freight") + n("insurance")
        subtotal = document + n("port") + n("truck") + Decimal(OFFER["common"])
        actual = [gross, document, subtotal, subtotal + n("tax"), gross * n("advance") / 100,
                  Decimal(OFFER["deadline"]) - n("days")]
        if actual != oracle:
            raise AssertionError((side, actual, oracle))
    gap = [a-b for a, b in zip(expected["A"], expected["B"])]
    if gap[2:5] != [1640, 1140, -49548]:
        raise AssertionError(gap)
    if money("6.96 万元、75,000.00、73，860、1,140") != {69600, 75000, 73860, 1140}:
        raise AssertionError("金额读数")
    return dict(story=STORY, values=OFFER, expected=expected, gap=gap, script=SCRIPT,
                order=["货款", "单据", "小计", "到厂", "首付", "剩余天数"], status="PASS")


def order_id(page):
    return parse_qs(urlsplit(page.url).query)["order"][0]


def same_value(actual, expected):
    numeric = r"\d+(?:\.\d+)?"
    if all(re.fullmatch(numeric, v) for v in (actual, expected)):
        return Decimal(actual) == Decimal(expected)
    return actual == expected


class Offers:
    # Reuse the evidence format, without installing an invitation dismissal handler.
    check = QA["Run"].check
    capture = QA["Run"].capture

    def __init__(self, page, folder, data):
        self.page, self.folder, self.data = page, folder, data
        self.steps = data["steps"]
        self.dialog = page.locator(DIALOG)

    def field(self, key):
        return self.dialog.locator(f'[data-offer-field="{key}"]')

    def step(self, name):
        expect(self.dialog).to_be_visible()
        expect(self.dialog).to_have_attribute("data-offer-step", name)

    def inspect(self, tag, step):
        self.step(step)
        # Check visible business inputs even if a newly introduced field lacks data-offer-field.
        controls = self.dialog.locator("input:visible, select:visible, textarea:visible").evaluate_all(
            """els=>els.filter(e=>!e.closest('#tariff-companion')).map(e=>({
              key:e.dataset.offerField || e.id || e.name || e.tagName, value:e.value
            }))""")
        actual = [c["key"] for c in controls]
        expected = list(STEPS[step])
        if step in ("priceA", "priceB") and self.field("currency" + step[-1]).input_value() == "CNY":
            expected.remove("fx" + step[-1])
        self.check(tag + "可见字段", sorted(actual), sorted(expected))
        self.check(tag + "至多三项", len(actual) <= 3, True)
        self.data["panels"].append(dict(tag=tag, step=step, controls=controls))
        return controls

    def shot(self, tag, step):
        controls = self.inspect(tag, step)
        width = self.dialog.evaluate("el=>Math.max(el.scrollWidth-el.clientWidth,document.documentElement.scrollWidth-innerWidth)")
        self.check(tag + "无横向溢出", width <= 1, True)
        self.check(tag + "同一订单", order_id(self.page), self.data["order"])
        text = self.dialog.inner_text()
        assistant = self.dialog.locator("#tariff-companion")
        if assistant.is_visible():
            text = text.replace(assistant.inner_text(), "")
        self.capture(tag, step=step, controls=controls, text=text, overflow=width)
        return text

    def fill(self, name, values):
        self.inspect(name + "进入", name)
        for key in STEPS[name]:
            if key not in values:
                continue
            target = self.field(key)
            expect(target).to_be_visible()
            value = values[key]
            if target.evaluate("el=>el.tagName") == "SELECT":
                target.select_option(value)
            else:
                target.fill(value)
                target.press("Tab")
            actual = self.field(key).input_value()
            self.check(key + "输入值 " + value, same_value(actual, value), True)
            self.inspect(name + "修改" + key, name)

    def jump(self, name):
        panel = self.dialog.locator("details[data-offer-jump]")
        if panel.get_attribute("open") is None:
            panel.locator(":scope > summary").click()
        panel.locator(f'[data-offer-go="{name}"]').click()
        self.step(name)

    def enter(self):
        p = self.page
        p.goto(BASE + "?journey=new", wait_until="domcontentloaded")
        QA["COMMON"]["skip_opening"](p)
        p.locator("#story").fill(STORY)
        expect(p.locator(NEXT)).to_contain_text("询价比价或逐项核对")
        self.capture("首页逐项进口", story=p.locator("#story").input_value())
        p.locator(NEXT).click()
        expect(p.locator("body")).to_have_attribute("data-page", "1")
        self.capture("进口业务选择")
        p.locator(NEXT).first.click()
        expect(p.locator("body")).to_have_attribute("data-page", "2")
        expect(p.locator(AMOUNT)).to_be_visible()
        self.data["order"] = order_id(p)
        self.check("未填整批金额", p.locator(AMOUNT).input_value(), "")
        self.capture("进口料件入口", text=p.locator("#work").inner_text())
        p.locator(OPEN).click()
        self.step("batch")
        self.shot("原始批次", "batch")

    def original(self):
        unknown = dict(OFFER, freightB="", insuranceB="")
        for name in STEPS:
            if name == "result":
                break
            if name == "carriageB":
                for key in STEPS[name]:
                    self.check(key + "初始未确认", self.field(key).input_value(), "")
            self.fill(name, unknown)
            self.shot(name, name)
            self.dialog.locator("[data-offer-next]").click()
        self.incomplete("乙运保均未知")
        self.dialog.locator("[data-offer-back]").click()
        self.shot("返回核对范围", "scope")
        self.check("回退保留同范围", self.field("scope").input_value(), "same")

    def cells(self, label):
        rows = self.dialog.locator("table:visible tbody tr").filter(has_text=label)
        expect(rows).to_have_count(1)
        return rows.locator("td").all_inner_texts()

    def amounts(self, tag, label, expected):
        actual = self.cells(label)
        self.check(tag + label, len(actual) == 2 and all(
            money(cell) == {Decimal(value)} for cell, value in zip(actual, expected)), True)

    def incomplete(self, tag):
        text = self.shot(tag, "result")
        self.check(tag + "暂不判总价", bool(re.search(r"暂不比较|未齐|不完整|还没填齐|待补", text)), True)
        self.check(tag + "不沿用旧到厂额及差价", sorted(map(str, money(text) & {73860, 1140})), [])
        cells = self.cells("到厂合计")
        self.check(tag + "甲仍可算", money(cells[0]) == {75000}, True)
        self.check(tag + "乙待补且无合计", "待" in cells[1] and not money(cells[1]), True)
        docs = self.dialog.locator("[data-offer-docs]")
        if docs.get_attribute("open") is None:
            docs.locator("summary").click()
        expect(docs.locator('[data-offer-use="A"]')).to_be_visible()
        self.check(tag + "不能采用不完整的乙单据", self.dialog.locator('[data-offer-use="B"]').is_visible(), False)
        expect(self.dialog.locator('[data-offer-use="B"]')).to_have_count(0)
        docs.locator("summary").click()

    def carriage(self, tag, insurance):
        self.jump("carriageB")
        self.fill("carriageB", dict(freightB="0", insuranceB=insurance))
        self.shot(tag + "乙运保", "carriageB")
        self.jump("scope")
        self.fill("scope", {"scope": "same"})
        self.dialog.locator("[data-offer-next]").click()
        self.step("result")

    def decision(self, tag):
        text = self.shot(tag, "result")
        clean = re.sub(r"[\s,，]", "", text)
        self.check(tag + "只有甲按期", bool(re.search(r"只有甲.{0,5}(?:按时|按期|赶得上)", clean)), True)
        self.check(tag + "乙便宜1140", bool(re.search(r"乙[^。]{0,14}(?:少|省|便宜)1140(?:\.00)?元", clean)), True)
        self.check(tag + "乙晚2天", bool(re.search(r"乙.{0,36}(?:晚|迟|超期)2天", clean)), True)
        self.check(tag + "差额读数", 1140 in money(text), True)
        self.amounts(tag, "到厂合计", ("75000", "73860"))
        self.amounts(tag, "每套", ("62.50", "61.55"))
        self.amounts(tag, "首笔货款", ("18612", "68160"))
        self.check(tag + "首笔乙多付", bool(re.search(r"乙首笔多付49548(?:\.00)?元", clean)), True)
        days_a, days_b = self.cells("到厂验收")
        self.check(tag + "甲第18天余2天", bool(re.search(r"18\s*天.*余\s*2\s*天", days_a)), True)
        self.check(tag + "乙第22天晚2天", bool(re.search(r"22\s*天.*晚\s*2\s*天", days_b)), True)
        details = self.dialog.locator("details:not([data-offer-jump])").filter(has_text="核对每笔费用")
        if details.get_attribute("open") is None:
            details.locator("summary").click()
        self.shot(tag + "查看明细", "result")
        breakdown = details.inner_text()
        for amount in (62040, 69600, 68160, 72900, 71260):
            self.check(tag + "明细 " + str(amount), amount in money(breakdown), True)
        details.locator("summary").click()

    def apply(self):
        p = self.page
        self.check("试算不写主单", p.locator(AMOUNT).input_value(), "")
        docs = self.dialog.locator("[data-offer-docs]")
        if docs.get_attribute("open") is None:
            docs.locator("summary").click()
        self.dialog.locator('[data-offer-use="A"]').click()
        confirm = self.dialog.locator('[data-offer-confirm="A"]')
        expect(confirm).to_be_visible()
        text = self.dialog.inner_text()
        self.capture("采用前再次确认", text=text)
        fields = self.dialog.locator("input:visible, select:visible, textarea:visible").evaluate_all(
            "els=>els.filter(e=>!e.closest('#tariff-companion')).length")
        self.check("确认页至多三项", fields <= 3, True)
        self.check("确认前明确甲的单据额", "甲" in text and 69600 in money(text), True)
        self.check("确认按钮精确采用69600", money(confirm.inner_text()) == {69600}, True)
        self.check("选中甲未确认不写入", p.locator(AMOUNT).input_value(), "")
        confirm.click()
        expect(self.dialog).to_be_hidden()
        for refresh in (False, True):
            tag = "同号刷新" if refresh else "带回进口料件"
            if refresh:
                p.reload(wait_until="domcontentloaded")
            expect(p.locator("body")).to_have_attribute("data-page", "2")
            amount = p.locator(AMOUNT)
            expect(amount).to_be_visible()
            value = amount.input_value()
            self.capture(tag, value=value, text=p.locator("#work").inner_text())
            self.check(tag + "保留原编号", order_id(p), self.data["order"])
            self.check(tag + "只带回69600", same_value(value, "69600"), True)
            self.check(tag + "不带到厂合计或乙报价", same_value(value, "75000") or same_value(value, "68160"), False)
        # Read the selected supplier's actual document through the existing visible section picker.
        for label, row in [
            ("原币货款", dict(currency="JPY", unitPrice="1100", exchange="0.047")),
            ("数量", dict(quantity="1200", unit="套")),
            ("运费", dict(freightStatus="extra", freightAmount="7200")),
            ("保险", dict(insuranceStatus="extra", insuranceAmount="360")),
        ]:
            actual = {}
            for key, expected in row.items():
                field = show_document_field(p.locator(f'[data-line-num="0"][data-line-field="{key}"]'))
                actual[key] = field.input_value()
                self.check("甲单据 " + key, same_value(actual[key], expected), True)
            self.capture("回读甲" + label, row=actual)
        self.check("回读后仍69600", same_value(p.locator(AMOUNT).input_value(), "69600"), True)

    def run(self):
        self.enter()
        self.original()
        self.carriage("确认已含", "0")
        self.decision("乙运保明确零")
        self.carriage("撤回保险", "")
        self.incomplete("乙保险重新未知")
        self.carriage("再次确认", "0")
        self.decision("恢复完整比较")
        self.apply()


def exercise(browser, proof, width):
    folder = proof / str(width)
    folder.mkdir()
    data = dict(width=width, height=844, story=STORY, script=SCRIPT, browser=browser.version,
                steps=[], panels=[], checks=[], errors=[], blocked={}, external=0, sensitive=0,
                assets={}, started=datetime.now().isoformat())
    p = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    p.set_default_timeout(7500)
    QA["serial_assets"](p.context, data)

    def observe(req):
        path = urlsplit(req.url).path
        local = req.url.startswith(BASE)
        if not local:
            data["external"] += 1
        if not local or req.method not in {"GET", "HEAD"} or path not in AUTO["PUBLIC"]:
            key = req.method + " " + (path if local else "off-origin")
            data["blocked"][key] = data["blocked"].get(key, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(v in packet or json.dumps(v)[1:-1] in packet for v in
               (STORY, OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"])):
            data["sensitive"] += 1

    p.context.on("request", observe)
    run = Offers(p, folder, data)
    try:
        run.run()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not p.is_closed():
            run.capture("执行异常", body=p.locator("body").inner_text()[:2000])
    finally:
        p.context.close()
        run.check("没有外站请求尝试", data["external"], 0)
        run.check("没有发送原句货物和地点", data["sensitive"], 0)
        run.check("完整走完十二步", sorted({row["step"] for row in data["panels"]}), sorted(STEPS))
        if any(c["ok"] != (c["actual"] == c["expected"]) for c in data["checks"]):
            data["errors"].append("断言真值和证据不一致")
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        data["finished"] = datetime.now().isoformat()
        QA["save"](folder / "result.json", data)
    print(width, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, order=data.get("order"), file=folder.name + "/result.json", failed=failed,
                status=data["status"], shots=len(data["steps"]), checks=len(data["checks"]),
                observations=len(data["panels"]), maxVisible=max((len(s["controls"]) for s in data["panels"]), default=0))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline-check", action="store_true")
    parser.add_argument("--widths", type=int, nargs="+", choices=(390, 1440), default=[390, 1440])
    args = parser.parse_args()
    proof = ROOT / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    QA["save"](proof / "offline.json", offline())
    print("PASS offline fixtures only", flush=True)
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", script=SCRIPT, runs=[])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in dict.fromkeys(args.widths):
                index["runs"].append(exercise(browser, proof, width))
                QA["save"](proof / "index.json", index)
        finally:
            browser.close()
    runs = index["runs"]
    ok = all(r["status"] == "PASS" for r in runs) and len({r["order"] for r in runs}) == len(runs)
    index["status"] = "PASS" if ok else "FAIL"
    QA["save"](proof / "index.json", index)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
