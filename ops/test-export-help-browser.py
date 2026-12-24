"""本机 8875 隔离 Chrome。用虚构订单验证出口报告、路线及实际助手。"""
import argparse
import hashlib
import json
import re
import runpy
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

dest = runpy.run_path(str(Path(__file__).with_name("test-route-destination-browser.py")))
quote, common, fee = dest["quote"], dest["common"], dest["fee"]
BASE = "http://127.0.0.1:8875/"
STORIES = {
    "import": "从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品直接出口新加坡",
    "transit": "从广东采购已经包装好的咖啡豆成品，从海南直接出口新加坡，不在海南加工",
    "unknown": "这批咖啡豆成品从海南直接出口新加坡，货源和生产安排暂未确定",
}
KINDS = {"import": "processing", "transit": "transit", "unknown": "unknown"}
QUESTION = "我打算把产品卖到海外，海南自贸港对这笔订单有什么帮助？"
ROUTE_QUESTION = "产品出海，海南能帮什么？"
FACT_KEYS = ["story", "flow", "product", "imported", "domestic", "sale", "rate", "paid", "extra",
             "origin", "material", "process", "processDetail", "regime", "legal", "filingStatus",
             "industry", "exceptions", "quoteOrdinaryDuty", "quoteCommonCost", "quoteReliefCost"]
PRECISE_SAVINGS = re.compile(r"(?:可节省|能省|少花|多花|多赚|多留)\s*[\d,]+\s*元")


def check_report(text):
    for term in ("原产地", "单一窗口"):
        assert term in text, f"出口报告缺少{term}"
    for old in ("六项条件核对", "重算增值率", "还缺 3 项金额", "降幅待算", "请用实际成交价重算"):
        assert old not in text, f"出口报告误导用户填写内销项目：{old}"


def save_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")


def snap(page, elem, prefix, suffix):
    if prefix:
        elem.scroll_into_view_if_needed()
        page.screenshot(path=prefix.parent/f"{prefix.name}-{suffix}.png", animations="disabled")


def facts(page, url):
    return dict(zip(FACT_KEYS, common["order_values"](page, url, FACT_KEYS)))


def matched(text, patterns):
    for needle in patterns:
        assert re.search(needle, text), f"缺少 {needle}；实测 {text}"


def check_scope(text, case):
    if case in ("import", "unknown"):
        matched(text, (r"境外|进口|海外", r"目录|清单|进口主体|享惠主体"))
    if case in ("transit", "unknown"):
        matched(text, (r"内地|广东", r"运费|货代|船期|运价|物流报价"))


def ask(page, question, prefix, tag, trigger=None):
    panel, toggle = page.locator("#companion-panel"), page.locator("[data-companion-toggle]")
    if trigger is None and not panel.is_visible():
        toggle.click()
    turns = panel.locator(".companion-turn").filter(has=page.locator(".companion-question", has_text=question))
    count = turns.count()
    api = []
    def assistant_request(request):
        if urlsplit(request.url).path.startswith("/api/assistant/"):
            api.append(request.method + " " + urlsplit(request.url).path)
    page.on("request", assistant_request)
    if trigger is None:
        panel.locator("#companion-question").fill(question)
        panel.locator("[data-companion-send]").click()
    else:
        trigger.click()
    expect(turns).to_have_count(count + 1)
    answer = turns.last.locator(".companion-answer")
    expect(answer).not_to_have_text("")
    text = answer.inner_text()
    source = turns.last.locator(".companion-source").inner_text()
    page.remove_listener("request", assistant_request)
    snap(page, answer, prefix, tag)
    toggle.click()
    return {"text": text, "source": source, "assistantApiAttempts": api}


def check_answer(reply, case):
    check_scope(reply["text"], case)
    matched(reply["text"], (r"原产地|原产资格|原产规则", r"目的[地国]|进口国|买方国"))
    assert not PRECISE_SAVINGS.search(reply["text"]), reply
    assert "在线答复" not in reply["text"] and "归档" in reply["source"], reply
    assert not reply["assistantApiAttempts"], reply


