"""Exercise original currencies, documented and tentative values through the public journey."""
import re
import runpy
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_document_field, show_in_details


def exercise(browser, base, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, locale="zh-CN", reduced_motion="reduce")
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.route("**/api/quote-rates", lambda route: route.fulfill(json={
        "ok": True, "date": "2026-12-04", "rates": {"USD": "7.200000", "EUR": "7.800000"}}))
    page.goto(base + "?journey=new")
    page.locator("#story").fill("进口阀体，在海南组装调节阀，再卖到广东。")
    page.locator("#story").press("Enter")
    mainland=page.locator("[data-flow=mainland]")
    if mainland.get_attribute("aria-pressed")!="true":
        mainland.click()
    next_button = page.locator("button[data-action=next]:visible").first
    next_button.click()
    amount = page.locator("[data-value=imported]")
    line = lambda name: page.locator(f'[data-line-num="0"][data-line-field="{name}"]')
    show_in_details(page.locator("[data-document-mode=total]")).click()
    expect(page.locator("[data-quote-warning]")).to_be_empty()
    show_document_field(line("currency")).select_option("USD")
    show_document_field(line("documentTotal")).fill("1000")
    show_document_field(page.locator("[data-doc-rate=exchange]")).click()
    expect(line("exchange")).to_have_value("7.200000")
    show_document_field(line("freightStatus")).select_option("extra")
    show_document_field(line("freightCurrency")).select_option("EUR")
    show_document_field(line("freightAmount")).fill("50")
    show_document_field(page.locator("[data-doc-rate=freightFx]")).click()
    expect(line("freightFx")).to_have_value("7.800000")
    show_document_field(line("insuranceStatus")).select_option("included")
    expect(amount).to_have_value("7590.00")
    page.reload()
    expect(amount).to_have_value("7590.00")
    expect(page.locator(".line-editor")).to_contain_text("2026-12-04")
    # A typed estimate is local and must not silently overwrite the original fee.
    assert page.evaluate("HainanQuoteActions.freight({amount:'60',currency:'EUR',trial:true}).message").find("7,668") >= 0
    expect(line("freightAmount")).to_have_value("50")
    show_document_field(line("freightStatus")).select_option("included")
    expect(amount).to_have_value("7200.00")
    show_document_field(line("freightStatus")).select_option("unknown")
    expect(amount).to_have_value("")
    next_button.click()
    page.locator("[data-value=domestic]").fill("0")
    next_button.click()
    show_in_details(page.locator("[data-document-mode=total]")).click()
    show_document_field(line("documentTotal")).fill("11300")
    show_document_field(line("taxBasis")).select_option("gross")
    show_document_field(line("taxRate")).fill("13")
    show_in_details(page.locator("[data-value=sale]"))
    expect(page.locator("[data-value=sale]")).to_have_value("10000.00")
    next_button.click()
    expect(page.locator("#work")).to_contain_text("请确认运费")
    page.locator('[data-step="2"]').click()
    show_document_field(line("freightStatus")).select_option("extra")
    show_in_details(page.locator("[data-document-mode=unit]")).click()
    show_document_field(line("unitPrice")).fill("10")
    show_document_field(line("quantity")).fill("100")
    expect(amount).to_have_value("7590.00")
    show_in_details(page.locator("[data-document-mode=unknown]")).click()
    expect(amount).to_have_value("")
    page.locator("[data-action=resume-quote]").click()
    expect(amount).to_have_value("7590.00")
    show_in_details(page.locator("[data-action=direct-cny]")).click()
    amount.fill("8000")
    show_in_details(page.locator("[data-document-mode=total]")).click()
    expect(amount).to_have_value("8000")
    expect(page.locator("[data-quote-warning]")).to_contain_text(re.compile("原填总价.*8,000"))
    show_in_details(page.locator("[data-action=use-lines]")).click()
    expect(amount).to_have_value("7590.00")
    show_document_field(line("currency")).select_option("EUR")
    expect(line("exchange")).to_have_value("")
    expect(amount).to_have_value("")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    local_site = runpy.run_path(str(Path(__file__).with_name("test-harness-coach.py")))["local_site"]
    with local_site(order_turns=True) as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440, 390):
            exercise(browser, base, width)
    print("PASS: two viewports, currencies, expense states, rates, tax, restoration, trials and independent totals")
