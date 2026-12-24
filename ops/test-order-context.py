"""Check the normal chat entry point against the same order and an isolated trial."""
import argparse
import json
import re
import runpy
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field


STORY = '海南饮料工厂进口印尼椰子，在海南榨成椰汁，销往广东内地。'

def open_order(page,url):
    page.goto(url,wait_until='domcontentloaded')
    launcher=page.locator('[data-portal-to=journey]')
    if launcher.is_visible():
        launcher.click()


def exercise(browser, url, live, proof, viewport):
    page = browser.new_page(locale='zh-CN', viewport=viewport, reduced_motion='reduce')
    page.set_default_timeout(9000)
    packets, errors, checks = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda req: packets.append({'path': req.url.split('/api/')[-1], 'body': req.post_data_json})
            if '/api/' in req.url and req.method == 'POST' else None)
    if not live:
        page.route('**/api/draft',lambda r:r.fulfill(status=503,json={'error':'离线测算验收'}))
        page.route('**/api/assist',lambda r:r.fulfill(json={'ok': True, 'answer':'公开查证。','mode':'partial'}))
        page.route('**/api/coach',lambda r:r.fulfill(json={'ok':True,'engine':'deepseek-harness','guidance':'请核实题设的实际工序。'}))
    open_order(page,url)
    page.locator('#story').fill(STORY)
    page.locator('#story').press('Enter')
    mainland = page.locator('[data-flow=mainland]')
    if mainland.get_attribute('aria-pressed') != 'true':
        mainland.click()
    for key,val in [('imported','400000'),('domestic','100000'),('sale','700000')]:
        page.locator('[data-action="next"]').click()
        field=page.locator(f'[data-value="{key}"]')
        field.fill(val)
        field.press('Tab')
    page.locator('[data-action="next"]').click()
    expect(page.locator('#work')).to_contain_text('40%')
    page.locator('[data-companion-toggle]').click()

    def ask(q,*must):
        idx=len(packets)
        page.locator('#companion-question').fill(q)
        page.locator('#companion-question').press('Enter')
        expect(page.locator('#companion-question')).to_have_value('',timeout=90000)
        response=page.locator('.companion-answer').last
        for snippet in must:
            expect(response).to_contain_text(snippet)
        checks.append(dict(q=q,answer=response.inner_text(),endpoints=[r['path'] for r in packets[idx:]]))
        return response.inner_text()

    ask('我这票的加工增值率到底是多少？刚填的数字你看得到吗？','40%')
    ask('我刚填的国内原料金额是多少？','100,000')
    ask('如果把这批的国内原料换成十八万元，现在还能达标吗？','20.69%','未达到')
    ask('那如果改成十二万元呢？','120,000','34.62%')
    expect(page.locator('#work')).to_contain_text('40%')
    ask('请把本票境内料件从十万元改为九万元。','90,000')
    expect(page.locator('#work')).to_contain_text('42.86%')
    ask('我这票的增值率是多少？','42.86%')
    page.locator('[data-companion-toggle]').click()
    page.locator('[data-action="next"]').click()
    expect(page.locator('body')).to_have_attribute('data-page','6')
    # The six conditions share page 6; answers stay on the page, then the user moves on to cost.
    for key,val in (('legal','yes'),('industry','yes'),('filing','yes'),('process','pack')):
        reveal_condition(page, key)
        page.locator(f'[data-condition="{key}"][data-answer="{val}"]').click()
        expect(page.locator('body')).to_have_attribute('data-page','6')
    page.locator('[data-action="next"]').click()
    expect(page.locator('body')).to_have_attribute('data-page','7')
    page.locator('[data-companion-toggle]').click()
    ask('刚才我选的海南工序是什么？它对这票免税有什么影响？','仅简单处理','不适用')
    ask('我上一页选了什么？','仅简单处理')
    ask('我选的销售去向是什么？','卖到内地')
    expect(page.locator('#coach-network small')).to_have_text('关税小助手 · 练习提示',timeout=90000)
    assert any(r['path']=='coach' and r['body']['topic']=='process' and r['body']['outcome']=='blocked' for r in packets)
    ask('我更正一下，这票实际另有加工，请把工序改为另有生产加工。','本票工序已改为“另有生产加工”')
    ask('如果我只换包装会怎样？','试算','不能享受')
    ask('不要把工序改成仅简单处理。','工序还按原记录')
    ask('刚才我选的工序是什么？','另有生产加工')
    page.locator('[data-companion-toggle]').click()
    page.locator('[data-step="6"]').click()
    expect(page.locator('[data-condition="process"][data-answer="make"]')).to_have_attribute('aria-pressed','true')
    page.reload(wait_until='domcontentloaded')
    expect(page.locator('[data-condition="process"][data-answer="make"]')).to_have_attribute('aria-pressed','true')
    page.locator('[data-step="3"]').click()
    expect(page.locator('[data-value="domestic"]')).to_have_value('90000')
    public=json.dumps(packets,ensure_ascii=False)
    assert not re.search(r'十八万|九万|180000|90000|400000|700000|刚填的数字', public),public
    assert not any(r['path']=='assist' for r in packets)
    assert not errors,errors
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        (proof/'订单助手-真实页面记录.json').write_text(json.dumps({'url':url,'live':live,'viewport':viewport,'checks':checks,'packets':packets},ensure_ascii=False,indent=2),encoding='utf-8')
    page.close()
    print('PASS current-order responses, two independent calculation paths, latest manual choice, outbound privacy.')