def check_width(page):
    dims = page.evaluate("() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]")
    assert dims[1] <= dims[0] + 1, f"整页横向溢出 {dims}"


def report_data(page, url, case, prefix=None):
    report = page.locator("#quickConclDoc")
    expect(report.locator(".concl-verdict")).to_contain_text("出口")
    text = report.inner_text()
    check_report(text)
    expect(report).to_have_attribute("data-export-kind", KINDS[case])
    check_scope(text, case)
    matched(text, (r"30[%％]", r"内地", r"商品编码|商品归类|税号|HS", r"准入|检验检疫|许可证", r"出口报关|出口申报|报关"))
    assert not PRECISE_SAVINGS.search(text), text
    assert dest["order_id"](page.url) == dest["order_id"](url)
    assert STORIES[case] in text, text
    refs = report.locator("[data-report-sources=official] a")
    links = refs.evaluate_all("as => as.map(a=>[a.textContent.trim(),a.getAttribute('href')])")
    hrefs = [x[1] for x in links]
    # 只读取 href，浏览器不打开站外依据。
    assert any("3968309" in u for u in hrefs) and any("2025121223525725650" in u for u in hrefs), links
    assert all("7036967" not in link for link in hrefs), links
    assert report.locator("[data-report-tasks]").count() == 1
    snap(page, report.locator(".concl-verdict"), prefix, "报告")
    check_width(page)
    return {"text": text, "links": links, "headline": report.locator(".concl-verdict").inner_text()}


def route_data(page, case, prefix):
    expect(page.locator("#headline")).to_contain_text("出口")
    help_panel = page.locator("#export-help")
    if help_panel.get_attribute("open") is None:
        help_panel.locator("summary").click()
    expect(page.locator("#export-route")).to_be_visible()
    expect(page.locator("#entry")).to_be_hidden()
    expect(page.locator("#ledger")).to_be_hidden()
    # 路线结论、手边能查的条件在同一页，单号由返回按钮验证。
    text = page.locator("main").inner_text()
    check_scope(text, case)
    matched(text, (r"原产地|原产资格|原产规则",))
    assert not PRECISE_SAVINGS.search(text), text
    snap(page, page.locator("#headline"), prefix, "路线")
    check_width(page)
    return text


