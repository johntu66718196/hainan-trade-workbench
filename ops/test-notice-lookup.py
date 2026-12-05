"""Check verified notice, retained evidence, missing evidence and another notice's identity in the UI."""
import argparse
import json
import re
import runpy
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def check(browser, base):
    page=browser.new_page(locale='zh-CN',viewport={'width':390,'height':840})
    ref='1'*32
    url='https://gss.mof.gov.cn/gzdt/zhengcefabu/202604/t20260428_3988616.htm'
    item=dict(ref=ref,sourceId='tariff-notices',title='公开公告样例',kind='关税政策公告',url=url)
    evidence=dict(ref=ref,url=url,status='verified',versionId='verified-1',
                  publishedOn='2026-04-28',effectiveOn='2026-05-01',effectiveQuote='自2026年5月1日13时01分起',
                  documentNo='测试公告第1号',excerpt='仅适用于原文列明的货物。',
                  lastAttempt='2026-12-04T20:30:00Z',fetchedAt='2026-12-03T20:30:00Z')
    page.route('**/api/trade/search?**',lambda route:route.fulfill(json={'ok':True,'items':[item],'catalog':{'sources':[]}}))
    page.goto(base+'?trade=1')
    box=page.locator('[data-trade-lookup]'); query=box.get_by_role('searchbox')
    def render(**updates):
        item['noticeEvidence']={**evidence,**updates}
        query.fill('公告')
        with page.expect_response(lambda response:'/api/trade/search?' in response.url):
            query.press('Enter')
        row=box.locator('[data-trade-results] > details').first
        row.locator(':scope > summary').click()
        expect(row.get_by_role('link',name='查看官方原文')).to_have_attribute('href',url)
        return row
    row=render()
    for text in ['正文已核对','测试公告第1号','2026-04-28','2026-05-01','2026年5月1日13时01分','北京时间','本票适用情况']:
        expect(row).to_contain_text(text)
    expect(row.locator('p').filter(has_text='正文所载起始日')).to_contain_text('13时01分')
    expect(row.locator('blockquote')).to_have_text(evidence['excerpt'])
    row=render(effectiveQuote=None)
    expect(row).not_to_contain_text('2026-05-01')
    expect(row).to_contain_text('尚未从正文提取明确起始日')
    row=render(status='failed')
    expect(row).to_contain_text('最近核对失败，以下为此前留存的正文')
    expect(row).to_contain_text('留存正文取证时间')
    row=render(status='failed',excerpt='',versionId=None)
    expect(row).to_contain_text('尚无可用正文')
    expect(row.locator('blockquote')).to_have_count(0)
    for mismatch in [{'ref':'2'*32},{'url':'https://gss.mof.gov.cn/other.html'}]:
        row=render(**mismatch)
        expect(row).to_contain_text('仅查到公告索引')
        expect(row).not_to_contain_text(evidence['documentNo'])
    item['sourceId']='licence-notices'
    row=render()
    expect(row).not_to_contain_text(evidence['excerpt'])
    expect(row.get_by_role('button',name='请关税小助手解读')).to_be_visible()
    page.close()


def live_check(browser, base, proof):
    base=base.rstrip('/')+'/'
    page=browser.new_page(locale='zh-CN',viewport={'width':1040,'height':850})
    snapshot=page.request.get(base+'api/evolution').json()
    status=snapshot['noticeEvidence']
    current=[r for r in status['recent'] if r['status']=='verified' and r['excerpt']]
    assert current,'当前没有可供复验的公告正文'
    chosen=max(current,key=lambda r:(bool(r['effectiveOn'] and r['documentNo']),r['publishedOn']))
    phrase=max(re.findall(r'[\u3400-\u9fff]{4,}',chosen['title']),key=len)[-24:]
    page.goto(base+'?lookup=1')
    box=page.locator('[data-trade-lookup]')
    q=box.get_by_role('searchbox');q.fill(phrase)
    with page.expect_response(lambda res:'/api/trade/search?' in res.url) as pending:
        q.press('Enter')
    lookup=pending.value.json()
    item=next(row for row in lookup['items'] if row['ref']==chosen['ref'])
    assert item['noticeEvidence']['versionId']==chosen['versionId']
    row=box.locator('[data-trade-results] > details').filter(has=page.get_by_text(chosen['title'],exact=True)).first
    row.locator(':scope>summary').click()
    expect(row.locator('blockquote')).to_have_text(chosen['excerpt'])
    if chosen['effectiveQuote']:expect(row).to_contain_text(chosen['effectiveQuote'])
    expect(row.get_by_role('link',name='查看官方原文')).to_have_attribute('href',chosen['url'])
    with page.expect_response(lambda res:res.url.endswith('/api/trade/explain'),timeout=95000) as pending:
        row.get_by_role('button',name='请关税小助手解读').click()
    answer=pending.value
    assert answer.ok,(answer.status,answer.text())
    assert answer.request.post_data_json['ref']==chosen['ref'] and answer.request.post_data_json['question']
    answer=answer.json()
    assert answer['source']['url']==chosen['url'] and answer['receipt']['tools']==['get_trade_record']
    expect(box.locator('.companion-turn').last).to_contain_text('关税小助手')
    expect(box.locator('.companion-turn').last.get_by_role('link').first).to_have_attribute('href',chosen['url'])
    assert '公告标题提供后续查证线索' not in answer['guidance']
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        (proof/'公告核对与助手.json').write_text(json.dumps({'base':base,'coverage':status,'item':item,
            'answer':answer,'visible':row.inner_text()},ensure_ascii=False,indent=2),encoding='utf8')
        page.screenshot(path=proof/'公告核对与助手.png')
    print(chosen['title'],chosen['publishedOn'],chosen['effectiveOn'],answer['receipt']['id'])
    page.close()


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--url');cli.add_argument('--proof-dir',type=Path)
    args=cli.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        if args.url:
            live_check(browser,args.url,args.proof_dir)
        else:
            local_site=runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site']
            with local_site() as base:check(browser,base)
        browser.close()
    print('PASS verified dates and excerpts, retained and missing evidence, reference binding, old lists.')
