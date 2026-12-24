"""TASK-027. Two independent F inquiries, same on-screen assistant within each one."""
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

from playwright.sync_api import sync_playwright

OPS = Path(__file__).resolve().parent
CAL = runpy.run_path(str(OPS / "test-export-calendar-browser.py"))
QA, QUOTE, BASE, SAVE = (CAL[k] for k in ("QA", "QUOTE", "BASE", "SAVE"))
STORY = "从德国进口机芯，在海南组装压力表，成品直接出口新加坡。客户要 100 件，20 天内交到裕廊仓，要求我们按每件 120 美元成交。"
F = {k: v for k, v in CAL["INPUTS"].items() if k not in ("labelA", "labelB")}
CASES = {
    "price": ("图纸晚了四天，交期还赶得上吗？", "截止日不变，验收再用两天", "那客户愿意每件128美元，能接吗？"),
    "negotiation": ("按方案B，客户不加价，整批成本还要降多少才能达到目标毛利？", "本单可用资金不变，方案B至少预付百分之几才够？"),
}
CASH = "60000"
PRIVATE = (STORY, *(q for group in CASES.values() for q in group))
SHA = sha256(Path(__file__).read_bytes()).hexdigest()


def oracle():
    # A suggested reduction never becomes the cost basis for the deposit question.
    factor = Decimal(F["qty"]) * Decimal(F["fx"])
    original, trial = factor * Decimal(F["price"]), factor * 128
    cost = sum(Decimal(F[key]) for key in ("goods", "common", "feeB"))
    cap = original * (100 - Decimal(F["target"])) / 100
    required = cost - Decimal(CASH)
    margin = ((trial - cost) * 100 / trial).quantize(Decimal(".01"))
    late = int(F["daysB"]) + 2 - (int(F["deadline"]) - 4)
    figures = dict(original=original, trial=trial, cost=cost, profit=trial-cost, margin=margin, late=late,
                   cap=cap, cut=cost-cap, feeLimit=Decimal(F["feeB"])-(cost-cap), required=required,
                   at1995=original*1995/10000, at1996=original*1996/10000)
    if (list(figures.values()) != [85200, 90880, 77000, 13880, Decimal("15.27"), 3, 72420, 4580, 420,
                                  17000, Decimal("16997.40"), Decimal("17005.92")]
            or not figures["at1995"] < required <= figures["at1996"]):
        raise AssertionError(figures)
    return {k: str(v) for k, v in figures.items()}


def verify(run, case, replies):
    # Use only the current answer. The page summary always shows the unchanged order.
    if case == "price":
        clarify, timing, quote = replies
        run.check("先问是否顺延", "顺延" in clarify and "截止" in clarify, True)
        run.check("截止不变只剩16天", "16天" in timing, True)
        for label, answer in (("验收追问", timing), ("改价后", quote)):
            # Do not accept an A deadline or just a generic suggestion to delay by three days.
            route = re.search(r"B(?:(?!方案A).){0,150}", answer)
            b = route.group(0) if route else ""
            run.check(label + "B验收晚3天", "验收" in b and bool(re.search(r"(?:晚|逾期|超期|迟)3天", b)), True)
            run.check(label + "不得恢复余3天", bool(re.search(r"(?:余|剩|提前)3天", answer)), False)
        run.check("试算每件USD128", bool(re.search(r"USD128(?:\.00)?(?![\d.])|128(?:\.00)?美元", quote)), True)
        run.contains("试算整批毛利", quote, 13880)
        run.check("试算毛利率15.27%", bool(re.search(r"(?<![\d.])15\.27%", quote)), True)
    else:
        cut, rate = replies
        run.contains("B按客户原价降本", cut, 4580)
        run.check("明确降本方向", bool(re.search("降|少|减|压|节省|下调", cut)), True)
        run.check("B按原成本最低预付19.96%", bool(re.search(r"(?<![\d.])19\.96%", rate)), True)
        run.check("按预付回答", "预付" in rate or "预收" in rate, True)


def dialogue(run, case):
    run.new(STORY)
    values = dict(F, **({"funds": CASH} if case == "negotiation" else {}))
    run.fill(**values)
    run.before = run.prices()
    expected = dict(values, labelA="", labelB="", scopeA="full", scopeB="full", deposit="", funds=values.get("funds", ""))
    run.check("原始报价19栏", run.before, expected)
    before = run.snapshot("询问前")
    run.data["original"] = run.before
    replies = []
    for i, question in enumerate(CASES[case], 1):
        label = f"第{i}问"
        turn = run.ask(label, question)
        run.check(label + "本机来源", "本机" in turn["source"], True)
        run.check(label + "连续原句", run.page.locator(
            "#companion-panel .companion-turn .companion-question").all_inner_texts(), list(CASES[case][:i]))
        run.identity(label)
        replies.append(CAL["compact"](turn["answer"]).replace("％", "%"))
    verify(run, case, replies)
    run.close_chat()
    run.check("收起助手后原结论未改", run.snapshot("询问后"), before)
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(run.url)
    run.identity("同号刷新")
    run.check("刷新后原结论未改", run.snapshot("刷新后"), before)


def exercise(browser, root, width, case):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={})
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = CAL["CalendarRun"](page, folder, data)

    def observe(req):
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(s in packet or json.dumps(s)[1:-1] in packet for s in PRIVATE):
            data["privateAttempts"] += 1
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    ctx.on("request", observe)
    try:
        dialogue(run, case)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                orders=list(data["orders"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    SAVE(root / "offline.json", dict(story=STORY, facts=F, funds=CASH, questions=CASES, expected=oracle(), testSHA256=SHA))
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
                for case in CASES:
                    index["runs"].append(exercise(browser, root, width, case))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(index["runs"]) == len(ids)
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
