"""在本机隔离 Chrome 检验四类贸易措施、路线收益与同单交接。"""
import argparse
import json
from pathlib import Path
import re
import runpy

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from route_step_ui import reveal_route_field

dest = runpy.run_path(str(Path(__file__).with_name("test-route-destination-browser.py")))
quote, common, fee = dest["quote"], dest["common"], dest["fee"]


def record(page, proof, name, selector):
    target = page.locator(selector)
    if proof:
        # The report can be redrawn in #results when local evidence arrives.
        if selector == "#quickConclDoc":
            page.locator("#results").scroll_into_view_if_needed()
            expect(target).to_be_visible()
        else:
            target.scroll_into_view_if_needed()
        page.screenshot(path=proof / (name + ".png"), animations="disabled")
    return target.inner_text()


def save(proof, name, data):
    if proof:
        (proof / (name + ".json")).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def step(page, n):
    if page.locator("body").get_attribute("data-page") != str(n):
        page.locator("#progress button").nth(n).click()
    expect(page.locator("body")).to_have_attribute("data-page", str(n))


def answer(page, choice):
    step(page, 6)
    option = page.locator(f'[data-condition="exceptions"][data-answer="{choice}"]')
    if option.get_attribute("aria-pressed") != "true":
        if not option.is_visible():
            reveal_condition(page, "exceptions")
        option.click()


def read_route(page):
    reveal_route_field(page, "checks")
    return {key: dest["read_visible"](page, "#" + key) for key in ("headline", "follow", "checks", "ledger")}


def check_pending(values):
    text = values["headline"] + " " + values["follow"]
    assert "排除凭证" in text and re.search("待|核对|先补|未", text), text
    assert not re.search("35,000|840,000", text + values["ledger"]), values
    assert re.search(r"四类贸易措施\s*待核", values["checks"]), values


def ask(page):
    panel = page.locator("#companion-panel")
    toggle = page.locator("[data-companion-toggle]")
    if not panel.is_visible():
        toggle.click()
    question = "这两条路每批差多少？"
    # 提交同一个业务问题，避免仅验证助手的默认开场白。
    previous = panel.locator(".companion-answer").count()
    panel.get_by_role("button", name=question, exact=True).click()
    result = panel.locator(".companion-answer").nth(previous)
    expect(result).to_be_visible()
    value = result.inner_text()
    toggle.click()
    return value


def proof_form(page, route_url):
    desk = page.context.new_page()
    url = page.evaluate("id => HainanOrderNavigation.deskUrl('calc', id)", dest["order_id"](route_url))
    desk.goto(url, wait_until="domcontentloaded")
    assert dest["order_id"](desk.url) == dest["order_id"](route_url)
    switch = desk.locator('[data-dview="form"]')
    if switch.is_visible():
        switch.click()
    return desk


def set_reference(desk, value):
    desk.locator('[data-bind="measures.additional"]').select_option("excluded")
    field = desk.locator('[data-bind="measures.additionalProof"]')
    field.fill(value)
    field.press("Tab")
    # 只核对隔离上下文中刚创建的虚构订单字段。
    saved = desk.evaluate("""id => HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11')
        .book.orders.find(o=>o.id===id).measures""", dest["order_id"](desk.url))
    assert saved["additional"] == "excluded" and saved["additionalProof"] == value, saved