def export_case(browser, width, case, proof):
    info, errors = {"story": STORIES[case]}, []
    prefix = proof/f"{width}-{case}" if proof else None
    page = quote["isolated_page"](browser, width, BASE, errors)
    try:
        url = common["new_order"](page, BASE, STORIES[case])
        info["order"] = dest["order_id"](url)
        before = info["inputs"] = facts(page, url)
        assert before["story"] == STORIES[case] and before["flow"] == "export"
        assert not any(before[k] for k in ("sale", "imported", "domestic", "rate")), before
        info["route"] = route_data(page, case, prefix)
        info["routeAssistant"] = ask(page, ROUTE_QUESTION, prefix, "路线助手")
        check_answer(info["routeAssistant"], case)
        page.locator("[data-route-check]").click()
        info["report"] = report_data(page, url, case, prefix)
        info["reportAssistant"] = ask(page, QUESTION, prefix, "原单助手")
        check_answer(info["reportAssistant"], case)
        page.locator("#title + .question-help-trigger").click()
        tip = page.locator(".question-help-pop")
        info["headingHelp"] = tip.inner_text()
        matched(info["headingHelp"], (r"出海|出口",))
        assert "备案清单" not in info["headingHelp"] and "售价已经填好" not in info["headingHelp"]
        info["headingAssistant"] = ask(page, "我的产品卖到海外，海南对这单有什么帮助？", prefix,
                                       "标题问号助手", trigger=tip.locator("[data-help-ask]"))
        check_answer(info["headingAssistant"], case)
        assert facts(page, url) == before, (before, facts(page, url))
        page.reload(wait_until="domcontentloaded")
        assert report_data(page, url, case)["headline"] == info["report"]["headline"]
        page.locator('#controls [data-action="back"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1")
        assert dest["order_id"](page.url) == info["order"]
        for step in range(2, 8):
            expect(page.locator(f'#progress [data-step="{step}"]')).to_be_hidden()
        info["destination"] = page.locator("#intro").inner_text()
        fee["next_step"](page, 8)
        assert report_data(page, url, case)["headline"] == info["report"]["headline"]
        page.locator('#controls a[href^="routes.html"]').click()
        page.wait_for_url("**/routes.html?order=*")
        assert dest["order_id"](page.url) == info["order"]
        page.reload(wait_until="domcontentloaded")
        assert route_data(page, case, None) == info["route"]
        page.locator("[data-route-check]").click()
        assert report_data(page, url, case)["headline"] == info["report"]["headline"]
        assert facts(page, url) == before
        info["roundtrip"] = True
    finally:
        dest["close_page"](page)
        info["pageErrors"] = errors
        if prefix:
            save_json(prefix.with_suffix(".json"), info)
    assert not errors, errors


def switch_flow(browser, width, proof):
    # 已有金额和内销条件仍保留；通过表单更改真正去向，检验有金额的旧报告。
    errors, info = [], {}
    page = quote["fixture"](browser, BASE, width, errors)
    prefix = proof/f"{width}-switch" if proof else None
    try:
        fee["next_step"](page, 8)
        report = page.locator("#quickConclDoc")
        expect(report.locator(".concl-verdict")).to_contain_text("整批多赚 35,000 元")
        url = page.url
        info["order"] = dest["order_id"](url)
        before = info["before"] = facts(page, url)
        dest["select_flow"](page, "export")
        fee["next_step"](page, 8)
        text = info["export"] = report.inner_text()
        check_report(text)
        assert not PRECISE_SAVINGS.search(text) and "35,000" not in text, text
        assert facts(page, url) == {**before, "flow": "export"}
        snap(page, report.locator(".concl-verdict"), prefix, "改出口")
        page.locator('#controls [data-action="back"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1")
        dest["select_flow"](page, "mainland")
        page.locator('#progress [data-step="8"]').click()
        expect(report.locator(".concl-verdict")).to_contain_text("整批多赚 35,000 元")
        expect(report).to_contain_text("六项条件核对")
        expect(report).not_to_contain_text("单一窗口")
        page.reload(wait_until="domcontentloaded")
        expect(report.locator(".concl-verdict")).to_contain_text("整批多赚 35,000 元")
        assert dest["order_id"](page.url) == info["order"]
        info["after"] = facts(page, url)
        assert before == info["after"], (before, info["after"])
        info["restoredMainland"] = report.locator(".concl-verdict").inner_text()
        snap(page, report.locator(".concl-verdict"), prefix, "恢复内销")
        page.locator("#title + .question-help-trigger").click()
        tip = page.locator(".question-help-pop")
        expect(tip).to_contain_text("备案清单")
        info["restoredMainlandHelp"] = tip.inner_text()
    finally:
        dest["close_page"](page)
        info["pageErrors"] = errors
        if prefix:
            save_json(prefix.with_suffix(".json"), info)
    assert not errors, errors


def fingerprint():
    root = Path(__file__).resolve().parents[1]
    return {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(root.iterdir())
            if f.is_file() and f.suffix in (".html", ".js", ".css")}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    cases = [*STORIES, "switch"]
    parser.add_argument("--cases", nargs="+", choices=cases, default=cases)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=False)
    start = fingerprint()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        failures = []
        try:
            for width in args.widths:
                for case in args.cases:
                    try:
                        if case == "switch":
                            switch_flow(browser, width, args.proof_dir)
                        else:
                            export_case(browser, width, case, args.proof_dir)
                    except AssertionError as exc:
                        failures.append((width, case, str(exc)))
                        print("FAIL", width, case, exc, flush=True)
                    else:
                        print("PASS", width, case, flush=True)
        finally:
            browser.close()
    end = fingerprint()
    if args.proof_dir:
        save_json(args.proof_dir/"源码与结果.json", {"start": start, "end": end, "errors": failures})
    assert start == end, "验收时产品源码变化，请在最终源码复验"
    if failures:
        raise SystemExit(1)
