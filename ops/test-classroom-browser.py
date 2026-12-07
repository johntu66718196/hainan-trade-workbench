"""Exercise the classroom through the public work order and professional desk."""
import argparse
import json
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def dismiss_invitation(page):
    invitation = page.locator("#tariff-companion .companion-invitation:visible")
    page.add_locator_handler(invitation, lambda: invitation.locator("[data-pause]").click())


def enter_home(page, base, *, require_opening=False):
    page.goto(base.rstrip('/')+'/',wait_until='domcontentloaded')
    skip=page.get_by_role('button',name='跳过开场')
    if require_opening:
        expect(skip).to_be_visible()
    shown=skip.is_visible()
    if shown:
        skip.click()
        expect(skip).not_to_be_visible()
    return shown


def check(browser, base, width, live, proof):
    page = browser.new_page(locale='zh-CN', reduced_motion='reduce',
                            viewport={'width': width, 'height': 900})
    page.set_default_timeout(9000)
    errors, packets, receipts = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: packets.append(r.post_data_json) if '/api/classroom/guide' in r.url else None)
    page.on('response', lambda r: receipts.append(r.json()) if '/api/classroom/guide' in r.url and r.ok else None)
    if not live:
        page.route('**/api/classroom/guide', lambda r:r.fulfill(json={
            'ok':True,'engine':'deepseek-harness','guidance':'请对照本课原文。',
            'receipt':{'id':'browser-fixture','version':'test','tools':['get_lesson']}}))
        page.route('**/api/draft', lambda r:r.fulfill(status=503,json={'ok':False}))
    enter_home(page,base,require_opening=live)
    course = page.request.get(base.rstrip('/')+'/classroom-curriculum.json').json()
    lessons = course['lessons']
    page.locator('#story').fill('拟进口意大利阀门部件在海南组装，卖到内地。')
    page.locator('#story').press('Enter')
    destination=page.locator('[data-flow=mainland]')
    expect(destination).to_have_attribute('aria-pressed','true')
    page.locator('[data-action=next]').click()
    field = page.locator('[data-value=imported]')
    field.fill('298765')
    field.press('Tab')
    launcher = page.locator('[data-classroom-launch]:visible').first
    launcher.click()
    dismiss_invitation(page)
    dialog = page.locator('#tariff-classroom')
    actor=dialog.locator('#tariff-companion')
    chat=actor.locator('#companion-question')
    reply=actor.locator('.companion-turn').last
    toggle=actor.locator('[data-companion-toggle]')
    def ask(q):
        chat.fill(q);chat.press('Enter')
        expect(reply.locator('.companion-question')).to_have_text(q)
    def hide_chat():
        if toggle.get_attribute('aria-expanded')=='true': toggle.click()

    expect(dialog).to_be_visible()
    expect(dialog.locator('[data-current-lesson]')).to_have_attribute('data-current-lesson','valuation')
    expect(dialog.locator('[data-course-meter]')).to_have_text('20 万元')
    dialog.locator('[data-course-setting="1"]').click()
    expect(dialog.locator('[data-course-meter]')).to_have_text('20.8 万元')
    if not live:
        dialog.locator('[data-course-action=assistant]').click()
        ask('换一个条件会怎样？')
        expect(reply).to_contain_text('关税小助手 · 本课讲义')
        assert packets[-1]['setting']=='1' and packets[-1]['phase']=='explore'
        hide_chat()
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=proof/f'珠宝教学动效-{width}.png')
    bounds=dialog.bounding_box()
    assert bounds['x']==0 and abs(bounds['width']-width)<2
    page.remove_locator_handler(page.locator('#tariff-companion .companion-invitation:visible'))
    page.go_back(wait_until='commit')
    expect(dialog).not_to_be_visible()
    expect(field).to_have_value('298765')
    expect(launcher).to_be_focused()
    dismiss_invitation(page)
    launcher.click()
    expect(dialog.locator('[data-course-meter]')).to_have_text('20.8 万元')
    dialog.locator('[data-course-action=map]').click()
    expect(dialog.locator('[data-course-topic]')).to_be_visible()
    assert len(dialog.locator('.course-level').all())==len(course['levels'])
    dialog.locator('[data-course-topic] [data-course-open]').click()
    expect(dialog.locator('[data-current-lesson]')).to_have_attribute('data-current-lesson','valuation')
    dialog.locator('[data-course-action=map]').click()
    locked = next(l for l in lessons if l['level']!=lessons[0]['level'])
    dialog.locator(f'.course-tiles [data-course-open="{locked["id"]}"]').click()
    dialog.locator('[data-course-action=exercise]').click()
    expect(dialog.locator('.course-preview')).to_be_visible()
    dialog.locator(f'[name=course-choice][value="{locked["correctOptionId"]}"]').check()
    dialog.locator('[data-course-action=check]').click()
    dialog.locator('[data-course-action=next]').click()
    expect(dialog.locator('progress')).to_have_attribute('value','0')
    dialog.locator(f'.course-tiles [data-course-open="{lessons[0]["id"]}"]').click()
    dialog.locator('[data-course-action=exercise]').click()
    previous_packets=len(packets)
    dialog.locator('[data-course-action=hint]').click()
    expect(reply).to_contain_text(lessons[0]['hint'])
    assert len(packets)==previous_packets
    if not live: expect(reply).to_contain_text('关税小助手 · 本课讲义')
    hide_chat()
    dialog.locator('.course-source summary').click()
    expect(dialog.locator('.course-source a').first).to_be_visible()
    wrong = next(o['id'] for o in lessons[0]['options'] if o['id']!=lessons[0]['correctOptionId'])
    dialog.locator(f'[name=course-choice][value="{wrong}"]').check()
    dialog.locator('[data-course-action=check]').click()
    expect(dialog.locator('[data-course-feedback]')).to_contain_text(next(o['feedback'] for o in lessons[0]['options'] if o['id']==wrong))
    dialog.locator('[data-course-action=retry]').click()
    dialog.locator('[data-course-action=assistant]').click()
    if not live:
        before=len(packets)
        ask('公司进口一件商品，完税价格100元，怎么选择税率？')
        expect(reply).to_contain_text('按原产地和申报日期查适用税率')
        assert len(packets)==before
    before=len(packets)
    ask('我们公司这批报价298765元，帮我看看')
    expect(reply).to_contain_text('实际报价和联系方式留在你自己的测算里')
    assert len(packets)==before
    chat.press('Escape')
    expect(dialog).to_be_visible()
    dialog.locator('[data-course-action=close]').click()
    expect(dialog).not_to_be_visible()
    expect(page.locator('body')).to_have_attribute('data-page','2')
    expect(field).to_have_value('298765')
    expect(launcher).to_be_focused()
    launcher.click()
    for index, lesson in enumerate(lessons):
        expect(dialog.locator('[data-current-lesson]')).to_have_attribute('data-current-lesson',lesson['id'])
        experiment=dialog.locator('[data-course-action=exercise]')
        if experiment.count():
            if lesson['id']=='hainan-value':
                knob=dialog.locator('#course-sale')
                knob.focus()
                for _ in range(10): knob.press('ArrowRight')
                expect(dialog.locator('[data-course-meter]')).to_have_text('30%')
                if not live:
                    dialog.locator('[data-course-action=assistant]').click()
                    ask('为什么正好到门槛？')
                    expect(reply).to_contain_text('关税小助手 · 本课讲义')
                    assert packets[-1]['saleTenths']=='780' and packets[-1]['lessonId']=='hainan-value'
                    hide_chat()
            else:
                first=dialog.locator('[data-course-consequence]').inner_text()
                dialog.locator('[data-course-setting="1"]').click()
                assert dialog.locator('[data-course-consequence]').inner_text()!=first
            experiment.click()
        dialog.locator(f'[name=course-choice][value="{lesson["correctOptionId"]}"]').check()
        dialog.locator('[data-course-action=check]').click()
        expect(dialog.locator('[data-course-feedback]')).to_contain_text('答对')
        dialog.locator('[data-course-action=next]').click()
    expect(dialog).to_contain_text('已结业')
    dialog.locator('[data-course-action=practice]').click()
    variant=lessons[-1]['practice'][0]
    expect(dialog.locator('[data-current-variant]')).to_have_attribute('data-current-variant',variant['id'])
    dialog.locator(f'[name=course-choice][value="{variant["correctOptionId"]}"]').check()
    dialog.locator('[data-course-action=check]').click()
    if not live:
        previous_packets=len(packets)
        dialog.locator('[data-course-action=assistant]').click()
        selected=next(option for option in variant['options'] if option['id']==variant['correctOptionId'])
        expect(reply).to_contain_text(selected['feedback'])
        hide_chat()
        assert len(packets)==previous_packets
    dialog.locator('[data-course-action=map]').click()
    expect(dialog.locator('[data-course-action=review]')).to_be_visible()
    dialog.locator('[data-course-action=review]').click()
    expect(dialog.locator('[data-current-lesson]')).to_have_attribute('data-current-lesson',lessons[0]['id'])
    dialog.locator('[data-course-action=close]').click()
    page.goto(base.rstrip('/')+'/desk.html#orders')
    page.locator('[data-classroom-launch]').click()
    expect(dialog).to_contain_text('关税小课堂')
    dialog.locator('[data-course-action=map]').click()
    expect(dialog).to_contain_text('已结业')
    if not live:
        dialog.locator('[data-course-action=close]').click()
        page.route('**/classroom-curriculum.json',lambda r:r.abort())
        page.route('**/api/classroom/guide',lambda r:r.fulfill(status=503,json={'ok':False,'providerStatus':'billing_unavailable','error':'DeepSeek 账户余额不足'}))
        page.goto(base.rstrip('/')+'/?classroom=1')
        expect(dialog).to_be_visible()
        expect(dialog.locator('h3')).to_be_visible()
        if not dialog.locator('[data-course-action=map]').count():
            dialog.locator(f'.course-tiles [data-course-open="{lessons[0]["id"]}"]').click()
        dialog.locator('[data-course-action=assistant]').click()
        ask('这里为什么？')
        expect(reply).to_contain_text('在线解读额度已用完')
        expect(reply).not_to_contain_text('DeepSeek')
        expect(reply).to_contain_text('当前课堂示例')
        hide_chat()
        dialog.locator('[data-course-action=map]').click()
        expect(dialog.locator('[data-course-topic] [data-course-open]')).to_be_visible()
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=proof/f'课程地图-{width}.png')
        (proof/f'课堂-{width}.json').write_text(json.dumps({'packets':packets,'receipts':receipts,'lessons':len(lessons),'errors':errors},ensure_ascii=False,indent=2),'utf8')
    assert not errors,errors
    if not live:
        assert packets, 'The local guide fixture must exercise its online answer path.'
    assert all(set(x)<=set(('lessonId','choiceId','action','question','variantId','phase','setting','saleTenths','previousQuestion')) for x in packets)
    assert not any('298765' in json.dumps(x) for x in packets)
    page.close()


