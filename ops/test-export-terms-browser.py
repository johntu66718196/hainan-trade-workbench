"""TASK-027 贸易商单。只操作 8875 隔离 Chrome 的可见页面，保留原句与失败现场。"""
import argparse
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
BASELINE = runpy.run_path(str(OPS / "test-export-decision-browser.py"))
BASE, QA, QUOTE = BASELINE["BASE"], BASELINE["QA"], BASELINE["QUOTE"]
SAVE, numbers = BASELINE["SAVE"], BASELINE["numbers"]
SCRIPT_SHA = sha256(Path(__file__).read_bytes()).hexdigest()
STORY = "从广东采购不锈钢球阀成品，不在海南加工，经海南转运出口新加坡。客户也接受深圳直发，只看 D+16 能否送到裕廊仓。"
ASK20 = "客户预付20%，我手上有6万元周转，这单能接吗？"
ASK25 = "客户预付能谈到25%呢？"
OFFER = dict(currency="EUR", fx="7.80", qty="600", unit="只", price="20",
             goods="72000", common="2400", labelA="深圳直发", feeA="4200",
             labelB="广东经海南集拼", feeB="6900", target="12", deadline="16",
             daysA="14", daysB="16")
PORT = dict(OFFER, scopeA="partial", scopeB="full", deposit="", funds="")
FUNDED = dict(PORT, deposit="20", funds="60000")
COMPLETED = dict(FUNDED, scopeA="full", feeA="7600", daysA="17", deposit="25")


def offline():
    # Fixtures are independent of the site's own calculator and assistant.
    cost_b = Decimal(OFFER["goods"]) + Decimal(OFFER["common"]) + Decimal(OFFER["feeB"])
    cost_a = Decimal(OFFER["goods"]) + Decimal(OFFER["common"]) + Decimal(COMPLETED["feeA"])
    expected = {}
    for rate, percent, oracle in (
        ("7.80", "20", [93600, 12300, 18720, 62580, -2580]),
        ("7.80", "25", [93600, 12300, 23400, 57900, 2100]),
        ("7.10", "20", [85200, 3900, 17040, 64260, -4260]),
    ):
        revenue = Decimal(OFFER["price"]) * Decimal(OFFER["qty"]) * Decimal(rate)
        advance = revenue * Decimal(percent) / 100
        funding = cost_b - advance
        values = [revenue, revenue - cost_b, advance, funding, Decimal(FUNDED["funds"]) - funding]
        if values != oracle:
            raise AssertionError(values)
        expected[f"{rate}-{percent}"] = oracle
    if cost_a - cost_b != 700 or int(COMPLETED["daysA"]) - int(PORT["deadline"]) != 1:
        raise AssertionError("全程成本或交期对照有误")
    return dict(status="PASS", testSHA256=SCRIPT_SHA, story=STORY, questions=[ASK20, ASK25],
                order=["收入", "B毛利", "预收", "B待自筹", "B资金余量"], expected=expected)


