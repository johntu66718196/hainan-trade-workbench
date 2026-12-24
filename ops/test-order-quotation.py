"""Exercise commercial estimates in a clean browser, without sending a test order to a research service."""
from pathlib import Path
import runpy

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field


local_site = runpy.run_path(str(Path(__file__).with_name("test-harness-coach.py")))["local_site"]


def exercise(browser, base, width, normal_only):
    page = browser.new_page(viewport={"width": width, "height": 880}, locale="zh-CN")
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.route("**/api/**", lambda route: route.fulfill(status=503, json={"ok": False, "error": "报价离线回归"}))
    page.goto(base + "?journey=new")
    story = "我把进口成品阀运到海南，换包装后卖到广东。" if normal_only else "我想进口阀门部件，在海南组装工业阀门再卖到广东。"
    page.locator("#story").fill(story)
    page.locator("#story").press("Enter")
    next_step = page.locator('[data-action="next"]')

    def fill(key, value):
        field = page.locator(f'[data-value="{key}"]')
        field.fill(value)
        field.blur()

    def recorded_sale():
        return page.evaluate("""() => {
          const book=JSON.parse(localStorage.getItem("hainan_trade_desk_v16"));
          return book.orders.find(order=>order.id===book.active).sale;
        }""")

    if normal_only:
        page.locator('[data-triage-process="pack"]').click()
        next_step.click()
        reveal_quote_field(page, "sale")
        fill("sale", "980000")
        assert recorded_sale() == ""
        basis = page.locator("[data-sale-basis]")
        reveal_quote_field(page, "sale")
        basis.select_option("agreed")
        expect(page.locator('[data-value="sale"]')).to_have_value("")
        reveal_quote_field(page, "sale")
        fill("sale", "970000")
        reveal_quote_field(page, "sale")
        basis.select_option("target")
        page.reload()
        expect(page.locator('[data-value="sale"]')).to_have_value("980000")
        assert recorded_sale() == "970000"
    else:
        for key, value in [("imported", "400000"), ("domestic", "100000"), ("sale", "980000")]:
            next_step.click()
            fill(key, value)
        for _ in range(2):
            next_step.click()
        # The six conditions share one page; answering them stays on it.
        expect(page.locator("body")).to_have_attribute("data-page", "6")
        conditions = [("legal", "yes"), ("industry", "yes"), ("filing", "yes"), ("process", "make"),
                      ("exceptions", "clear"), ("regime", "bonded")]
        for key, value in conditions:
            reveal_condition(page, key)
            page.locator(f'[data-condition="{key}"][data-answer="{value}"]').click()
            expect(page.locator("body")).to_have_attribute("data-page", "6")
        next_step.click()
        expect(page.locator("body")).to_have_attribute("data-page", "7")
        reveal_quote_field(page, "quoteReliefCost")
        fill("quoteReliefCost", "3000")
    reveal_quote_field(page, "quoteCommonCost")
    fill("quoteCommonCost", "890000")
    reveal_quote_field(page, "quoteOrdinaryDuty")
    fill("quoteOrdinaryDuty", "16000")
    summary = page.locator("[data-quote-summary]")
    expect(summary).to_contain_text("74,000")
    expect(summary).to_contain_text("906,000")
    if normal_only:
        expect(summary).not_to_contain_text("若本项关税全免")
    else:
        expect(summary).to_contain_text("87,000")
        expect(summary).to_contain_text("13,000")
        page.locator("details.quote-compare > summary").click()
        reveal_quote_field(page, "compareMode")
        page.locator("[data-compare-mode]").select_option("mainland")
        reveal_quote_field(page, "rate")
        expect(page.locator('[data-value="rate"]')).to_be_visible()
    next_step.click()
    report = page.locator("#quickConclDoc")
    expect(report).to_contain_text("74,000")
    expect(report).to_contain_text("客户目标价")
    expect(report).not_to_contain_text("可以免征进口关税")
    assert recorded_sale() == ("970000" if normal_only else "")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with local_site() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440, 390):
            for normal_only in (True, False):
                exercise(browser, base, width, normal_only)
        browser.close()
    print("PASS: target and agreed prices, ordinary and conditional quotations, desktop and mobile.")