def run(browser, base, width, case, proof):
    errors = []
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-{case}"
    data = {}
    try:
        choice = case if case in ("clear", "hit", "unknown") else "waived"
        answer(page, choice)
        if case == "blocked":
            if not page.locator('[data-condition-row="process"]').is_visible():
                reveal_condition(page, "process")
            page.locator('[data-condition="process"][data-answer="pack"]').click()
        step(page, 7)
        fee["cost_on_main"](page)
        page.locator('[data-value="baseline"]').fill("400000")
        fee["next_step"](page, 8)
        report = page.locator("#quickConclDoc")
        origin_id = dest["order_id"](page.url)
        route_url = page.locator('nav.voyage-lines a[href^="routes.html"]').get_attribute("href")
        desk = None
        if case in ("documented", "placeholder"):
            desk = proof_form(page, route_url)
            desk.on("pageerror", lambda exc: errors.append(str(exc)))
            set_reference(desk, "虚构验收单-09-001" if case == "documented" else "待补充")
            desk.goto("about:blank", wait_until="load")
            page.reload(wait_until="domcontentloaded")
        expect(report).to_be_visible()
        data["order"] = origin_id
        data["report"] = record(page, proof, name + "-主报告", "#quickConclDoc")
        if case in ("missing", "placeholder", "concurrent"):
            expect(report).to_contain_text("成本差额待算")
            expect(report).to_contain_text(re.compile("如果这项优惠办下来.{0,24}35,000 元"))
        elif case in ("clear", "documented"):
            expect(report.locator(".concl-verdict")).to_contain_text("整批多赚 35,000 元")
        elif case in ("hit", "blocked"):
            expect(report.locator(".concl-verdict")).to_contain_text("整批少赚 1,000 元")

        common["routes"](page)
        assert dest["order_id"](page.url) == origin_id
        dest["fill_trial"](page)
        values = data["route"] = read_route(page)
        record(page, proof, name + "-路线", "#headline")
        record(page, proof, name + "-核对", "#checks")
        assert common["order_values"](page, page.url, ["exceptions", "flow", "regime"]) == [choice, "mainland", "bonded"]
        if case in ("missing", "placeholder", "concurrent"):
            check_pending(values)
            result = data["assistant"] = ask(page)
            assert "排除凭证" in result and not re.search(r"35,000|840,000", result), result
            if case == "concurrent":
                desk = proof_form(page, page.url)
                desk.on("pageerror", lambda exc: errors.append(str(exc)))
                set_reference(desk, "虚构验收单-09-002")
                page.bring_to_front()
                dest["mainland_result"](page)
                data["afterAdd"] = read_route(page)
                set_reference(desk, "")
                page.bring_to_front()
                expect(page.locator("#headline")).to_contain_text("凭证")
                check_pending(read_route(page))
                data["afterClear"] = read_route(page)
                desk.goto("about:blank", wait_until="load")
            if case == "missing":
                route_url = page.url
                link = page.get_by_role("link", name="去本单专业台记录凭证")
                link.click()
                expect(page).to_have_url(re.compile(r"/desk\.html\?order=.*#calc$"))
                assert dest["order_id"](page.url) == origin_id
                if width < 600:
                    page.locator('[data-dview="form"]').click()
                reference = page.locator('[data-bind="measures.additionalProof"]')
                expect(reference).to_be_visible()
                expect(reference).to_be_editable()
                expect(reference).to_have_value("")
                data["proofDesk"] = record(page, proof, name + "-同单凭证入口", 'label:has([data-bind="measures.additionalProof"])')
                page.go_back(wait_until="domcontentloaded")
                expect(page).to_have_url(route_url)
                check_pending(read_route(page))
                dest["teaching"](page)
                check_pending(read_route(page))
            page.reload(wait_until="domcontentloaded")
            expect(page.locator("#headline")).to_contain_text("凭证")
            check_pending(read_route(page))
            page.locator("#resume-journey").click()
            expect(page.locator("body")).to_have_attribute("data-page", "8")
            expect(page.locator("#quickConclDoc")).to_contain_text("成本差额待算")
            common["routes"](page)
            page.locator("[data-route-check]").click()
            expect(page.locator("body")).to_have_attribute("data-page", "6")
        elif case in ("clear", "documented"):
            dest["mainland_result"](page)
            assert re.search(r"四类贸易措施\s*符合", values["checks"]), values
            result = data["assistant"] = ask(page)
            assert "35,000" in result, result
            page.locator("[data-route-check]").click()
            expect(page.locator("body")).to_have_attribute("data-page", "8")
            expect(report.locator(".concl-verdict")).to_contain_text("整批多赚 35,000 元")
        elif case in ("hit", "blocked"):
            assert re.search(r"四类贸易措施\s*不符" if case == "hit" else r"超出微小加工\s*不符", values["checks"]), values
            if case == "blocked":
                assert "35,000" not in page.locator("#ledger tr.total td").nth(1).inner_text(), values
            assert re.search(r"多花\s*1,000\s*元", values["follow"]), values
            assert "840,000" not in values["follow"]
            page.locator("[data-route-check]").click()
            expect(page.locator("body")).to_have_attribute("data-page", "6")
        else:
            assert re.search(r"四类贸易措施\s*待核", values["checks"]), values
            assert re.search("假设|先按|暂按|若|如果", values["headline"] + values["follow"]), values
            page.locator("[data-route-check]").click()
            expect(page.locator("body")).to_have_attribute("data-page", "6")
        data["returnStep"] = page.locator("body").get_attribute("data-page")
        assert dest["order_id"](page.url) == origin_id
        assert common["order_values"](page, page.url, ["exceptions", "flow", "regime"]) == [choice, "mainland", "bonded"]
        assert not errors, errors
    finally:
        save(proof, name, data)
        dest["close_page"](page)


if __name__ == "__main__":
    cases = ["missing", "documented", "placeholder", "clear", "hit", "unknown", "concurrent", "blocked"]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", type=int, nargs="+", default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=cases, default=cases)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            for case in args.cases:
                run(browser, args.url, width, case, args.proof_dir)
                print(f"PASS {width}px {case}", flush=True)
        browser.close()
