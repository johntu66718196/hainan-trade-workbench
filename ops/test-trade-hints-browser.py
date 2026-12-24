"""TASK-027. Explicit batch suggestions only on the current page of a synthetic I/F/T order."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from unicodedata import normalize
from urllib.parse import quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
EARLY = runpy.run_path(str(OPS / "test-early-inquiry-browser.py"))
ACTIONS = runpy.run_path(str(OPS / "test-trade-actions-browser.py"))
CAL, UNIT = ACTIONS["CAL"], ACTIONS["UNIT"]
QA, QUOTE, BASE, SAVE = (ACTIONS[k] for k in ("QA", "QUOTE", "BASE", "SAVE"))
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
STORIES = {
    "I": "从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。",
    "F": "从德国进口机芯，在海南组装压力表，成品直接出口新加坡。客户要 100 件，20 天内交到裕廊仓，要求我们按每件 120 美元成交。",
    "T": "从广东采购600只不锈钢球阀成品，不在海南加工，经海南转运出口新加坡，客户还价每只20欧元，要求16天内送到裕廊仓，预付20%，这单能接吗？",
}
PAGES = {
    "I": {"batch": EARLY["BATCH"], "goal": EARLY["GOAL"]},
    "F": {"batch": dict(qty="100", unit="件"), "price": dict(currency="USD", price="120"),
          "time": dict(deadline="20"), "funding": {}},
    "T": {"batch": dict(qty="600", unit="只"), "price": dict(currency="EUR", price="20"),
          "time": dict(deadline="16"), "funding": dict(deposit="20")},
}
MARKERS = {"型号": "6205-2RS", "轴承": "密封轴承", "收货点": EARLY["GOAL"]["place"], "交货仓": "裕廊仓",
           "球阀": "球阀", "压力表": "压力表", "机芯": "机芯", "采购数量": "1200套", "出口数量": "100件",
           "转运数量": "600只", "美元还价": "120美元", "欧元还价": "20欧元", "美元单价": "USD120",
           "欧元单价": "EUR20", "预付比例": "预付20%", "交期20天": "20天", "交期16天": "16天"}
STRUCTURED = {"qty": ("1200", "100", "600"), "unit": ("套", "件", "只"), "currency": ("USD", "EUR"),
              "deadline": ("20", "16"), "price": ("120", "20"), "deposit": ("20",)}
FILL, UNDO = "[data-trade-fill]:visible", "[data-trade-undo]:visible"
DEFAULT = {k: "" for k in CAL["TEST"]["STEP_FOR"]}
DEFAULT.update(currency="CNY", scopeA="full", scopeB="full")


def request_markers(packet):
    # No route or step exemptions, including the opening /api/draft request.
    decoded = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    plain = CAL["compact"](normalize("NFKC", decoded)).upper()
    labels = [k for k, v in MARKERS.items() if v in plain]
    if any(CAL["compact"](normalize("NFKC", s)).upper() in plain for s in STORIES.values()):
        labels.append("完整原话")
    for key, choices in STRUCTURED.items():
        if re.search(rf'(?:^|[?&,{{"])({key.upper()})"?(?:=|:)"?(?:{"|".join(choices)})(?:\.0+)?(?=$|[&,"}}])', plain):
            labels.append(key)
    return labels


def offline():
    for key, marker in MARKERS.items():
        for value in (marker, quote(marker), json.dumps(marker)):
            if key not in request_markers(BASE + "api/draft\n" + value):
                raise AssertionError("丢失请求标记 " + key)
    for key, choices in STRUCTURED.items():
        for value in choices:
            if key not in request_markers(json.dumps({key: value})):
                raise AssertionError("丢失结构化字段 " + key)
    if request_markers(BASE + "trade-step-fill.js?v=1.18.38"):
        raise AssertionError("静态版本路径误报")
    sources = {"I": "purchase-journey", "F": "product", "T": "sales-journey"}
    for case, name in sources.items():
        text = (OPS.parent / f"docs/dev/tasks/TASK-027-{name}.md").read_text("utf-8-sig")
        if "> " + STORIES[case] not in text.splitlines():
            raise AssertionError("请核对原话 " + case)
        keys = [k for fields in PAGES[case].values() for k in fields]
        if (len(set(keys)) != {"I": 5, "F": 5, "T": 6}[case] or len(keys) != len(set(keys))
                or max(map(len, PAGES[case].values())) > 3 or {"rate", "fx", "advance", "later"} & set(keys)):
            raise AssertionError(keys)
    if EARLY["BASE"] != BASE or BASE != "http://127.0.0.1:8875/":
        raise AssertionError("仅限 8875 本机静态预览")
    return dict(stories=STORIES, pages=PAGES, testSHA256=SHA)


class Hints(CAL["CalendarRun"]):
    def order_facts(self):
        # Only a readback of this fresh context's own URL-bound test order. No writes or seeding.
        keys = ("story", "flow", "rate", "imported", "paid")
        values = QUOTE["common"]["order_values"](self.page, self.url, keys)
        return dict(zip(keys, values))

    def enter_order(self):
        p, case = self.page, self.data["case"]
        story = STORIES[case]
        self.importing = case == "I"
        if self.importing:
            p.goto(BASE + "?journey=new", wait_until="domcontentloaded")
            QA["COMMON"]["skip_opening"](p)
            p.locator("#story").fill(story)
            self.capture("采购原话", story=p.locator("#story").input_value())
            p.locator('#controls [data-action="routes"]:visible').click()
            expect(p.locator("body")).to_have_attribute("data-page", "1")
            self.url = p.url
            self.host = p.locator(EARLY["DIALOG"])
            self.assistant = p.locator("#tariff-companion").element_handle()
            button = p.locator(EARLY["OPEN"])
            self.capture("去向未定先询价", text=p.locator("#work").inner_text())
            expect(button).to_be_visible()
            self.check("不替企业选择岛内销售", p.locator("[data-flow-date]:visible").count(), 0)
            button.click()
            expect(self.host).to_be_visible()
        else:
            self.new(story)
            self.check("出口首页无自动写入", self.prices(), DEFAULT)
            self.capture("出口准备页", text=self.host.inner_text())
        oid = EARLY["order_id"](p)
        self.check("新单有编号", bool(oid), True)
        self.data["orders"][oid] = story
        self.facts = self.order_facts()
        self.check("初始描述逐字相符", self.facts["story"], story)
        self.check("税率不能由描述推断", self.facts["rate"], "")
        if self.importing:
            self.check("销售去向未定", self.facts["flow"] in ("", "unknown"), True)
        self.data["original"] = self.facts

    def state(self, tag):
        expect(self.host).to_be_visible()
        self.page.wait_for_timeout(220)
        shown = self.host.locator("input:visible,select:visible,textarea:visible").evaluate_all(
            """es=>es.filter(e=>!e.closest('#tariff-companion')).map(e=>({
                key:e.dataset.offerField||e.id.replace(/^eq-/,''),value:e.value
            }))""")
        fields = {f["key"]: f["value"] for f in shown}
        self.check(tag + "最多三问", len(shown) <= 3, True)
        self.check(tag + "同一订单", self.page.url, self.url)
        self.check(tag + "保留原话去向税率和进口金额", self.order_facts(), self.facts)
        self.check(tag + "同一助手", self.assistant.evaluate(
            "e=>e===document.querySelector('#tariff-companion') && document.querySelectorAll('#tariff-companion').length===1"), True)
        counts = [self.page.locator(s).count() for s in (FILL, UNDO)]
        width = self.host.evaluate("e=>Math.max(e.scrollWidth-e.clientWidth,document.documentElement.scrollWidth-innerWidth)")
        self.check(tag + "无横向溢出", width <= 1, True)
        self.capture(tag, fields=fields, fill=counts[0], undo=counts[1], overflow=width)
        return fields, counts

    def tap(self, selector, label):
        node = self.host.locator(selector)
        expect(node).to_have_count(1)
        reading = node.evaluate(CAL["HIT"])
        self.steps[-1]["target"] = dict(text=node.inner_text(), **reading)
        self.check(label + "首屏九点可点", reading["inside"] and reading["hits"] == 9 and not reading["disabled"], True)
        node.click()

    def group(self, step, patch):
        if self.importing:
            if step == "goal":
                self.host.locator("[data-offer-next]").click()
            expect(self.host).to_have_attribute("data-offer-step", step)
            before = dict.fromkeys(patch, "")
        else:
            self.go(step)
            before = {k: self.expected[k] for k in CAL["TEST"]["STEPS"][step]
                      if not (k == "fx" and self.expected["currency"] == "CNY")}
        fields, counts = self.state(step + "确认前")
        self.check(step + "点击前当前页没有预填", fields, before)
        if not self.importing:
            self.check(step + "点击前其他页不写", self.prices(), self.expected)
        self.check(step + "只给本页一组", counts, [int(bool(patch)), 0])
        if not patch:
            return True
        if counts != [1, 0]:
            self.data["breakpoint"] = step
            return False
        self.tap(FILL, step + "带入")
        after, counts = self.state(step + "带入后")
        wanted = before | patch
        if step == "price":
            wanted["fx"] = ""
        self.check(step + "只带本页已知项", after, wanted)
        self.check(step + "只显示一组撤销", counts, [0, 1])
        if not self.importing:
            self.check(step + "未跨页写入", self.prices(), self.expected | patch)
        if self.data["mode"] == "undo":
            if counts != [0, 1]:
                self.data["breakpoint"] = step + "-undo"
                return False
            self.tap(UNDO, step + "撤销")
            restored, toggles = self.state(step + "撤销后")
            self.check(step + "整组还原", restored, before)
            self.check(step + "无过期撤销", toggles[1], 0)
            if not self.importing:
                self.check(step + "其余栏完整", self.prices(), self.expected)
                if step == "batch":
                    # Price suggestions require a confirmed matching unit. After testing batch undo,
                    # enter a different quantity by hand so later undo must also preserve this edit.
                    manual = dict(qty=str(int(patch["qty"]) + 1), unit=patch["unit"])
                    self.fill(**manual)
                    self.expected = self.expected | manual
                    _, toggles = self.state("手填批次再核价")
                    self.check("保留人工批次", self.prices(), self.expected)
                    self.check("手填批次不再提示", toggles, [0, 0])
        else:
            self.expected = self.expected | patch
        return True

    def check_import(self):
        if self.data["mode"] == "apply":
            self.host.locator(EARLY["INQUIRE"]).click()
            preview = self.host.locator("#offer-preview")
            expect(preview).to_be_visible()
            text = CAL["compact"](preview.inner_text())
            self.capture("仅预览询价", preview=text)
            self.check("询价草稿使用原描述", all(token in text for token in
                       (self.expected["item"], "1200套", self.expected["place"], "20个自然日")), True)
            self.check("不采用进口单据", self.host.locator("[data-offer-confirm]:visible").count(), 0)
            self.host.locator('[data-offer-go="goal"]:visible').click()
            target = self.host.locator('[data-offer-field="deadline"]')
            target.fill("21")
            target.press("Tab")
            fields, counts = self.state("采购手改期限")
            self.check("保留手填收货要求", fields, dict(EARLY["GOAL"], deadline="21"))
            self.check("采购手填后无旧提示", counts, [0, 0])
        self.host.locator("[data-offers-close]").click()
        expect(self.host).not_to_be_attached()
        self.check("退出未改销售去向和税率", self.order_facts(), self.facts)
        self.page.locator(EARLY["OPEN"]).click()
        expect(self.host).to_have_attribute("data-offer-step", "batch")
        batch, _ = self.state("重开原采购批次")
        undo = self.data["mode"] == "undo"
        self.check("批次在本页保留", batch, dict.fromkeys(EARLY["BATCH"], "") if undo else EARLY["BATCH"])
        self.host.locator("[data-offer-next]").click()
        goal, counts = self.state("重开收货要求")
        self.check("期限在本页保留", goal, dict.fromkeys(EARLY["GOAL"], "") if undo else dict(EARLY["GOAL"], deadline="21"))
        if not undo:
            self.check("重开不覆盖人工期限", counts[0], 0)

    def check_export(self):
        if self.data["mode"] == "apply":
            self.go("price")
            price = self.field("price")
            replacement = "128" if self.data["case"] == "F" else "22"
            price.fill(replacement)
            price.press("Tab")
            self.expected = dict(self.expected, price=replacement)
            _, counts = self.state("销售手改单价")
            self.check("销售手填后无旧提示", counts, [0, 0])
            self.check("不覆盖手填、不补汇率", self.prices(), self.expected)
        if self.data["case"] == "T":
            UNIT["open_letter"](self)
            UNIT["letter"](self, "kind").select_option("receivable")
            UNIT["step"](self, "receivable")
            accounts = self.host.locator("#eq-receivable")
            expect(accounts).to_be_visible()
            _, counts = self.state("预付条件不当实收")
            self.check("实收页无报价带入提示", counts, [0, 0])
            self.check("成交额及实收均为空", [accounts.locator(f'[data-ar-field="{k}"]').input_value()
                       for k in ("total", "advance", "later")], ["", "", ""])
            accounts.locator('[data-ar-action="exit"]').click()
            expect(accounts).to_be_hidden()
        self.page.reload(wait_until="domcontentloaded")
        self.mounted(self.url)
        self.go("price")
        _, counts = self.state("同号刷新回读报价")
        self.check("原报价与撤销状态正确保存", self.prices(), self.expected)
        if self.data["mode"] == "apply":
            self.check("刷新后不再建议原单价", counts, [0, 0])
        self.go("result")
        expect(self.field("summary")).to_be_visible()
        self.state("查看试算后原话及税率")

    def exercise(self):
        self.enter_order()
        self.expected = {} if self.importing else dict(DEFAULT)
        for step, patch in PAGES[self.data["case"]].items():
            if not self.group(step, patch):
                return
        if self.importing:
            self.check_import()
        else:
            self.check_export()


def exercise(browser, root, width, case, mode):
    folder = root / f"{width}-{case}-{mode}"
    folder.mkdir()
    data = dict(width=width, case=case, mode=mode, browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = Hints(page, folder, data)

    def observe(req):
        labels = request_markers(req.url + "\n" + (req.post_data or ""))
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if labels:
            data["markers"].append(dict(path=path, labels=labels, afterScreens=len(data["steps"])))
            data["privateAttempts"] += 1
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    try:
        run.exercise()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, mode, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, mode=mode, status=data["status"], failed=failed, checks=len(data["checks"]),
                breakpoint=data.get("breakpoint"), screenshots=len(data["steps"]), markers=data["markers"],
                orders=list(data["orders"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--cases", nargs="+", choices=tuple(STORIES), default=list(STORIES))
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    SAVE(root / "offline.json", offline())
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", assets={}, runs=[])
    try:
        CAL["preflight"](index["assets"])
    except (OSError, RuntimeError) as exc:
        SAVE(root / "index.json", dict(index, status="BLOCKED", reason=str(exc)))
        print("BLOCKED", exc)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    # Independent orders avoid assuming undo must offer the same suggestion again.
                    for mode in ("apply", "undo"):
                        result = exercise(browser, root, width, case, mode)
                        index["runs"].append(result)
                        SAVE(root / "index.json", index)
                        if result["breakpoint"] or result["status"] == "ERROR":
                            break
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(index["runs"]) == len(ids)
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
