"""Start a real company assessment from a route and return to the original local work."""
import argparse
from urllib.parse import urlsplit,parse_qs

from playwright.sync_api import expect,sync_playwright


def exercise(browser,base,width):
    context=browser.new_context(viewport={"width":width,"height":900},locale="zh-CN",reduced_motion="reduce")
    page=context.new_page()
    page.set_default_timeout(12000)
    errors=[]
    page.on("pageerror",lambda exc:errors.append(str(exc)))
    first="sz-hw20326069"
    own="我在海南组装自有工业阀门，交付给广东客户。"
    def records():
        return page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16')).orders")
    def progress():
        return page.evaluate("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'))")
    def route_company(edit_scenario=False, resume_step=None):
        page.locator(f'.lead-board a[data-compare-lead="{first}"]:visible').first.click()
        if edit_scenario:
            page.locator('#math summary').click()
            page.locator('#edit-cost').click()
            dialog=page.locator('#lead-dialog[open]')
            editor=dialog.locator('.lead-route-editor')
            if editor.get_attribute('open') is None:
                editor.locator('summary').click()
            editor.locator('[data-route-fee="toHainan"]').fill('4321.12')
            dialog.locator('[data-route-company]').click()
        else:
            page.locator('#next').click()
        page.wait_for_url(lambda url:"order=" in url and "fromOrder=" in url)
        expect(page.locator('#story')).to_be_focused()
        page.locator('#story').press('Enter')
        if resume_step is not None:
            expect(page.locator('body')).to_have_attribute('data-page',str(resume_step))

    page.goto(base)
    page.locator("#story").fill(own)
    page.locator(f'.lead-board [data-lead-quote="{first}"]').click()
    page.locator('[data-quick-quote="revenue"]').fill("88000.50")
    page.locator("#lead-dialog").press("Escape")
    route_company(edit_scenario=True)
    bidder=page.locator('[data-proc-company-field="bidder"]')
    expect(bidder).to_be_focused()
    expect(page.locator('[data-proc-company-field="revenue"]')).to_have_value("88000.50")
    expect(page.locator("#work")).to_contain_text("深圳市水务")
    p=progress()
    project_id=p["orderId"]
    assert p["sale"]=="88000.50" and p["saleBasis"]=="target"
    assert all(not p[k] for k in ("company","imported","domestic","rate","extra","baseline","flow","process"))
    p_record=next(o for o in records() if o["id"]==project_id)
    assert not p_record["sale"] and not p_record["materials"],p_record
    assert len(records())==2 and len([o for o in records() if o.get("openingDraft")])==1
    draft_id=parse_qs(urlsplit(page.url).query)["fromOrder"][0]
    bidder.fill("本机验收供货公司")
    page.locator('[data-proc-company-field="destination"]').fill("深圳自定交付仓")
    page.locator('[data-proc-company-field="revenue"]').fill("89123.45")
    page.locator('button[data-action="next"]:visible').click()
    expect(page.locator("[data-flow=mainland]")).to_be_visible()
    page.locator("[data-flow=mainland]").click()
    page.locator('[data-triage-process="unknown"]').click()
    page.locator('button[data-action="next"]:visible').click()
    expect(page.locator("body")).to_have_attribute("data-page","2")
    page.locator('[data-value="imported"]').fill("7123.45")
    page.locator('[data-value="imported"]').press("Tab")
    page.locator("[data-return-assessment]").click()
    expect(page.locator("#story")).to_have_value(own)
    assert progress()["openingDraftId"]==draft_id
    page.locator("a.ship-orders").click()
    row=page.locator(f'button[data-order="{draft_id}"]')
    expect(row).to_contain_text("继续填草稿")
    if page.locator("#orderSearch").count():
        page.locator("#orderSearch").fill("自有工业阀门")
    row.click()
    expect(page.locator("#story")).to_have_value(own)
    page.reload()
    expect(page.locator("#story")).to_have_value(own)
    route_company(resume_step=2)
    expect(page.locator("body")).to_have_attribute("data-page","2")
    expect(page.locator('[data-value="imported"]')).to_have_value("7123.45")
    assert progress()["orderId"]==project_id and len(records())==2
    page.locator('[data-action="procurement-company"]').click()
    expect(bidder).to_have_value("本机验收供货公司")
    expect(page.locator('[data-proc-company-field="destination"]')).to_have_value("深圳自定交付仓")
    expect(page.locator('[data-proc-company-field="revenue"]')).to_have_value("89123.45")
    page.locator('button[data-action="next"]:visible').click()
    expect(page.locator("body")).to_have_attribute("data-page","2")
    page.locator("[data-return-assessment]").click()
    page.locator("#story").press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    page.wait_for_function("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20')).orderId !== ''")
    assert progress()["orderId"]==draft_id and len(records())==2
    assert not next(o for o in records() if o["id"]==draft_id).get("openingDraft")
    assert progress()["story"]==own and not progress()["procurement"] and progress()["sale"]==""
    page.locator('button[data-step="0"]').click()
    route_company()
    assert progress()["orderId"]==project_id
    page.locator("[data-return-assessment]").click()
    expect(page.locator("#story")).to_have_value(own)
    assert progress()["orderId"]==draft_id and len(records())==2
    assert not errors,errors
    print(f"PASS {width}px · unpublished opening survives reload, formal company follows actual terms, project reuses its saved tax step, original draft promotes without duplication, both real orders remain separate",flush=True)
    context.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:8878/")
    args=parser.parse_args()
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome")
        for width in (1440,390):
            exercise(browser,args.url,width)