def threshold_practice(browser, base, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, reduced_motion="reduce")
    page.goto(base.rstrip("/") + "/?journey=1")
    dismiss_invitation(page)
    story = "进口阀门部件，在海南组装卖往广东。"
    page.locator("#story").fill(story)
    page.locator("[data-classroom-launch]:visible").first.click()
    dialog = page.locator("#tariff-classroom")
    dialog.locator("[data-course-action=threshold]").click()
    variants=[("verified-c19","below","0.01 元"),("verified-c20","at","刚好达到"),
              ("verified-c18","more","145,890 元"),("verified-c09","less","17,039 元")]
    for case_id, choice, meaning in variants:
        expect(dialog.locator("article[data-current-variant]")).to_have_attribute("data-current-variant", case_id)
        expect(dialog.locator("[data-course-feedback]")).to_have_count(0)
        dialog.locator(f"[name=course-choice][value={choice}]").check()
        dialog.locator("[data-course-action=check]").click()
        expect(dialog.locator("[data-course-feedback]")).to_contain_text(meaning)
        if case_id == "verified-c19":
            actor = dialog.locator("#tariff-companion")
            if not actor.locator("#companion-question").is_visible():
                actor.locator("[data-companion-toggle]").click()
            actor.locator("#companion-question").fill("为什么这道题差一分钱也不够？")
            actor.locator("#companion-question").press("Enter")
            expect(actor.locator(".companion-turn").last).to_contain_text("0.01 元")
            actor.locator("[data-companion-toggle]").click()
        dialog.locator("[data-course-action=next]").click()
    dialog.locator("[data-course-action=close]").click()
    expect(page.locator("#story")).to_have_value(story)
    page.close()


