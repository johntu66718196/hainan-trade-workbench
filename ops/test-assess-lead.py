"""Exercise the public project's company-assessment link against real browser storage."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from film import skip_opening  # noqa: E402
import argparse
import re
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright


def exercise(browser, base, width):
    context = browser.new_context(viewport={"width": width, "height": 844}, locale="zh-CN")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    first, second = "sz-hw20326069", "tz-2026-10402"
    story = page.locator("#story")

    def progress():
        return page.evaluate("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'))")

    def orders():
        return page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16'))?.orders || []")

    def open_project(lead_id):
        target = urljoin(base, "?assessLead=" + lead_id + "#story")
        if page.url == target:
            page.reload()
            skip_opening(page)
        else:
            page.goto(target)
            skip_opening(page)
        expect(story).to_be_focused()
        expect(story).to_be_in_viewport()
        assert page.evaluate("HainanOpportunity.current().lead.id") == lead_id
        state = progress()
        key = state["openingDraftId"] or state["orderId"]
        assert page.evaluate("HainanCompanion.scope()") == "order:" + key
        return key

    page.goto(base)

    skip_opening(page)
    own = "我在海南组装自有工业阀门，交付广东客户。"
    story.fill(own)
    before = progress()
    page.goto(urljoin(base, "?assessLead=unknown-id#story"))
    skip_opening(page)
    expect(page.locator("#notice")).to_contain_text("找不到")
    expect(story).to_have_value(own)
    assert progress() == before and orders() == []
    page.route('**/api/leads', lambda route:route.fulfill(status=503, body='unavailable'))
    page.goto(urljoin(base, '?assessLead='+first+'#story'))
    skip_opening(page)
    expect(page.locator('#notice')).to_contain_text('刷新重试')
    expect(story).to_have_value(own)
    assert progress() == before and orders() == []
    page.unroute('**/api/leads')

    first_order = open_project(first)
    assert "深圳水务格兰富" in story.input_value() and "福田分公司" in story.input_value()
    # 公告写明采购人在内地，销售去向替用户填好；用户自己的工序、报价、成本和企业都留空。
    assert progress()["flow"] == "mainland"
    assert all(progress()[key] == "" for key in ["process", "sale", "imported", "domestic", "extra", "baseline", "rate", "company"])
    assert len(orders()) == 2
    original_id = next(o["id"] for o in orders() if o["question"] == own)
    assert all(o["openingDraft"]["orderId"] == "" for o in orders())
    if width == 1440:
        page.locator("[data-companion-toggle]").click()
        page.locator("#companion-question").fill("这单先找哪个厂家核对型号？")
        with page.expect_response(lambda response: response.url.endswith("/api/assistant/turn")) as turn:
            page.locator("[data-companion-send]").click()
        reply = turn.value.json()
        assert reply["leadId"] == first and reply["action"] == "procurement", reply
        expect(page.locator(".companion-turn").last).to_contain_text("格兰富")
        page.locator("[data-companion-toggle]").click()

    project_story = "我公司给深圳水务供应格兰富水下备件，从日本采购后在海南装配。"
    story.fill(project_story)
    page.route('**/api/leads', lambda route:route.fulfill(status=503, body='unavailable'))
    page.reload()
    skip_opening(page)
    expect(story).to_be_focused()
    expect(story).to_have_value(project_story)
    assert progress()["openingDraftId"] == first_order
    page.unroute('**/api/leads')
    second_order = open_project(second)
    assert first_order != second_order and "德普拉" in story.input_value()
    assert open_project(first) == first_order
    expect(story).to_have_value(project_story)
    assert len(orders()) == 3

    story.press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    bidder = page.locator('[data-proc-company-field="bidder"]')
    bidder.fill("海南自填供货企业")
    page.locator('[data-proc-company-field="revenue"]').fill("89123.45")
    assert progress()["orderId"] == first_order
    assert page.evaluate("HainanCompanion.scope()") == "order:" + first_order
    assert len(orders()) == 3 and not next(o for o in orders() if o["id"] == first_order).get("openingDraft")
    page.reload()
    skip_opening(page)
    expect(bidder).to_have_value("海南自填供货企业")
    assert open_project(first) == first_order
    expect(story).to_have_value(project_story)
    revised = project_story + " 我们负责送到深圳仓库。"
    story.fill(revised)
    assert open_project(second) == second_order
    assert open_project(first) == first_order
    expect(story).to_have_value(revised)
    story.press("Enter")
    expect(bidder).to_have_value("海南自填供货企业")
    expect(page.locator('[data-proc-company-field="revenue"]')).to_have_value("89123.45")
    assert progress()["orderId"] == first_order and len(orders()) == 3
    page.goto(urljoin(base, "?journey=1&order=" + original_id))
    skip_opening(page)
    expect(story).to_have_value(own)
    assert progress()["openingDraftId"] == original_id
    assert not errors, errors
    context.close()
    print(f"PASS {width}px · project selection, unknown id, existing personal draft, refresh, order promotion, repeat project, original quotation and two independent projects", flush=True)


def exercise_route_chat(browser, base, width):
    context = browser.new_context(viewport={"width": width, "height": 844}, locale="zh-CN")
    page = context.new_page()
    first, second = "sz-hw20326069", "tz-2026-10402"
    panel = page.locator("#companion-panel")
    latest = page.locator(".companion-turn").last
    toggle = page.locator("[data-companion-toggle]")
    story = page.locator("#story")

    def open_chat():
        if not panel.is_visible():
            toggle.click()

    def ask(q, lead, text):
        open_chat()
        page.locator("#companion-question").fill(q)
        with page.expect_response(lambda response: response.url.endswith("/api/assistant/turn")) as response:
            page.locator("[data-companion-send]").click()
        payload = response.value.json()
        assert payload["leadId"] == lead and payload["action"] == "procurement", payload
        expect(latest.locator(".companion-answer")).to_contain_text(text)
        return page.locator(".companion-turn").count()

    def company():
        if panel.is_visible():
            toggle.click()
        page.locator("#next").click()
        expect(story).to_be_focused()
        expect(story).to_be_in_viewport()
        return page.evaluate("HainanCompanion.scope()")

    def route(lead):
        page.locator(f'.lead-board a[data-compare-lead="{lead}"]:visible').first.click()
        expect(page.locator("#comparison-content")).to_be_visible()
        return page.evaluate("HainanCompanion.scope()")

    page.goto(base)

    skip_opening(page)
    story.fill('我在海南组装自己的阀门，交付广东客户。')
    ask('我准备报8万，成本5万，想赚2万，最多能花多少运费', '', '10,000 元')
    toggle.click()
    assert route(first) == "order:procurement-preview:" + first
    route_difference = re.search(r'\d[\d,.]*', page.locator('#result').inner_text()).group()
    ask("这单走海南省多少？", first, route_difference)
    ask("我准备报10万，成本7万，想赚2万，最多能花多少运费", first, "10,000 元")
    first_scope = company()
    own_link=page.locator('[data-return-assessment]').get_attribute('href')
    assert not first_scope.startswith("order:procurement-preview:")
    open_chat()
    expect(page.locator(".companion-turn")).to_have_count(2)
    ask("如果运费1.1万呢", first, "19,000 元")
    assert page.evaluate("HainanOpportunity.current().quote") == {}
    toggle.click()
    assert route(second) == "order:procurement-preview:" + second
    open_chat()
    expect(page.locator(".companion-turn")).to_have_count(0)
    ask("这单要供什么？", second, "厨房设备")
    assert company() != first_scope
    open_chat()
    expect(page.locator(".companion-turn")).to_have_count(1)
    expect(latest).to_contain_text("厨房设备")
    toggle.click()
    assert route(first) == first_scope
    open_chat()
    expect(page.locator(".companion-turn")).to_have_count(3)
    assert company() == first_scope
    page.reload()
    skip_opening(page)
    open_chat()
    expect(page.locator(".companion-turn")).to_have_count(3)
    expect(latest).to_contain_text("19,000 元")
    page.goto(own_link)
    skip_opening(page)
    open_chat()
    expect(page.locator('.companion-turn')).to_have_count(1)
    expect(latest).to_contain_text('我准备报8万')
    context.close()
    print(f"PASS {width}px · route CTA, preview chat adopted once, question and quotation followup retained, two project conversations isolated", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8878/")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in [1440, 390]:
            exercise(browser, args.url, width)
            exercise_route_chat(browser, args.url, width)
        browser.close()
