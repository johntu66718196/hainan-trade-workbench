"""Verify the procurement route editor, downloaded calculation and real DSH assistant together."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(browser,base,width):
    context=browser.new_context(viewport={"width":width,"height":900},locale="zh-CN",reduced_motion="reduce")
    page=context.new_page()
    errors=[]
    page.on("pageerror",lambda exc:errors.append(str(exc)))
    page.goto(base)
    first,second="sz-hw20326069","tz-2026-10402"
    dialog=page.locator("#lead-dialog")
    editor=dialog.locator(".lead-route-editor")
    answer=page.locator(".companion-answer").last

    def opened(lead_id, exported=None, missing=False):
        if page.locator("#companion-panel").is_visible():
            page.locator("[data-companion-toggle]").click()
        control=page.locator(f'.lead-board a[data-compare-lead="{lead_id}"]:visible')
        if control.count():
            control.first.click()
        else:
            page.locator(".lead-board [data-lead-all]").click()
            dialog.locator(f'.lead-index-item a[data-compare-lead="{lead_id}"]').click()
        page.locator('#math summary').click()
        if exported:
            expect(page.locator('#result')).to_contain_text('2,461.06')
            expect(page.locator('#breakdown')).to_contain_text('直达运费（本单填写）')
            expect(page.locator('#breakdown')).to_contain_text('8,111.11 元')
            expect(page.locator('#conditions')).to_contain_text('待按同批货物的申报税费核定')
            duty=page.locator('#allow-duty')
            duty.uncheck()
            expect(page.locator('#result')).to_contain_text('2,310.89')
            duty.check()
            page.locator('[data-companion-toggle]').click()
            page.locator('#companion-question').fill('这单走海南省多少？')
            chat(lambda:page.locator('[data-companion-send]').click(),lead_id)
            expect(answer).to_have_text(exported)
            page.locator('[data-companion-toggle]').click()
        if missing:
            expect(page.locator('#result')).to_contain_text('还缺费用')
            expect(page.locator('#conditions')).to_contain_text('还缺直达交付费用')
        page.locator('#edit-cost').click()
        if editor.get_attribute("open") is None:
            editor.locator(":scope > summary").click()
        expect(editor).to_have_attribute("open","")

    def edit(key,value):
        editor.locator(f'[data-route-fee="{key}"]').fill(value)

    def chat(action,lead_id):
        with page.expect_response(lambda r:r.url.endswith("/api/assistant/turn")) as reply:
            action()
        result=reply.value.json()
        proof=result.get("receipt",{})
        assert reply.value.ok and result.get("operation")=="routes" and result["leadId"]==lead_id,result
        assert proof.get("usedTools")==["compare_procurement_routes"] and proof.get("modelCalls")==0,proof
        packet=reply.value.request.post_data_json
        assert set(packet)=={"scene","kind","operation","leadId"},packet
        return proof["runId"]

    opened(first)
    edit("direct","8111.11")
    edit("toHainan","4100.11")
    edit("fromHainan","1100.10")
    edit("hainanExtra","600.01")
    expect(editor.locator(".route-edit-status")).to_contain_text("5,310.89")
    edit("taxSaving","0")
    expect(editor.locator(".route-edit-status")).to_contain_text("2,310.89")
    edit("taxSaving","150.17")
    expect(editor.locator(".route-edit-status")).to_contain_text("依据")
    edit("savingBasis","待按同批货物的申报税费核定")
    expect(editor.locator(".route-edit-status")).to_contain_text("2,461.06")
    with page.expect_download() as pending:
        editor.locator("[data-route-export]").click()
    downloaded=Path(pending.value.path()).read_text(encoding="utf-8-sig")
    assert "2,461.06" in downloaded and "8,261.28" in downloaded and "5,800.22" in downloaded
    assert "海南路线新增" in downloaded and "待按同批货物的申报税费核定" in downloaded
    run=chat(lambda: editor.locator("[data-ask-route]").click(),first)
    expect(answer).to_have_text(downloaded)
    page.locator("[data-companion-toggle]").click()
    page.locator('a[href="routes.html"]').click()
    page.locator("[data-companion-toggle]").click()
    page.locator("#companion-question").fill("刚才这单走海南省多少？")
    chat(lambda:page.locator("[data-companion-send]").click(),first)
    expect(answer).to_have_text(downloaded)
    page.locator("#resume-journey").click()
    opened(second)
    assert editor.locator('[data-route-fee="direct"]').input_value()!="8111.11"
    page.keyboard.press("Escape")
    if dialog.is_visible():
        dialog.locator("[data-lead-close]").click()
    opened(first,exported=downloaded)
    expect(editor.locator('[data-route-fee="direct"]')).to_have_value("8111.11")
    edit("direct","")
    expect(editor.locator(".route-edit-status")).to_contain_text("还缺直达交付费用")
    page.keyboard.press('Escape')
    if dialog.is_visible():
        dialog.locator('[data-lead-close]').click()
    opened(first,missing=True)
    editor.locator("[data-route-reset]").click()
    expect(editor.locator(".route-edit-status")).to_contain_text("5,000 元")
    edit('direct','12345.67')
    dialog.locator('[data-route-company]').click()
    expect(page.locator('#story')).to_be_focused()
    page.locator('#story').press('Enter')
    expect(page.locator('[data-proc-company-field="bidder"]')).to_be_visible()
    page.goto(base.rstrip('/')+'/?assessLead='+second+'#story')
    expect(page.locator('#story')).to_be_focused()
    opened(first)
    expect(editor.locator('[data-route-fee="direct"]')).to_have_value('12345.67')
    edit('direct','14321.76')
    assert page.evaluate('HainanOpportunity.current().lead.id')==second
    assert 'routePreview' not in page.evaluate('HainanOpportunity.current().quote')
    page.goto(base.rstrip('/')+'/?assessLead='+first+'#story')
    expect(page.locator('#story')).to_be_focused()
    assert page.evaluate('HainanOpportunity.current().quote.routePreview.direct')=='14321.76'
    assert not errors,errors
    print(f"PASS {width}px · editor/download/DSH agree, cross-page continuation, no private values exported to DSH, independent projects and reset · {run}",flush=True)
    context.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:8878/")
    args=parser.parse_args()
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome")
        for width in (1440,390):
            exercise(browser,args.url,width)
