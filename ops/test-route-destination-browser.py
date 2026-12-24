"""在本机隔离 Chrome 检验成品去向、路线收益及原单交接。"""
import argparse
import json
import re
import runpy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from route_step_ui import reveal_route_field, route_example

quote = runpy.run_path(str(Path(__file__).with_name("test-auto-quote-browser.py")))
common, fee = quote["common"], quote["fee"]
STORY = "进口澳大利亚冻牛肉，在海南腌制烘烤成牛肉干，成品直接出口新加坡"
AMOUNTS = {"imported": "300000", "domestic": "0", "sale": "500000", "tariffRate": "12"}
KEYS = ["flow", "story", "imported", "domestic", "sale", "rate", "extra", "regime", "flowDate", "quotePrefilled", "compareMode", "saleBasis"]


def fill_trial(page):
    for key, value in AMOUNTS.items():
        reveal_route_field(page, key).fill(value)
    reveal_route_field(page, "extraPerBatch").fill("1000")
    for key, value in (("fundRate", "0"), ("batches", "24"), ("oneOff", "0")):
        reveal_route_field(page, key).fill(value)


def read_visible(page, selector):
    elem = page.locator(selector)
    return elem.inner_text() if elem.is_visible() else ""


def scope_result(page, flow, width, case, proof):
    expect(page.locator("#headline")).to_be_visible()
    parts = {name: read_visible(page, "#" + name) for name in
             ("headline", "follow", "ledger", "checks", "line", "handoff-status")}
    if proof:
        page.locator("#headline").scroll_into_view_if_needed()
        page.screenshot(path=proof / f"{width}-{case}.png", animations="disabled")
        (proof / f"{width}-{case}.json").write_text(json.dumps(parts, indent=2, ensure_ascii=False), encoding="utf-8")
    result = parts["headline"] + " " + parts["follow"]
    assert not re.search(r"(?:少花|多花|省下|节省)\s*[\d,]+\s*元", result), (width, case, result)
    assert ("出口" if flow == "export" else "岛内") in result, (width, case, result)
    assert not re.search(r"[+＋]?35,000|840,000", " ".join(parts.values())), (width, case, parts)
    expect(page.locator("#entry")).to_be_hidden()
    expect(page.locator("#ledger")).to_be_hidden()
    expect(page.locator("[data-route-check]")).to_have_text(re.compile("报告"))


def close_page(page):
    page.goto("about:blank", wait_until="load")
    page.context.unroute_all(behavior="wait")
    page.context.close()


def order_id(url):
    return parse_qs(urlsplit(url).query)["order"][0]


def legacy_pending(page, url, saved):
    # 模拟修复前在同一单留下的待交回金额，费用恰好同值也不能改变“人工”来源。
    order = dict(zip(KEYS, saved))
    values = {"imported": "123456", "sale": "888888", "rate": "6", "extra": order["extra"] or "1500"}
    payload = {"values": values, "base": {k: order[k] or "" for k in values}, "assumed": ["extra"]}
    page.evaluate("""([id,rec]) => localStorage.setItem('hainan-route-pending-v1.' + id,
                     JSON.stringify({...rec, at: Date.now()}))""", [order_id(url), payload])


def returned(page, url, saved, step):
    expect(page.locator("body")).to_have_attribute("data-page", str(step))
    assert order_id(page.url) == order_id(url), (page.url, url)
    current = common["order_values"](page, url, KEYS)
    assert current == saved, (saved, current)


def select_flow(page, flow):
    if page.locator("body").get_attribute("data-page") != "1":
        page.locator("#progress button").nth(1).click()
    choice = page.locator(f'[data-flow="{flow}"]')
    if not choice.is_visible():
        page.locator("details").filter(has=choice).locator("summary").click()
    choice.click()
    if flow == "island":
        page.locator("[data-flow-date]").fill("2026-12-07")
        page.locator("[data-flow-date]").press("Tab")


def report(page, flow, proof=None, case=""):
    verdict = page.locator("#quickConclDoc .concl-verdict")
    expect(verdict).to_contain_text("出口" if flow == "export" else "岛内")
    if proof:
        verdict.scroll_into_view_if_needed()
        page.screenshot(path=proof / f"{case}-返回原报告.png", animations="disabled")