def local_order_figures(browser, base, width):
    page=browser.new_page(viewport={"width":width,"height":900},reduced_motion="reduce")
    dismiss_invitation(page)
    packets=[]
    page.on('request',lambda r:packets.append((r.url,r.post_data or '')) if '/api/' in r.url else None)
    page.route('**/api/draft',lambda r:r.fulfill(status=503,json={'ok':False}))
    page.goto(base.rstrip('/')+'/?journey=1')
    launcher=page.locator('[data-classroom-launch]:visible').first
    dialog=page.locator('#tariff-classroom')

    def view_value():
        launcher.click()
        dialog.locator('[data-course-action=map]').click()
        dialog.locator('.course-tiles [data-course-open=hainan-value]').click()
        return dialog.locator('[data-course-local]')

    def leave():
        dialog.locator('[data-course-action=close]').click()
        expect(dialog).not_to_be_visible()

    expect(view_value()).to_contain_text('填好料件金额')
    leave()
    page.locator('#story').fill('进口阀门部件，在海南组装后卖到广东。')
    page.locator('#story').press('Enter')
    page.locator('[data-action=next]').click()
    for key,value in [('imported','281731.29'),('domestic','0'),('sale','365912.37')]:
        if key=='sale':
            page.locator('[data-sale-basis]').first.select_option('agreed')
        field=page.locator(f'[data-value={key}]').first
        field.fill(value)
        field.press('Tab')
        if key=='domestic':
            partial=view_value()
            expect(partial).to_contain_text('281,731.29 元')
            expect(partial).to_contain_text('整批内销价 待填写')
            expect(partial).to_contain_text('增值率：待核算')
            leave()
        if key!='sale':
            page.locator('[data-action=next]').click()
    current=view_value()
    expect(current).to_contain_text('281,731.29 元')
    expect(current).to_contain_text('365,912.37 元')
    expect(current).to_contain_text('29.88%')
    expect(current).to_contain_text('未达到')
    order_id=page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16')).active")
    page.route('**/api/classroom/guide',lambda r:r.fulfill(status=503,json={'ok':False}))
    dialog.locator('[data-course-action=assistant]').click()
    dialog.locator('#companion-question').fill('为什么正好到门槛？')
    dialog.locator('#companion-question').press('Enter')
    expect(dialog.locator('.companion-turn').last).to_contain_text('当前课堂示例')
    dialog.locator('[data-companion-toggle]').click()
    assert any('/api/classroom/guide' in url for url,data in packets)
    progress=page.evaluate("localStorage.getItem('hainan-classroom-progress-v1') || ''")
    for value in ('281731','365912','281,731','365,912'):
        assert value not in progress
        assert all(value not in data and value not in url for url,data in packets)
    leave()
    page.locator('#progress [data-step="0"]').click()
    page.locator('#role-select').click()
    page.locator('[data-role-case=verified-c19]').click()
    sample=view_value()
    expect(sample).to_contain_text('你选的首页示例')
    expect(sample).to_contain_text('略低于 30%')
    expect(sample).not_to_contain_text('281,731')
    leave()
    page.goto(base.rstrip('/')+f'/desk.html?order={order_id}#calc')
    saved=view_value()
    expect(saved).to_contain_text('281,731.29 元')
    expect(saved).to_contain_text('29.88%')
    expect(saved).not_to_contain_text('首页示例')
    leave()
    page.goto(base.rstrip('/')+'/desk.html?order=missing-classroom-order#calc')
    expect(view_value()).to_contain_text('填好料件金额')
    expect(dialog.locator('[data-course-local]')).not_to_contain_text('281,731')
    page.close()


