"""Customer questions pass through the real order, saved draft and chat UI; fixture sources are synthetic."""
import json
import runpy
import argparse
from datetime import datetime, timezone
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition


FIRM='海南甲辰制造有限公司'
OTHER='海南乙辰制造有限公司'
PRODUCT='温控柜'


def exercise(browser,base,record_product,legacy=False,wrong_entity=False):
    page=browser.new_page(locale='zh-CN',reduced_motion='reduce')
    page.set_default_timeout(7000)
    errors, packets=[],[]
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    def draft(route):
        public=route.request.post_data_json
        name=OTHER if wrong_entity else FIRM
        product=public.get('product') or PRODUCT
        headline=name+'有累计享受过加工增值免征进口关税的记录'
        fact=dict(headline=headline,scope='仅供历史比较',kind='past_benefit',sourceIds=['t'])
        if not legacy:fact.update(entity=name,product=record_product,freshness='live')
        route.fulfill(json=dict(ok=True,subject={'company':FIRM,'product':product},mode='partial',
            sources=[dict(id='t',url='https://example.gov.cn/fixture',title='测试资料',detail=headline,excerptType='quote',freshness='live')],
            publicFindings=[fact],evidenceStatus={'companyMessage':headline,'qualityLookupVersion':3,
                'producerRoleVersion':1,'medicalLookupVersion':1},assessments=[],messages=[]))
    page.route('**/api/draft',draft)
    page.route('**/api/assist',lambda route:(packets.append(route.request.post_data_json),route.fulfill(json={'ok':True,'answer':'公式说明来自公开问答。','mode':'partial'})))
    page.route('**/api/status',lambda r:r.fulfill(json={'ok':True}))
    page.goto(base+'?journey=1')
    # The price question is evaluated with the private form values, which never enter the evidence result.
    intake=not legacy and not wrong_entity and record_product==PRODUCT
    story='我们是'+FIRM+'，进口零件，在海南加工成温控柜，销往杭州内地。'+('本批进口料件20万元，' if intake else '')+'境内料件5万元，整批内销价35万元。'
    page.locator('#story').fill(story)
    page.locator('#story').press('Enter')
    expect(page.locator('#company-research')).to_contain_text('累计')
    page.locator('[data-companion-toggle]').click()
    log=page.locator('.companion-answer').last
    def ask(question,*parts):
        page.locator('#companion-question').fill(question)
        page.locator('#companion-question').press('Enter')
        expect(page.locator('#companion-question')).to_have_value('')
        for part in parts:expect(log).to_contain_text(part)
        return log.inner_text()
    ask('我们这票能免吗？','40%' if intake else '先补整批进口料件')
    page.locator('[data-companion-toggle]').click()
    page.locator('[data-flow=mainland]').click()
    page.locator('[data-action=next]').click()
    imported=page.locator('[data-value=imported]')
    if intake:expect(imported).to_have_value('200000')
    else:
        imported.fill('200000')
        imported.press('Tab')
    page.locator('[data-companion-toggle]').click()
    if wrong_entity:
        answer=ask('我们这票能免吗？','当前生产企业的公开原文')
        assert OTHER not in answer
    else:
        answer=ask('这批货到底能不能免？','40%',FIRM,'备案')
        if legacy:
            assert '原文列名与本票' not in answer
        elif record_product==PRODUCT:
            assert '原文列名与本票“温控柜”相同' in answer
        else:
            assert '原文列的是“'+record_product+'”' in answer and '本票填的是“温控柜”' in answer
    assert not packets
    if not legacy and not wrong_entity and record_product==PRODUCT:
        assert FIRM not in ask('我们是'+OTHER+'，我们这票能免吗？','到“卖到哪里”这一步核对企业名称')
        ask('本票关税怎么算？','公式说明')
        assert len(packets)==1
        page.locator('[data-companion-toggle]').click()
        for i in (3,4):page.locator('[data-action=next]').click()
        page.locator('[data-value=sale]').fill('290000')
        page.locator('[data-value=sale]').press('Tab')
        page.locator('[data-companion-toggle]').click()
        ask('申请有戏吗？','16%','26,923.08','客户成交价不变')
        page.locator('[data-companion-toggle]').click()
        while page.locator('body').get_attribute('data-page')!='6':
            page.locator('[data-action=next]').click()
        reveal_condition(page, "process")
        page.locator('[data-condition=process][data-answer=pack]').click()
        page.locator('[data-companion-toggle]').click()
        ask('我们这票能免吗？','微小加工','增加实际生产环节','16%')
        assert not any('290000' in json.dumps(p,ensure_ascii=False) for p in packets)
        page.goto(base+'?journey=new')
        page.locator('#story').fill('想在海南生产风扇，卖到成都。')
        page.locator('[data-companion-toggle]').click()
        assert FIRM not in ask('我们这票能免吗？','写下这笔业务，按回车开始')
    assert not errors,errors
    page.close()


def real_company(browser,base,proof):
    page=browser.new_page(locale='zh-CN', viewport={'width':1340,'height':920},reduced_motion='reduce')
    page.goto(base.rstrip('/')+'/?journey=1')
    story='我们是海南维力医疗科技开发有限公司，计划进口硅胶原料，在海口加工成一次性使用无菌测温型硅胶导尿管，卖到广州。本批进口料件20万元，境内料件5万元，整批内销价35万元。'
    page.locator('#story').fill(story)
    with page.expect_response(lambda r:r.url.endswith('/api/draft'),timeout=160000) as incoming:
        page.locator('#story').press('Enter')
    response=incoming.value
    assert response.ok
    draft=response.json()
    expect(page.locator('#company-research')).to_contain_text(draft['evidenceStatus']['companyMessage'],timeout=15000)
    page.locator('[data-companion-toggle]').click()
    page.locator('#companion-question').fill('我们这票能免吗？')
    page.locator('#companion-question').press('Enter')
    answer=page.locator('.companion-answer').last
    for part in ('40%','一次性使用乳胶导尿管','测温型硅胶导尿管','注册人','备案'):
        expect(answer).to_contain_text(part)
    assert '需确认这票货经海南加工后销往内地' not in answer.inner_text()
    links=page.locator('.companion-turn').last.locator('.companion-links a').evaluate_all('(a)=>a.map(x=>({title:x.textContent,url:x.href}))')
    for kind in ('past_benefit','product_registration'):
        finding=next(f for f in draft['publicFindings'] if f['kind']==kind)
        assert any(s['url'] in {x['url'] for x in links} for s in draft['sources'] if s['id'] in finding['sourceIds'])
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        data=dict(at=datetime.now(timezone.utc).isoformat(),release=page.locator('html').get_attribute('data-release'),
                  url=base,request=response.request.post_data_json,answers=answer.inner_text(),sourceLinks=links,
                  rawFindings=draft['publicFindings'],researchMode=draft['mode'])
        (proof/'维力完整证据与同票测算.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),'utf8')
        page.screenshot(path=proof/'维力完整证据与同票测算.png')
    page.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--live-url')
    parser.add_argument('--proof-dir',type=Path)
    args=parser.parse_args()
    serve=runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site']
    with sync_playwright() as pw,serve() as base:
        browser=pw.chromium.launch(channel='chrome')
        for goods,legacy,other in [(PRODUCT,False,False),('断路器',False,False),(None,True,False),(PRODUCT,False,True)]:
            exercise(browser,base,goods,legacy,other)
        if args.live_url:real_company(browser,args.live_url,args.proof_dir)
        browser.close()
    print('PASS shipment, costs, exact/mismatched goods, older evidence, wrong entity, process and general question.')