def teaching(page):
    route_example(page, "clove")
    expect(page.locator("#goods-what")).to_contain_text("教学")
    expect(page.locator("#ledger table")).to_be_visible()
    expect(page.locator("#imported")).to_have_value("400000")
    reveal_route_field(page, "tariffRate").fill("21")
    expect(page.locator("[data-route-check]")).to_be_hidden()
    route_example(page, "own")


def direct(browser, base, width, proof):
    errors = []
    page = quote["isolated_page"](browser, width, base, errors)
    try:
        url = common["new_order"](page, base, STORY)
        values = common["order_values"](page, url, KEYS)
        assert values[0] == "export", values
        if page.locator("#imported").is_visible() and page.locator("#imported").is_editable():
            fill_trial(page)
        scope_result(page, "export", width, "直接出口", proof)
        teaching(page)
        scope_result(page, "export", width, "直接出口-退出教学", proof)
        page.reload(wait_until="domcontentloaded")
        scope_result(page, "export", width, "直接出口-刷新", proof)
        legacy_pending(page, url, values)
        page.locator("#resume-journey").click()
        returned(page, url, values, 1)
        common["routes"](page)
        assert order_id(page.url) == order_id(url)
        legacy_pending(page, url, values)
        page.locator("[data-route-check]").click()
        returned(page, url, values, 8)
        report(page, "export", proof, f"{width}-直接出口")
        assert not errors, errors
    finally:
        close_page(page)


def mainland_result(page):
    expect(page.locator("#headline")).to_contain_text(re.compile(r"少花\s*35,000\s*元"))
    expect(page.locator("#follow")).to_contain_text(re.compile(r"少花\s*840,000\s*元"))
    expect(page.locator("#ledger tr.total td").nth(1)).to_have_text("+35,000")


def changed(browser, base, width, flow, proof):
    errors = []
    page = quote["fixture"](browser, base, width, errors)
    try:
        fee["next_step"](page, 8)
        expect(page.locator("#quickConclDoc .concl-verdict")).to_contain_text("整批多赚 35,000 元")
        common["routes"](page)
        url = page.url
        fill_trial(page)
        mainland_result(page)
        page.locator("#resume-journey").click()
        expect(page.locator("body")).to_have_attribute("data-page", "8")
        select_flow(page, flow)
        page.locator("#progress button").nth(8).click()
        report(page, flow)
        values = common["order_values"](page, url, KEYS)
        assert values[0] == flow and values[2:8] == ["300000", "0", "500000", "12", "1000", "bonded"], values
        common["routes"](page)
        assert order_id(page.url) == order_id(url)
        scope_result(page, flow, width, flow, proof)
        page.reload(wait_until="domcontentloaded")
        scope_result(page, flow, width, flow + "-刷新", proof)
        teaching(page)
        scope_result(page, flow, width, flow + "-退出教学", proof)
        legacy_pending(page, url, values)
        page.locator("#resume-journey").click()
        returned(page, url, values, 8)
        page.reload(wait_until="domcontentloaded")
        returned(page, url, values, 8)
        report(page, flow, proof, f"{width}-{flow}")
        select_flow(page, "mainland")
        common["routes"](page)
        assert order_id(page.url) == order_id(url)
        mainland_result(page)
        reveal_route_field(page, "tariffRate").fill("8")
        page.locator("[data-route-check]").click()
        expect(page.locator("#quickConclDoc .concl-verdict")).to_contain_text("整批多赚 23,000 元")
        assert common["order_values"](page, url, ["flow", "rate", "extra"]) == ["mainland", "8", "1000"]
        assert not errors, errors
    finally:
        close_page(page)


def unknown(browser, base, width, proof):
    errors = []
    page = quote["fixture"](browser, base, width, errors)
    try:
        select_flow(page, "unknown")
        common["routes"](page)
        url = page.url
        fill_trial(page)
        for refresh in (False, True):
            if refresh:
                page.reload(wait_until="domcontentloaded")
            mainland_result(page)
            result = page.locator(".verdict").inner_text()
            assert re.search(r"去向.{0,6}(待|未|不明|不确定)|尚未.{0,6}去向", result), result
            assert re.search(r"假设|暂按|先按|如果|若", result) and "内地" in result, result
        if proof:
            page.locator("#headline").scroll_into_view_if_needed()
            page.screenshot(path=proof / f"{width}-未知去向.png", animations="disabled")
        page.locator("#resume-journey").click()
        assert order_id(page.url) == order_id(url)
        expect(page.locator("body")).to_have_attribute("data-page", "1")
        assert common["order_values"](page, url, ["flow"]) == ["unknown"]
        assert not errors, errors
    finally:
        close_page(page)