def every_scene(browser, base):
    page=browser.new_page(locale='zh-CN',reduced_motion='reduce')
    dismiss_invitation(page)
    page.route('**/api/draft',lambda r:r.fulfill(status=503,json={'ok':False}))
    page.goto(base.rstrip('/')+'/?journey=1',wait_until='domcontentloaded')
    page.locator('#story').fill('试算进口阀门在海南组装后内销的条件。')
    for step in range(9):
        expect(page.locator('body')).to_have_attribute('data-page',str(step))
        page.locator('[data-classroom-launch]').click()
        dialog=page.locator('#tariff-classroom')
        expect(dialog.locator('[data-course-meter]')).to_be_visible()
        # 从首页打开，先讲网站的主线：海南加工增值率。
        if step==0:expect(dialog.locator('[data-current-lesson]')).to_have_attribute('data-current-lesson','hainan-value')
        dialog.locator('[data-course-action=close]').click()
        expect(dialog).not_to_be_visible()
        if step<8:page.locator('[data-action=next]').click()
    page.close()


def classroom_order_return(browser, base, width=1440, *, proof=None, require_opening=False):
    """The correction button must take the learner back to their batch without filling in quiz figures."""
    from urllib.parse import parse_qs, urlsplit
    page=browser.new_page(viewport={'width':width,'height':900},locale='zh-CN',is_mobile=width<500,has_touch=width<500,reduced_motion='reduce')
    dismiss_invitation(page)
    page.set_default_timeout(8000)
    try:
        skipped=enter_home(page,base,require_opening=require_opening)
        receipt={'base':base,'version':page.locator('html').get_attribute('data-release'),
                 'width':width,'openingSkipped':skipped,'lessons':[],'desk':[]}
        if proof:
            proof.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=proof/f'{width}-跳过后首页.png')
        lessons=page.request.get(base.rstrip('/')+'/classroom-curriculum.json').json()['lessons']
        dialog=page.locator('#tariff-classroom')
        def practice(item):
            page.locator('[data-classroom-launch]:visible').first.click()
            if 'entryLesson' not in receipt:
                receipt['entryLesson']=dialog.locator('[data-current-lesson]').get_attribute('data-current-lesson')
                assert receipt['entryLesson']=='hainan-value',receipt
            dialog.locator('[data-course-action=map]').click()
            dialog.locator('.course-tiles [data-course-open="'+item['id']+'"]').click()
            dialog.locator('[data-course-action=exercise]').click()
            dialog.locator('[name=course-choice][value="'+item['correctOptionId']+'"]').check()
            dialog.locator('[data-course-action=check]').click()
            expect(dialog.locator('.course-application li')).to_have_text(item['application']['points'])
            return dialog.locator('[data-course-action=apply]')
        def snapshot():
            return page.evaluate("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'))")
        apply=practice(lessons[0])
        expect(apply).to_have_text('回到我的业务描述')
        apply.click()
        expect(page.locator('#story')).to_be_focused()
        receipt['emptyBusinessReturnedToInput']=True
        story='拟进口意大利阀门部件在海南组装，卖到内地。'
        page.locator('#story').fill(story)
        page.locator('#story').press('Enter')
        page.locator('[data-action=next]').click()
        imported=page.locator('[data-value=imported]')
        imported.fill('298765')
        imported.press('Tab')
        initial=snapshot()
        assert initial['orderId'] and initial['imported']=='298765'
        for item in lessons:
            target=item['application']
            apply=practice(item)
            expect(apply).to_have_text(target['label'])
            if proof and item['id']=='origin':
                dialog.locator('.course-application').screenshot(path=proof/f'{width}-原产地小结.png')
            apply.click()
            expect(dialog).not_to_be_visible()
            expect(page.locator('body')).to_have_attribute('data-page',str(target['step']))
            current=snapshot()
            assert all(current[k]==initial[k] for k in ('orderId','acceptedStory','imported','domestic','sale','flow','process')), item['id']
            receipt['lessons'].append({'id':item['id'],'title':item['title'],'action':target['label'],
                                       'returnedStep':int(page.locator('body').get_attribute('data-page')),
                                       'sameOrder':current['orderId']==initial['orderId'],'amountRmb':current['imported']})
        page.reload(wait_until='domcontentloaded')
        assert snapshot()['orderId']==initial['orderId']
        page.goto(base.rstrip('/')+'/desk.html?order='+initial['orderId']+'#home')
        item=next(l for l in lessons if l['id']=='comparison')
        practice(item).click()
        expect(dialog).not_to_be_visible()
        page.wait_for_url('**#routes')
        assert parse_qs(urlsplit(page.url).query)['order']==[initial['orderId']]
        assert snapshot()['imported']=='298765'
        receipt['desk'].append({'lesson':'comparison','url':page.url,'sameOrder':True})
        item=next(l for l in lessons if l['id']=='origin')
        practice(item).click()
        page.wait_for_url('**#calc')
        expect(page.locator('[data-bind$=".origin"]').first).to_be_focused()
        assert parse_qs(urlsplit(page.url).query)['order']==[initial['orderId']]
        receipt['desk'].append({'lesson':'origin','url':page.url,'sameOrder':True,'focusedField':page.locator(':focus').get_attribute('data-bind')})
        if proof:
            (proof/f'{width}-正式课堂回执.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2),encoding='utf8')
        return receipt
    finally:
        page.close()


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--url')
    cli.add_argument('--proof-dir',type=Path)
    args=cli.parse_args()
    with sync_playwright() as pw,runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site'](order_turns=True) as local:
        browser=pw.chromium.launch(channel='chrome')
        for width in (1440,390):
            check(browser,args.url or local,width,bool(args.url),args.proof_dir)
            threshold_practice(browser,args.url or local,width)
            local_order_figures(browser,args.url or local,width)
            classroom_order_return(browser,args.url or local,width,proof=args.proof_dir,require_opening=bool(args.url))
        if not args.url:
            every_scene(browser,local)
        browser.close()
    print('PASS interactive curriculum, static lessons, progress, privacy, shared desk and order state.')