class Terms(BASELINE["ExportRun"]):
    def open_order(self, *, funds=False):
        url = self.new(STORY)
        self.fill(**OFFER, scopeA="partial", scopeB="full")
        if funds:
            self.fill(deposit="20", funds="60000")
        return url

    def read(self, label, expected, focus="summary"):
        if focus == "fx":
            self.go("price")
            expect(self.field("fx")).to_be_visible()
            self.field("fx").scroll_into_view_if_needed()
            self.capture(label + "-单价页", fx=self.field("fx").input_value())
        self.show_result()
        self.field("summary" if focus == "fx" else focus).scroll_into_view_if_needed()
        raw = {k: self.field(k).input_value() for k in PORT}
        parts = {k: self.field(k).inner_text() if self.field(k).is_visible() else ""
                 for k in ("summary", "missing", "advance", "revenue", "result-A", "result-B", "status")}
        flags = {k: {a: self.field("result-" + k).get_attribute("data-" + a)
                     for a in ("on-time", "meets-target", "funded")} for k in ("A", "B")}
        overflow = self.page.evaluate("document.documentElement.scrollWidth - innerWidth")
        self.capture(label, raw=raw, parts=parts, flags=flags, overflow=overflow)
        self.check(label + "无横向溢出", overflow <= 1, True)
        for key, value in expected.items():
            seen = raw[key]
            if value and re.fullmatch(r"\d+(\.\d+)?", seen) and re.fullmatch(r"\d+(\.\d+)?", value):
                if Decimal(seen) == Decimal(value):
                    seen = value
            self.check(label + "/" + key, seen, value)
        return parts, flags

    def funds_check(self, label, text, need, cash, *, short):
        self.contains(label + "待自筹", text, need)
        self.check(label + "资金差额", cash in {abs(v) for v in numbers(text)}, True)
        words = r"缺|不足|差|不够|短|还需补|少了|超出" if short else r"结余|富余|余|剩|多出|还可用"
        self.check(label + "资金方向", bool(re.search(words, text)), True)

    def partial(self, parts, flags):
        self.check("只到港不承诺时效或金额", flags["A"],
                   {"on-time": None, "meets-target": None, "funded": None})
        self.excludes("不把到港成本或毛利当作到仓", parts["result-A"], 78600, 15000)
        # A separate missing-fields paragraph can be hidden if the decision already
        # identifies the gap. Require it in both the visible summary and route card.
        for key in ("summary", "result-A"):
            self.check(key + "标明只到港", bool(re.search("到港|中转点|中途点", parts[key])), True)
        self.check("摘要要求补齐费用和天数", bool(re.search("费用.{0,8}(天数|时间|时效|用时)", parts["summary"])), True)
        self.check("A路线不报全程结论", bool(re.search("不比较|不按全程|待补|暂不", parts["result-A"])), True)
        self.check("A路线不误报按期", not re.search("预计按时|能按时|提前.{0,5}天", parts["result-A"]), True)
        self.contains("B成本和毛利", parts["result-B"], 81300, 12300)
        self.check("B第16天能交付", flags["B"]["on-time"], "true")
        self.check("B达到12%毛利", flags["B"]["meets-target"], "true")


def delivery(run):
    url = run.open_order()
    parts, flags = run.read("只到港", PORT, "result-A")
    run.partial(parts, flags)
    run.check("未填预付不判断资金够用", flags["B"]["funded"], None)
    run.excludes("未填预付不按零估算", parts["advance"], 0, 18720, 23400)
    run.fill(deposit="20", funds="60000")
    parts, flags = run.read("预收20", FUNDED, "result-B")
    run.partial(parts, flags)
    run.contains("收入", parts["revenue"], 93600)
    run.contains("预收两成", parts["advance"], 18720)
    run.funds_check("B预收20", parts["result-B"], 62580, 2580, short=True)
    run.check("B资金不足", flags["B"]["funded"], "false")
    run.check("摘要指出缺额", 2580 in {abs(v) for v in numbers(parts["summary"])}, True)
    run.fill(deposit="25")
    parts, flags = run.read("预收25", dict(FUNDED, deposit="25"), "result-B")
    run.contains("预收四分之一", parts["advance"], 23400)
    run.funds_check("B预收25", parts["result-B"], 57900, 2100, short=False)
    run.check("B资金足够", flags["B"]["funded"], "true")
    run.fill(feeA="7600", daysA="17")
    run.fill(scopeA="full")
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(url)
    parts, flags = run.read("补齐到仓并刷新", COMPLETED, "result-A")
    run.contains("A全程成本毛利与天数", parts["result-A"], 82000, 11600, 17)
    run.contains("B全程成本毛利与天数", parts["result-B"], 81300, 12300, 16)
    run.check("A晚一天", flags["A"]["on-time"], "false")
    run.check("B当天到仓", flags["B"]["on-time"], "true")
    run.funds_check("B末段补齐后", parts["result-B"], 57900, 2100, short=False)


def dialogue(run, *, seeded=False):
    url = run.open_order(funds=seeded)
    expected = FUNDED if seeded else PORT
    run.read("对话前", expected)
    # Do not navigate, re-open the assistant, or patch fields between the two original turns.
    one = run.ask("原句20", ASK20)
    two = run.ask("原句25", ASK25)
    for tag, reply, need, cash, short in [("20%", one, 62580, 2580, True), ("25%", two, 57900, 2100, False)]:
        answer = reply["answer"]
        run.check(tag + "来自本机", "本机" in reply["source"], True)
        run.funds_check(tag, answer, need, cash, short=short)
        run.check(tag + "B路线", bool(re.search("海南集拼|方案\\s*B|路线\\s*B|B\\s*路", answer)), True)
        run.excludes(tag + "不套用只到港数字", answer, 78600, 15000)
    run.check("不足不直接承诺接单", not re.search(r"可以直接接单|可以放心接|建议立即接", one["answer"]), True)
    run.close_chat()
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(url)
    run.read("追问后保留原单", expected, "result-B")


def seeded(run):
    dialogue(run, seeded=True)


