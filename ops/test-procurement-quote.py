"""Run against a served candidate with real leads and the same-origin ECB rate endpoint."""
import argparse
from decimal import Decimal
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_document_field, show_in_details


def exercise(browser, base, width, lead_id):
    origin=urlsplit(base)
    context=browser.new_context(viewport={"width":width,"height":900}, locale="zh-CN", reduced_motion="reduce")
    context.grant_permissions(["clipboard-read","clipboard-write"], origin=f"{origin.scheme}://{origin.netloc}")
    page=context.new_page()
    page.set_default_timeout(10000)
    errors=[]
    page.on("pageerror",lambda exc: errors.append(str(exc)))
    page.goto(base)
    page.locator(".lead-card").first.wait_for()
    card=page.locator(f'.lead-board [data-lead-supply="{lead_id}"]')
    if card.count():
        card.click()
    else:
        page.locator("[data-lead-all]").click()
        page.locator(f'.lead-index-item [data-lead-detail="{lead_id}"]').click()
        page.locator(f'.lead-detail [data-lead-supply="{lead_id}"]').click()
    article=page.locator(f"#lead-{lead_id}")
    sourcing=article.locator(".lead-sourcing")
    expect(sourcing.locator("select")).to_be_visible()
    expect(sourcing).to_contain_text("未收录厂家货价或到仓运价")
    sourcing.locator("select").select_option("freight")
    freight=sourcing.locator("textarea").input_value()
    assert "请货代" in freight and "请厂家列明" not in freight
    sourcing.locator("[data-lead-copy]").click()
    expect(sourcing.locator(".lead-status")).to_contain_text("已复制")
    assert page.evaluate("navigator.clipboard.readText()").splitlines() == freight.splitlines()
    article.locator("[data-lead-use]").click()
    page.locator("#story").press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    panel=page.locator(".procurement-note")
    panel.locator(":scope > summary").click()
    expect(panel.get_by_role("link",name="采购原文")).to_be_visible()
    panel.get_by_text("找厂家和货代询价",exact=True).click()
    panel.locator("[data-proc=item]").fill("验收用批次测试料件 10 件")
    panel.locator("[data-proc-copy]").click()
    inquiry=panel.locator("textarea[readonly]").input_value()
    assert "验收用批次测试料件 10 件" in inquiry and "交付地" in inquiry and "货代" in inquiry
    expect(panel.locator("[data-proc-copy]")).to_have_text("已复制询价内容")
    assert page.evaluate("navigator.clipboard.readText()").splitlines() == inquiry.splitlines()
    panel.get_by_text("算运费上限和整批毛利",exact=True).click()
    def fill(field,value):
        panel.locator(f"[data-proc={field}]").fill(value)
    fill("revenue","105000")
    fill("cost","81000")
    fill("target","11000")
    expect(panel.locator(".proc-result")).to_contain_text("13,000")
    fill("freight","3000")
    fill("baseline","91000")
    expect(panel.locator(".proc-result")).to_contain_text("21,000")
    expect(panel.locator(".proc-result")).to_contain_text("7,000")
    page.reload()
    panel.locator(":scope > summary").click()
    expect(panel.locator(".proc-result")).to_contain_text("21,000")
    if lead_id=="ha-2026-0098":
        panel.locator("[data-proc=fit]").select_option("no")
        expect(panel.locator(".proc-result")).to_contain_text("暂缓报价")
        expect(panel.locator(".proc-result")).not_to_contain_text("21,000")
    next_button=page.locator("button[data-action=next]:visible").first
    next_button.click()
    expect(page.locator("body")).to_have_attribute("data-page","2")
    show_in_details(page.locator("[data-document-mode=total]")).click()
    line=lambda key:page.locator(f'[data-line-num="0"][data-line-field="{key}"]')
    show_document_field(line("currency")).select_option("USD")
    show_document_field(line("documentTotal")).fill("100")
    with page.expect_response(lambda response: "/api/quote-rates" in response.url) as live:
        show_document_field(page.locator("[data-doc-rate=exchange]")).click()
    rates=live.value.json()
    assert live.value.ok and rates["ok"] and rates["date"] and rates["source"].startswith("https://www.ecb.europa.eu/")
    expect(line("exchange")).to_have_value(rates["rates"]["USD"])
    show_document_field(line("freightStatus")).select_option("included")
    show_document_field(line("insuranceStatus")).select_option("included")
    cny=(Decimal(rates["rates"]["USD"])*100).quantize(Decimal(".01"))
    expect(page.locator("[data-value=imported]")).to_have_value(str(cny))
    page.locator("[data-new-order]").click()
    expect(page.locator("#story")).to_have_value("")
    page.locator("#story").fill("进口石英毛坯，在海南切割加工光学零件，销往广东。")
    page.locator("#story").press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    expect(panel).to_have_count(0)
    next_button.click()
    expect(page.locator("[data-value=imported]")).to_have_value("")
    assert not errors,errors
    print(f"PASS {width}px {lead_id} · supplied terms/clipboard/freight cap/profit/reload/new order · ECB {rates['date']} USD {rates['rates']['USD']}",flush=True)
    context.close()


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--url",default="http://127.0.0.1:8876/")
    cli.add_argument("--lead",action="append",help="open lead ID, can be repeated")
    args=cli.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        for width in (1440,390):
            for lead in args.lead or ["sz-hw20326069","ha-2026-0098"]:
                exercise(browser,args.url.rstrip("/")+"/",width,lead)