def independent(browser, base, width, proof):
    errors = []
    page = quote["isolated_page"](browser, width, base, errors)
    try:
        page.goto(base.rstrip("/") + "/routes.html", wait_until="domcontentloaded")
        expect(page.locator("#imported")).to_have_value("")
        fill_trial(page)
        mainland_result(page)
        expect(page.locator(".verdict")).to_contain_text(re.compile(r"独立|假设"))
        teaching(page)
        page.reload(wait_until="domcontentloaded")
        mainland_result(page)
        assert not errors, errors
    finally:
        close_page(page)


def ask_scope(page, width, proof, case):
    panel = page.locator("#companion-panel")
    toggle = page.locator("[data-companion-toggle]")
    if not panel.is_visible():
        toggle.click()
    question = "这笔订单为什么没有路线收益？"
    # 出口接单页换了快捷提问，仍按原句检验本单不适用内地收益的解释。
    if page.locator('#export-quote[data-export-step="home"]').is_visible():
        expect(panel.get_by_role("button", name="这笔出口订单，海南能帮什么？", exact=True)).to_be_visible()
        panel.locator("#companion-question").fill(question)
        panel.locator("[data-companion-send]").click()
    else:
        panel.get_by_role("button", name=question, exact=True).click()
    turn = panel.locator(".companion-turn").filter(has=page.locator(".companion-question", has_text=question)).last
    answer = turn.locator(".companion-answer")
    expect(answer).to_contain_text("出口")
    expect(answer).to_contain_text("内地")
    assert not re.search(r"35,000|840,000", answer.inner_text()), answer.inner_text()
    if proof:
        (proof / f"{width}-{case}-助手.txt").write_text(answer.inner_text(), encoding="utf-8")
    toggle.click()


def assistant(browser, base, width, proof):
    errors = []
    page = quote["isolated_page"](browser, width, base, errors)
    try:
        common["new_order"](page, base, STORY)
        ask_scope(page, width, proof, "直接出口")
        assert not errors, errors
    finally:
        close_page(page)


def concurrent(browser, base, width, proof):
    errors = []
    page = quote["fixture"](browser, base, width, errors)
    try:
        common["routes"](page)
        url = page.url
        fill_trial(page)
        mainland_result(page)
        # 第二个标签沿用同一个禁用 service worker、拦截网络与 WebSocket 的隔离上下文。
        another = page.context.new_page()
        another.on("pageerror", lambda error: errors.append(str(error)))
        another.goto(page.locator("#resume-journey").get_attribute("href"), wait_until="domcontentloaded")
        expect(another.locator("body")).to_have_attribute("data-page", "7")
        select_flow(another, "export")
        assert common["order_values"](another, url, ["flow"]) == ["export"]
        page.bring_to_front()
        try:
            expect(page.locator("#headline")).to_contain_text("出口", timeout=4000)
        finally:
            scope_result(page, "export", width, "双标签改出口", proof)
        ask_scope(page, width, proof, "双标签改出口")
        select_flow(another, "mainland")
        assert common["order_values"](another, url, ["flow"]) == ["mainland"]
        page.bring_to_front()
        mainland_result(page)
        assert order_id(page.url) == order_id(url)
        assert not errors, errors
        another.goto("about:blank", wait_until="load")
    finally:
        close_page(page)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    cases = ["direct", "export", "island", "unknown", "independent", "concurrent", "assistant"]
    parser.add_argument("--cases", nargs="+", choices=cases, default=cases)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            for case in args.cases:
                if case in ("export", "island"):
                    changed(browser, args.url, width, case, args.proof_dir)
                else:
                    {"direct": direct, "unknown": unknown, "independent": independent, "concurrent": concurrent, "assistant": assistant}[case](browser, args.url, width, args.proof_dir)
                print(f"PASS {width}px {case}", flush=True)
        browser.close()
