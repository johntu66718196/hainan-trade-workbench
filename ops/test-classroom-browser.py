"""Exercise the classroom through the public work order and professional desk."""
import argparse
import json
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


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
    page.goto(base,wait_until='domcontentloaded')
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
    page.go_back(wait_until='commit')
    expect(dialog).not_to_be_visible()
    expect(field).to_have_value('298765')
    expect(launcher).to_be_focused()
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
    assert packets and all(set(x)<=set(('lessonId','choiceId','action','question','variantId','phase','setting','saleTenths','previousQuestion')) for x in packets)
    assert not any('298765' in json.dumps(x) for x in packets)
    page.close()


def threshold_practice(browser, base, width):
    page = browser.new_page(viewport={"width": width, "height": 900}, reduced_motion="reduce")
    page.goto(base.rstrip("/") + "/?journey=1")
    story = "进口阀门部件，在海南组装卖往广东。"
    page.locator("#story").fill(story)
    page.locator("[data-classroom-launch]:visible").first.click()
    dialog = page.locator("#tariff-classroom")
    dialog.locator("[data-course-action=threshold]").click()
    for i, (choice, meaning) in enumerate([("above", "40.45%"), ("at", "462,800"), ("below", "100 元"), ("below", "27,800")], 1):
        expect(dialog.locator("article[data-current-variant]")).to_have_attribute("data-current-variant", f"value-p{i}")
        expect(dialog.locator("[data-course-feedback]")).to_have_count(0)
        dialog.locator(f"[name=course-choice][value={choice}]").check()
        dialog.locator("[data-course-action=check]").click()
        expect(dialog.locator("[data-course-feedback]")).to_contain_text(meaning)
        if i == 3:
            actor = dialog.locator("#tariff-companion")
            if not actor.locator("#companion-question").is_visible():
                actor.locator("[data-companion-toggle]").click()
            actor.locator("#companion-question").fill("为什么这道题差一百元就过不了线？")
            actor.locator("#companion-question").press("Enter")
            expect(actor.locator(".companion-turn").last).to_contain_text("100 元")
            actor.locator("[data-companion-toggle]").click()
        dialog.locator("[data-course-action=next]").click()
    dialog.locator("[data-course-action=close]").click()
    expect(page.locator("#story")).to_have_value(story)
    page.close()


def every_scene(browser, base):
    page=browser.new_page(locale='zh-CN',reduced_motion='reduce')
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
        if not args.url:every_scene(browser,local)
        browser.close()
    print('PASS interactive curriculum, static lessons, progress, privacy, shared desk and order state.')
