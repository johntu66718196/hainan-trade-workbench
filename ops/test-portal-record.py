"""Verify the improvement link automatically requests the selected real catalogue entry."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def check(browser, base, width, proof):
    height=740 if width<500 else 850
    page = browser.new_page(viewport={'width':width, 'height':height}, locale='zh-CN', reduced_motion='reduce')
    requests=[]
    page.on('request', lambda req: requests.append(req.url) if '/api/trade/search?' in req.url else None)
    page.goto(base)
    entry = page.locator('[data-portal-to=evolution]')
    expect(entry).to_contain_text('资料更新与复核')
    expect(page.locator('#voyage #story')).to_be_visible()
    expect(page.locator('a[href*="evolution=1"]')).to_have_count(1)
    entry.scroll_into_view_if_needed()
    expect(entry).to_be_in_viewport(ratio=1)
    assert entry.bounding_box()['y']>page.locator('#controls [data-action=next]').bounding_box()['y']
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=proof/f'首页复核入口-{width}.png')
    with page.expect_response(lambda r:r.url.endswith('/api/evolution') and r.request.method=='GET') as status:
        entry.focus()
        entry.press('Enter')
    data=status.value.json()
    records=data['recentReviews']; assert records
    cards=page.locator('[data-review-id]')
    expect(cards).to_have_count(len(records))
    bodies=[]
    for i,record in enumerate(records):
        card=cards.nth(i)
        assert card.get_attribute('data-review-id')==record['receipt']['id']
        if card.get_attribute('open') is None:card.locator(':scope > summary').press('Enter')
        expect(card).to_contain_text(record['evidence'])
        expect(card).to_contain_text(record['nextStep'])
        assert card.locator('time').get_attribute('datetime')==record['reviewedAt']
        if record.get('url'):expect(card.locator('a')).to_have_attribute('href',record['url'])
        card.get_by_text('查看正式复核回执').click()
        expect(card).to_contain_text(record['digest'])
        expect(card).to_contain_text(record['receipt']['id'])
        bodies.append(dict(id=record['receipt']['id'],at=record['reviewedAt'],evidence=record['evidence'],edition=record['edition'],url=record['url']))
        if i>0:card.locator(':scope > summary').click()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    if proof:
        section=page.locator('section').filter(has=page.get_by_role('heading',name='最近的正式复核'))
        section.screenshot(path=proof/f'最近正式复核记录-{width}.png')
        (proof/f'正式回执逐条核对-{width}.json').write_text(json.dumps(bodies,ensure_ascii=False,indent=2),'utf8')
    page.get_by_role('link', name='查这一项').click()
    result=page.locator('[data-trade-results] > details').filter(has_text='84819010').filter(has_text='税则表列最惠国')
    expect(result).to_have_count(1,timeout=15000)
    result.locator('summary').first.click()
    for expected in ['8%','30%','4%']:
        expect(result).to_contain_text(expected)
    hrefs=result.locator('a').evaluate_all('(links)=>links.map(a=>a.href)')
    for anchor in ('#page=1188','#page=24'):
        assert any(url.startswith('https://gss.mof.gov.cn/') and url.endswith(anchor) for url in hrefs)
    assert len([x for x in requests if 'q=84819010' in x])==1,requests
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=proof/f'自动查询-{width}.png')
    page.close()

def history_edges(browser,base):
    page=browser.new_page()
    one=dict(title='年度原件',sourceId='tariff',candidateId='coverage',stored=True,digest='abcd',url='https://gss.mof.gov.cn/',edition='2026')
    latest=dict(one,reviewedAt='2026-12-04T05:10:00Z',evidence='已核对 9 项。',receipt={'id':'recent'},current=True)
    older=dict(one,reviewedAt='2026-12-03T05:10:00Z',evidence='当时有 2 项。',receipt={'id':'earlier'},current=False)
    no_meta=dict(stored=True,reviewedAt='2026-11-01T00:00:00Z',title='旧版记录',evidence='当时暂无原件。',receipt={'id':'no-meta'})
    preview=dict(latest,receipt={'id':'visitor'},stored=False)
    page.route('**/api/evolution',lambda r:r.fulfill(json={'ok':True,'sources':[],'recentReviews':[latest,older,no_meta,latest,preview],'lastReview':latest}))
    page.goto(base+'?evolution=1')
    expect(page.locator('.evo-history')).to_have_count(3)
    expect(page.locator('[data-review-id=recent]')).to_contain_text('两次回执记载的核查结果有变化')
    earlier=page.locator('[data-review-id=earlier]')
    earlier.locator(':scope > summary').click()
    expect(earlier).to_contain_text('当时有 2 项')
    expect(earlier).not_to_contain_text('已核对 9 项')
    empty=page.locator('[data-review-id=no-meta]')
    empty.locator(':scope > summary').click()
    expect(empty.locator('a')).to_have_count(0)
    expect(empty).not_to_contain_text('关联资料版本')
    expect(empty).not_to_contain_text('此前资料已更新')
    expect(page.locator('body')).not_to_contain_text('访客试运行，正式记录由定时任务')
    page.close()

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('url')
    cli.add_argument('--proof',type=Path)
    args=cli.parse_args()
    with sync_playwright() as pw:
        with pw.chromium.launch(channel='chrome') as browser:
            for width in (1440,390):
                check(browser,args.url.rstrip('/')+'/',width,args.proof)
            history_edges(browser,args.url.rstrip('/')+'/')
    print('Desktop and phone followed the source correction to a live record, one query each.')
