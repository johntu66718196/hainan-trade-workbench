"""Exercise a tariff detour and return to the same order, with the live catalogue or a local response."""
import argparse
import json
import runpy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright


def reveal(control):
    control.wait_for(state='attached')
    for summary in control.locator('xpath=ancestor::details[not(@open)]/summary').all():
        summary.click()
    expect(control).to_be_visible()


def exercise(browser, url, live=False, proof=None, width=1200):
    context=browser.new_context(locale='zh-CN',viewport={'width':width,'height':850})
    page=context.new_page()
    seen=[]
    page.on('request',lambda r:seen.append(parse_qs(urlsplit(r.url).query)) if '/api/trade/search?' in r.url else None)
    if not live:
        context.route('**/api/draft',lambda r:r.fulfill(status=503,json={'error':'本机测试'}))
        item=dict(ref='test:84136021',title='电动式齿轮回转泵',code='84136021',url='https://gss.mof.gov.cn/',sourceId='tariff')
        context.route('**/api/trade/search?**',lambda r:r.fulfill(json={'ok':True,'items':[item],'catalog':{'rows':1}}))
    page.goto(url.rstrip('/')+'/?journey=1',wait_until='domcontentloaded')
    page.locator('#story').fill('我想进口阀门零件，在海南组装球阀，卖到内地。')
    page.locator('#story').press('Enter')
    sale=page.locator('[data-flow="mainland"]')
    reveal(sale)
    sale.click()
    product=page.locator('[data-public="product"]')
    reveal(product)
    product.fill('球阀')
    product.press('Tab')
    start=page.locator('[data-trade-launch]')
    outer=page.locator('[data-trade-lookup]')
    query=outer.get_by_role('searchbox')
    with page.expect_request(lambda r:'/api/trade/search?' in r.url):start.click()
    expect(query).to_have_value('球阀')
    assert seen[-1]=={'q':['球阀'],'direction':['all']}
    query.fill('84136021')
    with page.expect_response(lambda r:'/api/trade/search?' in r.url):query.press('Enter')
    row=outer.locator('[data-trade-results]>details').filter(has_text='齿轮').first
    row.locator('summary').first.click()
    expect(row.get_by_role('link').first).to_be_visible()
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=proof/f'随单核对官方税则-{width}.png')
    row.get_by_role('button',name='带此依据回本步').click()
    expect(outer).not_to_be_visible()
    expect(product).to_have_value('球阀')
    expect(start).to_be_focused()
    expect(page.locator('.trade-kept')).to_contain_text('84136021')
    checkpoint=page.locator('body').get_attribute('data-page')
    page.reload()
    expect(page.locator('.trade-kept')).to_contain_text('84136021')
    expect(product).to_have_value('球阀')
    assert checkpoint==page.locator('body').get_attribute('data-page')
    page.locator('[data-action=next]').click()
    material=page.locator('[data-public=material]')
    reveal(material)
    material.fill('减压阀')
    material.press('Tab')
    with page.expect_request(lambda r:'/api/trade/search?' in r.url):start.click()
    expect(query).to_have_value('减压阀')
    assert seen[-1]=={'q':['减压阀'],'direction':['import']}
    expect(outer.get_by_role('button',name='成品 · 球阀')).to_be_visible()
    with page.expect_request(lambda r:'/api/trade/search?' in r.url):outer.get_by_role('button',name='成品 · 球阀').click()
    expect(query).to_have_value('球阀')
    page.go_back()
    expect(outer).not_to_be_visible()
    expect(material).to_have_value('减压阀')
    page.go_forward()
    expect(outer).to_be_visible()
    page.keyboard.press('Escape')
    expect(outer).not_to_be_visible()
    expect(start).to_be_focused()
    reveal(material)
    material.fill('客户张三，订单金额40万元')
    material.press('Tab')
    start.click()
    expect(outer).to_be_visible()
    expect(outer.get_by_role('button',name='进口料件 · 客户张三，订单金额40万元')).to_have_count(0)
    outer.locator('[data-trade-close]').click()
    expect(outer).not_to_be_visible()
    material.fill('减压阀')
    material.press('Tab')
    desk=context.new_page()
    desk.goto(url.rstrip('/')+'/desk.html#calc')
    form_view=desk.locator('[data-dview=form]').first
    if form_view.is_visible():form_view.click()
    desk.locator('[data-act="addMat"]').click()
    name=desk.locator('[data-bind^="materials."][data-bind$=".name"]').last
    hs=desk.locator('[data-bind^="materials."][data-bind$=".hs"]').last
    name.fill('减压阀');name.press('Tab')
    hs.fill('84811000');hs.press('Tab');desk.close()
    page.reload(wait_until='domcontentloaded')
    with page.expect_request(lambda r:'/api/trade/search?' in r.url):start.click()
    expect(query).to_have_value('84811000')
    assert seen[-1]=={'q':['84811000'],'direction':['import']}
    outer.locator('[data-trade-close]').click()
    expect(outer).not_to_be_visible()
    page.goto(url.rstrip('/')+'/?lookup=1&hs=84136021',wait_until='domcontentloaded')
    expect(query).to_have_value('84136021')
    expect(outer.locator('[data-trade-results]>details').first).to_be_visible()
    assert outer.evaluate('(d)=>d.scrollWidth<=d.clientWidth+1')
    outer.locator('[data-trade-close]').click()
    expect(outer).not_to_be_visible()
    assert 'lookup=1' not in page.url and '?hs' not in page.url
    assert all(set(r)=={'q','direction'} for r in seen)
    assert all('客户' not in str(r) and '订单' not in str(r) and '40万' not in str(r) for r in seen)
    if proof:(proof/f'税则往返-{width}.json').write_text(json.dumps(seen,ensure_ascii=False,indent=2),'utf8')
    context.close()
    print(f'{width}px: current product, imported material, direct HS, reference saved and restored, exact-page return, focus, history, privacy verified')


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--url')
    cli.add_argument('--proof-dir',type=Path)
    args=cli.parse_args()
    local_site=runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site']
    with local_site() as local,sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        for size in (1440,390):
            exercise(browser,args.url or local,bool(args.url),args.proof_dir,width=size)
        browser.close()
