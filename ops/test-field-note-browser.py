"""Verify that an authored field note actually appears beside the intended customer's input."""
import argparse
import json
from pathlib import Path
import runpy
from types import SimpleNamespace
from playwright.sync_api import expect, sync_playwright

tools=runpy.run_path(str(Path(__file__).with_name('test-owner-browser.py')))


def open_order(browser,base,story,product):
    ctx=browser.new_context(viewport={'width':1360,'height':840},reduced_motion='reduce')
    page=ctx.new_page()
    page.goto(base+'?journey=1')
    page.locator('#story').fill(story)
    page.locator('#story').press('Enter')
    page.locator('[data-flow=mainland]').click()
    page.locator('[data-public=product]').fill(product)
    page.locator('[data-action=next]').click()
    expect(page.locator('[data-value=imported]')).to_be_visible()
    page.locator('[data-action=next]').click()
    expect(page.locator('[data-value=domestic]')).to_be_visible()
    return page


def run(browser,base,code,proof):
    owner=browser.new_context()
    tools['login'](owner,base,code)
    author=owner.new_page();author.goto(base+'?studio=1')
    panel=author.locator('#tariff-companion')
    expect(panel.locator('.studio-toolbar')).to_be_visible()
    question=panel.locator('#companion-question')
    question.fill('以后每个客户填金托时都在旁边解释一下')
    with author.expect_response(lambda r:r.url.endswith('/api/owner/propose'),timeout=15000) as response:
        question.press('Enter')
    assert response.value.ok
    item=response.value.json()['item'];identifier=item['id']
    assert item['kind']=='field_note'
    card=panel.locator('.companion-turn [data-studio-preview="'+identifier+'"]')
    expect(card).to_contain_text('境内采购')
    expect(card).to_contain_text('金属底座')
    visitor=open_order(browser,base,'我进口蓝宝石，在海南采购金托、镶嵌戒指，再把戒指卖到内地。','蓝宝石戒指')
    other=open_order(browser,base,'我进口阀芯，在海南装配调节阀，再卖到内地。','调节阀')
    note=visitor.locator('[data-field-hint-id="'+identifier+'"]')
    expect(note).to_have_count(0)
    card.get_by_role('button',name='发布到填写处').click()
    expect(card).to_contain_text('已发布')
    try:
        visitor.reload()
        expect(note).to_be_visible()
        expect(visitor.locator('[data-value=domestic]')).to_have_attribute('aria-describedby','public-field-hints-domestic')
        assert note.evaluate("el=>!!el.parentElement.previousElementSibling.querySelector('[data-value=domestic]')")
        other.reload()
        expect(other.locator('[data-value=domestic]')).to_be_visible()
        assert any(e['id']==identifier for e in other.request.get(base+'api/classroom/published').json()['fieldNotes'])
        expect(other.locator('[data-field-hint-id]')).to_have_count(0)
        visitor.locator('[data-action=back]').click()
        expect(visitor.locator('[data-value=imported]')).to_be_visible()
        expect(note).to_have_count(0)
        visitor.locator('[data-action=next]').click()
        expect(note).to_be_visible()
        if proof:visitor.screenshot(path=str(proof/'珠宝工单-金额旁填写说明.png'))
    finally:
        if not card.is_visible():card.locator('..').locator('summary').click()
        card.locator('[data-studio-action=withdraw]').click()
        expect(card).to_contain_text('已撤回')
    visitor.reload()
    expect(visitor.locator('[data-value=domestic]')).to_be_visible()
    expect(note).to_have_count(0)
    assert not visitor.request.get(base+'api/classroom/published').json().get('fieldNotes')
    if proof:
        (proof/'字段说明实测.json').write_text(json.dumps(dict(draftHidden=True,publishedAt='珠宝工单 → 境内采购金额旁',
             unrelatedValveOrderHidden=True,wrongStepHidden=True,withdrawn=True),ensure_ascii=False,indent=2),encoding='utf-8')


if __name__=='__main__':
    args=argparse.ArgumentParser();args.add_argument('--proof',type=Path);proof=args.parse_args().proof
    if proof:proof.mkdir(parents=True,exist_ok=True)
    with tools['service'](SimpleNamespace(isolated=True,expect_mode='local')) as (base,code),sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        run(browser,base,code,proof)
        browser.close()
    print('PASS: field-note preview, publish, linked input, audience, withdrawal')

