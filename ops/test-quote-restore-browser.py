"""用虚构订单恢复旧报价草稿，验证自动栏、手填栏和延迟到达的教学示例。"""
import argparse
import copy
import json
import runpy
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright

test = runpy.run_path(str(Path(__file__).with_name("test-auto-quote-browser.py")))
DUTY, FEE, COST = test["DUTY"], test["FEE"], "quoteCommonCost"
PROGRESS, BOOK = "hainan-trade-voyage-v20", "hainan_trade_desk_v16"
ROLES = Path(__file__).resolve().parents[1] / "industry-cases.json"


def snapshot(browser, base, width):
    errors = []
    page = test["fixture"](browser, base, width, errors)
    try:
        test["edit_sources"](page, "8", "5000")
        test["fee"]["next_step"](page, 8)
        # 只复制本脚本刚创建的虚构订单和它的测算进度。
        saved = page.evaluate("keys => keys.map(k => JSON.parse(localStorage.getItem(k)))", [PROGRESS, BOOK])
        assert saved[0]["orderId"] and len(saved[1]["orders"]) == 1
        assert not errors, errors
        return saved
    finally:
        page.context.close()


def old_order(saved, case, step):
    progress, book = copy.deepcopy(saved)
    order = next(o for o in book["orders"] if o["id"] == progress["orderId"])
    fields = {DUTY: "36000", FEE: "1000", "quotePrefilled": DUTY + "," + FEE}
    expected = ["24000", "5000", "400000"]
    if case == "manual":
        fields.update({DUTY: "14567", FEE: "908"})
        expected = ["14567", "908", "400000"]
    if case == "delayed":
        role = next(r for r in json.loads(ROLES.read_text("utf-8"))["cases"]
                    if r.get("cost", {}).get("mode") == "mainland" and r["cost"].get("extra", 0) > 0 and r["cost"].get("baseline", 0) > 0)
        story = "模拟询单｜" + role["story"]
        progress["acceptedStory"] = story
        fields.update(story=story, exampleDone="wait", quotePrefilled="", quoteAutoDone=",".join((DUTY, FEE, COST)))
        fields.update({DUTY: "14567", FEE: "", COST: ""})
        expected = ["14567", "", ""]
    for record in (progress, order["voyage"]):
        record.update(fields)
        if case != "delayed":
            record.pop("quoteAutoDone", None)
        if case == "manual":
            record.pop("quotePrefilled", None)
    progress["step"] = step
    order["voyageProgress"].update(step=step, furthest=8)
    return progress["orderId"], {PROGRESS: progress, BOOK: book}, expected


def values(page, step):
    if step == 7:
        return [test["field"](page, k).input_value() for k in (DUTY, FEE, COST)]
    rows = page.locator("#quickConclDoc tr")
    return [rows.filter(has_text=label).locator("td").inner_text() for label in
            ("普通纳税的基础进口关税", "申请本项优惠另需的费用", "这批货的共同直接成本")]


def run(browser, base, width, saved, case, step, proof):
    errors = []
    page = test["isolated_page"](browser, width, base, errors)
    oid, stored, expected = old_order(saved, case, step)
    if step == 8:
        expected = [f"{int(n):,} 元" if n else "待填" for n in expected]
    try:
        # 同源空白测试文档只用于装入虚构旧草稿，刷新不会再注入或遮盖产品的写入。
        seed = base.rstrip("/") + "/__quote_restore_seed__.html"
        page.route(seed, lambda route: route.fulfill(content_type="text/html", body="<html></html>"))
        page.goto(seed)
        page.evaluate("obj => { for(const [k,v] of Object.entries(obj))localStorage.setItem(k,JSON.stringify(v)); }", stored)
        held = []
        if case == "delayed":
            # 精确拦住这个本机静态 JSON，等核对首屏后再放行；其余资源沿用业务 API 等隔离规则。
            page.route(base.rstrip("/") + "/industry-cases.json", lambda route: held.append(route), times=1)
        page.goto(base.rstrip("/") + "/?" + urlencode({"order": oid}), wait_until="domcontentloaded")
        expect(page.locator("body")).to_have_attribute("data-page", str(step))
        if case == "delayed":
            assert values(page, step) == expected, "示例到达前的手工金额已改变"
            assert held, "未拦到本机示例库"
            held[0].fulfill(content_type="application/json", body=ROLES.read_bytes())
            page.wait_for_function("key => JSON.parse(localStorage.getItem(key)).exampleDone === '1'", arg=PROGRESS)
        for phase in ("直接打开", "刷新"):
            if phase == "刷新":
                page.reload(wait_until="domcontentloaded")
                expect(page.locator("body")).to_have_attribute("data-page", str(step))
            actual = values(page, step)
            if proof:
                target = page.locator("[data-quote-outcome]").last
                target.scroll_into_view_if_needed()
                page.screenshot(path=proof / f"{width}-{case}-{step}-{phase}.png", animations="disabled")
            assert actual == expected, f"{width}px {case} 第{step}页 {phase}：实际 {actual}，预期 {expected}"
        assert not errors, errors
    finally:
        page.context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", type=int, nargs="+", default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=("delayed", "auto", "manual"), default=["delayed", "auto", "manual"])
    parser.add_argument("--steps", type=int, nargs="+", choices=(7, 8), default=[7, 8])
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            saved = snapshot(browser, args.url, width)
            for case in args.cases:
                for step in args.steps:
                    run(browser, args.url, width, saved, case, step, args.proof_dir)
                    print(f"PASS {width}px {case} 第{step}页直开及刷新", flush=True)
        browser.close()