def currency(run):
    url = run.open_order(funds=True)
    run.read("原币欧元", FUNDED)
    other_page = run.page.context.new_page()
    other_page.on("pageerror", lambda error: run.data["errors"].append(str(error)))
    other_page.goto(url, wait_until="domcontentloaded")
    other = Terms(other_page, run.folder, run.data)
    other.mounted(url)
    other.read("同号旧标签", FUNDED, "fx")
    other.go("price")
    other.field("fx").click()
    run.page.bring_to_front()
    run.fill(currency="USD")
    blank = dict(FUNDED, currency="USD", fx="")
    text = run.page.locator("#export-quote").inner_text()
    run.check("提示按新币种复核单价", bool(re.search(r"(核对|确认|复核|检查).{0,16}单价|单价.{0,16}(确认|核对|复核|检查)", text)), True)
    run.capture("改币提示", text=text)
    for tag, tab in [("改币本页", run), ("旧标签同步", other)]:
        tab.page.bring_to_front()
        expect(tab.field("currency")).to_have_value("USD")
        expect(tab.field("fx")).to_have_value("")
        parts, _ = tab.read(tag, blank, "fx")
        tab.excludes(tag + "不用旧汇率", " ".join(parts.values()), 93600, 18720, 62580, 2580)
    # Leave the previously focused FX input, then force a saved-state read on both tabs.
    other.go("price")
    other.field("price").click()
    for tab in (other, run):
        tab.page.reload(wait_until="domcontentloaded")
        tab.mounted(url)
        tab.go("price")
        expect(tab.field("fx")).to_have_value("")
        expect(tab.field("price")).to_have_value(re.compile(r"20(?:\.0+)?"))
    run.fill(fx="7.10")
    run.fill(currency="USD")
    for tag, tab in [("新币新汇率", run), ("第二页新汇率", other)]:
        tab.page.bring_to_front()
        expect(tab.field("fx")).to_have_value(re.compile(r"7\.10?"))
        parts, _ = tab.read(tag, dict(blank, fx="7.10"), "result-B")
        tab.contains(tag + "收入", parts["revenue"], 85200)
        tab.contains(tag + "预收", parts["advance"], 17040)
        tab.contains(tag + "毛利", parts["result-B"], 3900)
        tab.funds_check(tag, parts["result-B"], 64260, 4260, short=True)


CASES = dict(delivery=delivery, dialogue=dialogue, seeded=seeded, currency=currency)


def exercise(browser, proof, width, case):
    folder = proof / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, testSHA256=SCRIPT_SHA, sharedTestSHA256=BASELINE["TEST_SHA"],
                started=datetime.now().isoformat(),
                orders={}, steps=[], errors=[], assets={}, checks=[], blockedAttempts={}, privateAttempts=0)
    p = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = p.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)

    def observe(req):
        path = urlsplit(req.url).path
        if (not req.url.startswith(BASE) or path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}):
            key = req.method + " " + (path if req.url.startswith(BASE) else "off-origin")
            data["blockedAttempts"][key] = data["blockedAttempts"].get(key, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(q in packet or json.dumps(q)[1:-1] in packet for q in (ASK20, ASK25)):
            data["privateAttempts"] += 1

    ctx.on("request", observe)
    run = Terms(p, folder, data)
    try:
        CASES[case](run)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not p.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("未尝试发送原问题", data["privateAttempts"], 0)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        status = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        data.update(status=status, finished=datetime.now().isoformat())
        SAVE(folder / "result.json", data)
    print(width, case, status, failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=status, failed=failed, checks=len(data["checks"]),
                orders=len(data["orders"]), screenshots=len(data["steps"]),
                questions=sum("question" in item for item in data["steps"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline-check", action="store_true")
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=list(CASES), default=list(CASES))
    args = parser.parse_args()
    proof = ROOT / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    SAVE(proof / "offline.json", offline())
    if args.offline_check:
        print("PASS offline fixtures only")
        return 0
    index = dict(status="PREFLIGHT", assets={}, runs=[])
    try:
        BASELINE["preflight"](index["assets"])
    except (OSError, RuntimeError) as exc:
        index.update(status="BLOCKED", reason=str(exc))
        SAVE(proof / "index.json", index)
        print(exc, flush=True)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            index.update(status="RUNNING", browser=browser.version)
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, proof, width, case))
                    SAVE(proof / "index.json", index)
        finally:
            browser.close()
    ok = all(r["status"] == "PASS" for r in index["runs"])
    index["status"] = "PASS" if ok else "FAIL"
    SAVE(proof / "index.json", index)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