def exchange(browser, url, live, proof, viewport):
    results=[]
    examples=[
        ('阀门','我是浙江温州阀门厂，考虑在海南新设厂，进口国外阀体毛坯和配件加工装配为成品阀门后销往内地。本批进口料件20万元，境内料件5万元，整批内销价35万元。',['200000','50000','350000'],'40%'),
        ('牛肉','海南既有肉类加工厂进口牛肉，在海南腌制成牛肉内销内地。整批进口料件10万元，境内料件1.6万元，整批内销价14.5万元。',['100000','16000','145000'],'25%')]
    for product,story,amounts,ratio in examples:
        page=browser.new_page(locale='zh-CN',reduced_motion='reduce',viewport=viewport)
        page.set_default_timeout(8000)
        if not live:
            page.route('**/api/draft',lambda r:r.fulfill(status=503,json={'error':'本地断网验收'}))
            page.route('**/api/coach',lambda r:r.fulfill(json={'ok':True,'engine':'deepseek-harness','guidance':'请核实题设的实际工序。'}))
        open_order(page,url)
        page.locator('#story').fill(story)
        page.locator('#story').press('Enter')
        mainland = page.locator('[data-flow=mainland]')
        if mainland.get_attribute('aria-pressed') != 'true':
            mainland.click()
        forward=page.locator('[data-action="next"]')
        for name,n in zip(['imported','domestic','sale'],amounts):
            forward.click()
            expect(page.locator(f'[data-value="{name}"]')).to_have_value(n)
        forward.click()
        expect(page.locator('#work')).to_contain_text(ratio)
        if product=='阀门':
            forward.click()
            expect(page.locator('body')).to_have_attribute('data-page','6')
            for key,val in (('legal','no'),('industry','yes'),('filing','no'),('process','make'),('exceptions','clear'),('regime','bonded')):
                reveal_condition(page, key)
                page.locator(f'[data-condition="{key}"][data-answer="{val}"]').click()
                expect(page.locator('body')).to_have_attribute('data-page','6')
            forward.click()
            expect(page.locator('body')).to_have_attribute('data-page','7')
            page.locator('details.quote-compare > summary').click()
            reveal_quote_field(page, "compareMode")
            page.locator('[data-compare-mode]').select_option('mainland')
            for key,val in [('rate','8'),('extra','3000')]:
                reveal_quote_field(page, key)
                field=page.locator(f'[data-value="{key}"]')
                field.fill(val)
                field.press('Tab')
            reveal_quote_field(page, "baseline")
            page.locator('[data-value="baseline"]').fill('300000')
            forward.click()
            report=page.locator('#results').inner_text()
            for metric in ['3,000','13,000','4.33%']:
                assert metric in report,(metric,report)
            results.append({'product':product,'report':report})
            questions=[('如果完成设立和备案以后，这票能省多少钱？',['13,000','4.33%'])]
        else:
            questions=[('我们有六千元蒜蓉，如果只腌制用后丢弃，按这票的实际金额重新算，到底能否达到门槛？',['25%','31.82%','假设经核实']),
                       ('如果这六千元蒜蓉全部保留在成品里，这票能否达标？',['25%','继续计入','未达到'])]
        page.locator('[data-companion-toggle]').click()
        for q,must in questions:
            page.locator('#companion-question').fill(q)
            page.locator('#companion-question').press('Enter')
            response=page.locator('.companion-answer').last
            for snippet in must:expect(response).to_contain_text(snippet,timeout=90000)
            results.append({'product':product,'q':q,'a':response.inner_text()})
        page.close()
    if proof:
        (proof/'另一代理样本-复核记录.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
    print('PASS exchanged valve plant and Hainan beef orders with retained/discarded ingredient branches.')


def multi_item(browser, url, live, proof, viewport):
    page=browser.new_page(locale='zh-CN',viewport=viewport,reduced_motion='reduce')
    requests=[]
    page.on('request',lambda r:requests.append((r.url,r.post_data or '')) if '/api/' in r.url and r.method=='POST' else None)
    if not live:
        page.route('**/api/draft',lambda r:r.fulfill(status=503,json={'error':'离线核算验收'}))
    open_order(page,url)
    page.locator('#story').fill('本厂将在海南进口光源和驱动板加工成灯具，送往内地。')
    page.locator('#story').press('Enter')
    mainland = page.locator('[data-flow=mainland]')
    if mainland.get_attribute('aria-pressed') != 'true':
        mainland.click()
    for key,value in [('imported','80000'),('domestic','20000'),('sale','130000')]:
        page.locator('[data-action="next"]').click()
        node=page.locator(f'[data-value="{key}"]')
        node.fill(value)
        node.press('Tab')
    page.locator('[data-action="next"]').click()
    page.locator('[data-companion-toggle]').click()
    checks=[]
    for question,must in [
        ('本票境内采购从20000元变为20001元的话还能达标吗？',['20,001','略低于 30%','原先填的金额']),
        ('本票增值率是多少？',['30%','达到']),
        ('光源5万元，税率3%，驱动板3万元，税率8%，新增费用500元，现行整批含税成本125000元。能免多少关税，净省多少？',['1,500','2,400','3,900','3,400','2.72%','试算']),
        ('光源5万元、驱动板3万元，税率分别为3%和8%，能省多少关税？',['3,900','请补']),
        ('光源5万元、税率3%，驱动板3万元、税率未知。这票能免多少？',['请补驱动板的基础进口关税税率']),
        ('光源5万元、税率3%，驱动板多少钱还不知道、税率8%。这两种料件能免多少关税？',['整批人民币完税价格']),
        ('光源5万元按3%，驱动板4万元按8%，能免多少关税？',['90,000','80,000','先核对']),
        ('如果进口关税全免，这票到底能省多少钱？',['原本应缴','新增或减少的费用'])
    ]:
        page.locator('#companion-question').fill(question)
        page.locator('#companion-question').press('Enter')
        msg=page.locator('.companion-answer').last
        for expected in must:expect(msg).to_contain_text(expected)
        checks.append({'question':question,'answer':msg.inner_text()})
    expect(page.locator('#work')).to_contain_text('30%')
    page.locator('[data-companion-toggle]').click()
    page.locator('[data-step="3"]').click()
    expect(page.locator('[data-value="domestic"]')).to_have_value('20000')
    assert any(urlsplit(url).path.endswith('/api/assistant/turn') for url,_ in requests),requests
    assert not any(urlsplit(url).path.endswith('/api/assist') or re.search(r'125000|20001|20000|驱动板3万',body) for url,body in requests),requests
    if proof:
        (proof/'逐项税率与临界假设.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2),encoding='utf-8')
    page.close()
    print('PASS separate line rates, missing facts, mismatched totals, conditional saving, threshold and outbound privacy.')


def spoken_prices(browser, url, viewport):
    page=browser.new_page(locale='zh-CN', viewport=viewport)
    posted=[]
    page.on("request",lambda r:posted.append(r.post_data or "") if r.method=="POST" else None)
    page.route("**/api/**",lambda r:r.fulfill(status=503,json={"ok":False}))
    def begin(story):
        page.goto(url.rstrip('/')+'/?journey=new')
        page.locator('#story').fill(story)
        page.locator('#story').press('Enter')
    def state():
        return page.evaluate("""() => {const s=JSON.parse(localStorage.getItem('hainan-trade-voyage-v20')); return [s.imported,s.domestic,s.sale,s.flow]}""")
    def ask(text,expected):
        field=page.locator('#companion-question')
        if not field.is_visible():
            page.locator('[data-companion-toggle]').first.click()
        field.fill(text)
        field.press('Enter')
        expect(page.locator('.companion-answer').last).to_contain_text(expected)
    begin('我进口阀门部件，在海南组装，原打算卖到上海，现在取消了。')
    assert state()[3] not in ['mainland','island']
    begin('我进口阀门部件，在海南组装工业阀门后卖到广东。本批进口料件 35.6 万，境内采购 5 万，内销价 50 万。')
    assert state()[:3]==['356000','50000','500000']
    page.locator('#controls [data-action="next"]').click()
    ask('把进口料件改成40万5千','405,000')
    for ambiguous in ('40万5','1,23万'):
        ask('把进口料件改成'+ambiguous,'完整数字')
        assert state()[0]=='405000'
    ask('内销价70万，国内采购10万','100,000')
    assert state()[:3]==['405000','100000','700000']
    ask('境内采购30万','300,000')
    ask('内销价130元，含税','请先确认')
    ask('采购10万元','来源')
    assert state()[:3]==['405000','300000','700000']
    assert all(not any(t in body for t in ('40万','405000','1,23万','内销价130元')) for body in posted)
    page.close()
    print('PASS mixed units, rejected edits, domestic purchases, VAT basis and canceled destination.')


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--url')
    cli.add_argument('--proof-dir',type=Path)
    cli.add_argument('--mobile',action='store_true')
    args=cli.parse_args()
    local_site=runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site']
    with sync_playwright() as pw, local_site(order_turns=True) as local:
        browser=pw.chromium.launch(channel='chrome')
        viewport={'width':390,'height':844} if args.mobile else {'width':1366,'height':840}
        spoken_prices(browser,local,viewport)
        exercise(browser,args.url or local,args.url is not None,args.proof_dir,viewport)
        exchange(browser,args.url or local,args.url is not None,args.proof_dir,viewport)
        multi_item(browser,args.url or local,args.url is not None,args.proof_dir,viewport)
        browser.close()
