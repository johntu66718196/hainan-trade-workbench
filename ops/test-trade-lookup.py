"""Test the public-catalogue entry and assistant using a clean browser session."""
import argparse
import json
import runpy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def exercise(browser, url, live=False, proof_dir=None):
    page = browser.new_page(locale='zh-CN', viewport={'width': 1280, 'height': 800})
    page.set_default_timeout(9000)
    packets = []
    page.on('request', lambda request: packets.append(request.post_data_json)
            if request.method == 'POST' and '/api/trade/explain' in request.url else None)
    if not live:
        item = dict(ref='fixture:1', code='84819010', title='阀门零件测试条目', kind='税则品名',sourceId='tariff',
                    detail='仅作界面测试。', edition='2026', page=7,
                    url='https://gss.mof.gov.cn/', freshness='示例记录')
        def search(route):
            params = parse_qs(urlsplit(route.request.url).query)
            assert params['direction'] == ['import']
            route.fulfill(json={'ok':True, 'items':[item] if params['q']==['阀门'] else [],
                                'catalog':{'rows':5, 'checkedAt':'2026-12-05T00:00:00Z'}})
        page.route('**/api/trade/search?**', search)
        page.route('**/api/trade/explain', lambda route: route.fulfill(status=503, json={'ok':False,'providerStatus':'billing_unavailable','error':'DeepSeek 账户余额不足'}))
    page.goto(url.rstrip('/')+'/?trade=1', wait_until='domcontentloaded')
    box = page.locator('[data-trade-lookup]')
    expect(box).to_have_attribute('open','')
    q = box.get_by_role('searchbox')
    box.get_by_role('combobox').select_option('import')
    q.fill('阀门')
    q.press('Enter')
    item = box.locator('[data-trade-results] details').first
    expect(item).to_be_visible(timeout=20000)
    item.locator('summary').click()
    reference = item.get_by_role('link', name='查看官方原文', exact=False)
    expect(reference).to_be_visible()
    item.get_by_role('button', name='请关税小助手解读').click()
    actor=box.locator('#tariff-companion')
    answer=actor.locator('.companion-turn').last
    chat=actor.locator('#companion-question')
    if live:
        expect(answer.locator('.companion-answer')).to_be_visible(timeout=100000)
        assert answer.locator('.companion-answer').inner_text().strip()
    else:
        expect(answer).to_contain_text('在线解读额度已用完')
        expect(answer).not_to_contain_text('DeepSeek')
        expect(answer).to_contain_text('当前已载入条目')
        expect(answer).to_contain_text('84819010')
        expect(answer.get_by_role('link').first).to_have_attribute('href','https://gss.mof.gov.cn/')
        page.route('**/api/trade/explain',lambda route:route.fulfill(json={
            'ok':True,'engine':'deepseek-harness','guidance':'按原产地和进口日期核对。','receipt':{'id':'fixture-success'}}))
        chat.fill('申报日期如何核对？');chat.press('Enter')
        expect(answer).to_contain_text('按原产地和进口日期核对。')
        assert packets[-1]['question']=='申报日期如何核对?'
        page.route('**/api/trade/explain',lambda r:r.fulfill(status=404,json={'error':'已更新'}))
        chat.fill('这条记录还有效吗？');chat.press('Enter')
        expect(answer).to_contain_text('已更新或撤下')
    assert packets and all(set(p)<=set(('ref','question','previousTopic','direction')) and isinstance(p['ref'],str) and p['direction']=='import' for p in packets)
    actor.locator('[data-companion-toggle]').click()
    evidence={'url':url, 'live':live, 'record':item.inner_text(), 'source':reference.get_attribute('href'), 'requests':packets}
    if proof_dir:
        proof_dir.mkdir(parents=True,exist_ok=True)
        (proof_dir/'商品目录与助手.json').write_text(json.dumps(evidence,ensure_ascii=False,indent=2),encoding='utf-8')
        page.screenshot(path=proof_dir/'商品目录与助手.png')
    if not live:
        q.fill('未收录产品'); q.press('Enter')
        expect(box).to_contain_text('目录里还没找到')
        expect(box.locator('[data-trade-results] details')).to_have_count(0)
        q.fill('123'); q.press('Enter')
        expect(box).to_contain_text('4、6、8、10 位商品编码')
        page.route('**/api/trade/search?**',lambda route:route.fulfill(status=503,json={'ok':False}))
        q.fill('咖啡'); q.press('Enter')
        expect(box).to_contain_text('暂时连不上商品目录')
    page.close()


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--url')
    cli.add_argument('--proof-dir', type=Path)
    args=cli.parse_args()
    local_site=runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site']
    with local_site() as local, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        exercise(browser,args.url or local,live=bool(args.url),proof_dir=args.proof_dir)
        browser.close()
    print('PASS catalogue form, selected-record-only explanation and official evidence.')
