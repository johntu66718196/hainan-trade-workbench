"""仅静态白名单。以公开内容和虚构信息核验真实助手面板、切换、离线与隐私。"""
import argparse
from datetime import datetime
import json
from pathlib import Path
import runpy
import unicodedata
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHECK = runpy.run_path(str(ROOT / 'ops/test-policy-guide-browser.py'))
BASE = CHECK['BASE']


def run(browser, width, folder):
    folder.mkdir()
    errors, outside, attempted, checkpoints = [], [], [], []
    page = CHECK['STATIC']['isolated_page'](browser, width, BASE, errors)
    page.set_default_timeout(5000)
    log = dict(width=width, checks=checkpoints, errors=errors, outside=outside,
               intercepted=attempted, passed=False)

    sessions, turns_sent = [], []

    def requests(req):
        url = urlsplit(req.url)
        if url.scheme in ('https', 'http') and not req.url.startswith(BASE):
            outside.append(url.hostname)
        if url.path == '/api/assistant/turn':
            # 隔离页本地拦截，不改变路由。证据仅记字段名及是否出现不应发出的内容。
            payload = req.post_data_json
            sessions.append(req.headers.get('x-hainan-session-id'))
            turns_sent.append(req.headers.get('x-hainan-turn-id'))
            attempted.append({'keys':sorted(payload), 'noReferrer':'referer' not in req.headers,
                              'clean':not any(word in req.post_data for word in ['报价','虚构','SECRET','采购单号','待发']),
                              'topic':payload.get('topic'), 'question':payload.get('question')})

    page.on('request', requests)
    field = page.locator('#companion-question')
    chips = page.locator('.companion-suggest button')
    turns = page.locator('.companion-turn')
    last = turns.last
    answer = last.locator('.companion-answer')
    dock = page.locator('#tariff-companion')
    toggle = dock.locator('[data-companion-toggle]')

    def click(item):
        CHECK['click'](item, width)

    def screen(name):
        rect = dock.bounding_box()
        assert rect and rect['x'] >= -1 and rect['x']+rect['width'] <= width+1, rect
        assert rect['y'] >= -1 and rect['y']+rect['height'] <= page.viewport_size['height']+1, rect
        assert dock.evaluate('d=>d.scrollWidth<=d.clientWidth+1'), name
        assert not errors and not outside, (errors, outside)
        page.screenshot(path=folder/f'{name}.png', animations='disabled')
        checkpoints.append(name)

    review = dock.locator('.companion-policy-review')

    def preview(question):
        field.fill(question)
        click(dock.locator('[data-companion-send]'))
        expect(review).to_be_visible()
        expect(review.locator('blockquote')).to_have_text(unicodedata.normalize('NFKC',question))
        expect(field).to_be_hidden()
        expect(review.locator('strong')).to_be_focused()

    def ask(question):
        field.fill(question)
        click(dock.locator('[data-companion-send]'))
        expect(review).to_have_count(0)
        expect(last.locator('.companion-question')).to_have_text(question)

    try:
        page.goto(BASE+'?policy=make', wait_until='load')
        expect(dock).to_have_count(1)
        expect(dock).to_have_attribute('data-scene', 'policy')
        expect(page.locator('#story')).to_have_count(0)
        click(toggle)
        expect(chips).to_have_count(3)
        item = page.evaluate('window.HainanPolicyCases.cases.find(row=>row.id==="processing")')
        v = item['variants']
        click(chips.first)
        for variant in v:
            expect(answer).to_contain_text(variant['verdict'])
        screen('01-menu')
        click(last.get_by_role('button', name='查看「'+v[0]['label']+'」'))
        expect(page.locator('#policy-title')).to_have_text(item['title'])
        expect(turns).to_have_count(0)
        expect(dock).to_have_attribute('data-open', 'false')
        click(toggle)
        expect(dock).to_have_attribute('data-open', 'true')
        for i, text in enumerate([v[0]['detail'],item['evidence']['text'],v[0]['next']]):
            click(chips.nth(i))
            expect(turns).to_have_count(i+1)
            expect(answer).to_contain_text(text)
            expect(last.locator('.companion-source')).to_contain_text('本机政策资料')
            links = last.locator('.companion-links a').evaluate_all('links=>links.map(a=>a.href)')
            assert links and all(url.startswith('https://') for url in links), links
            screen(f'02-prompt-{i+1}')
        assert not attempted
        field.fill('待发 SECRET 原产地还需要核实吗')
        click(toggle)
        click(page.locator('[data-policy-case]').nth(1))
        click(page.locator('[data-policy-ask]'))
        expect(field).to_have_value('')
        expect(turns).to_have_count(0)
        expect(dock.locator('.companion-scene')).to_contain_text(v[1]['label'])
        for question in ['虚构测试有限公司能办理吗', '报价十万元', '采购单号是TEST20261220',
                         '我们是海口虚构纸舟机械厂，可以做吗？','每月出口三柜烤箱，能享惠吗？','货值三十万，需要许可吗？']:
            ask(question)
            expect(answer).to_contain_text('只留在本机')
            expect(answer).to_contain_text(v[1]['verdict'])
            assert not attempted, question
        screen('03-private')
        for question in ['保税仓库和普通仓库有什么区别？','什么是账期？']:
            preview(question)
            click(review.locator('[data-policy-submit=edit]'))
            expect(field).to_have_value(question)
            expect(field).to_be_focused()
            assert not attempted
        q = '进口零件转卖时谁来补税？'
        preview(q)
        expect(review).to_contain_text(v[1]['label'])
        screen('03-review')
        click(toggle)
        click(toggle)
        expect(review).to_have_count(0)
        expect(field).to_have_value(q)
        preview(q)
        assert not attempted
        click(review.locator('[data-policy-submit=current]'))
        expect(last.locator('.companion-question')).to_have_text(q)
        expect(answer).to_contain_text('补充问题还未核实')
        example=last.locator('.companion-policy-example')
        assert not example.evaluate('d=>d.open')
        assert v[1]['next'] not in answer.inner_text()
        click(example.locator('summary'))
        message = answer.inner_text()
        assert message.index('补充问题还未核实') < message.index(v[1]['verdict'])
        assert v[1]['next'] in message
        expect(answer).to_contain_text(v[1]['verdict'])
        assert len(attempted)==1 and attempted[0]['noReferrer'] and attempted[0]['clean'], attempted
        assert attempted[0]['question']==q.replace('？','?') and v[1]['label'] in attempted[0]['topic']
        assert attempted[0]['keys']==['kind','question','scene','topic']
        expect(last.locator('.companion-followups button')).to_have_count(2)
        screen('04-intercepted')
        click(last.locator('.companion-followups button').last)
        expect(answer).to_contain_text(v[2]['detail'])
        expect(page.locator('[aria-pressed=true][data-policy-case]')).to_have_text(v[1]['label'])
        click(last.get_by_role('button', name='查看「'+v[2]['label']+'」'))
        expect(page.locator('[aria-pressed=true][data-policy-case]')).to_have_text(v[2]['label'])
        expect(dock).to_have_attribute('data-open', 'false')
        click(toggle)
        expect(turns).to_have_count(0)
        expect(field).to_have_value('')
        screen('05-alternative')
        page.go_back()
        expect(page.locator('[aria-pressed=true][data-policy-case]')).to_have_text(v[1]['label'])
        expect(answer).to_contain_text(v[2]['detail'])
        page.go_back()
        expect(field).to_have_value('待发 SECRET 原产地还需要核实吗')
        expect(turns).to_have_count(3)
        expect(answer).to_contain_text(v[0]['next'])
        screen('06-return')
        assert len(attempted)==1 and not errors and not outside
        page.goto(BASE+'?policy=equipment',wait_until='load')
        if dock.get_attribute('data-open')!='true':
            click(toggle)
        change='换个问题，出口企业退运有什么材料要求？'
        preview(change)
        assert len(attempted)==1
        click(review.locator('[data-policy-submit=alone]'))
        expect(answer).to_contain_text('补充问题还未核实')
        expect(last.locator('.companion-policy-example, .companion-links, .companion-followups')).to_have_count(0)
        expect(last.locator('.companion-meta')).to_contain_text('单独提问')
        assert '产能' not in answer.inner_text()
        assert len(attempted)==2 and attempted[1]['topic']=='' and attempted[1]['noReferrer'] and attempted[1]['clean']
        assert attempted[1]['question']=='换个问题,出口企业退运有什么材料要求?'
        screen('07-standalone')
        click(last.get_by_role('button',name='重试原问题'))
        expect(review).to_be_visible()
        click(review.locator('[data-policy-submit=edit]'))
        expect(field).to_have_value(change)
        assert len(attempted)==2 and not errors and not outside
        field.fill('待发的下一题')
        for option in ('alone','current'):
            before=len(attempted)
            click(last.get_by_role('button',name='重试原问题'))
            expect(review).to_be_visible()
            assert len(attempted)==before
            click(review.locator('[data-policy-submit='+option+']'))
            expect(last.get_by_role('button',name='重试原问题')).to_be_visible()
            expect(field).to_have_value('待发的下一题')
            assert len(attempted)==before+1 and attempted[-1]['clean'] and attempted[-1]['noReferrer']
            assert attempted[-1]['question']==attempted[1]['question']
            assert bool(attempted[-1]['topic'])==(option=='current')
            assert sessions[1] and sessions[-1]==sessions[1]
            assert turns_sent[1] and turns_sent[-1] and (turns_sent[1]==turns_sent[-1])==(option=='alone')
            screen('08-retry-'+option)
        log['verifiedRetryScope']=True
        log['passed'] = True
    except Exception as exc:
        log['failure'] = str(exc)
        page.screenshot(path=folder/'failure.png', animations='disabled')
        raise
    finally:
        page.goto('about:blank')
        page.context.unroute_all(behavior='wait')
        page.context.close()
        assert not errors and not outside, (errors,outside)
        (folder/'checks.json').write_text(json.dumps(log,ensure_ascii=False,indent=2),encoding='utf-8')


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widths',nargs='+',type=int,default=[390,1440])
    parser.add_argument('--proof-dir',type=Path,default=ROOT/'artifacts'/('task030-assistant-'+datetime.now().strftime('%Y%m%d-%H%M%S%f')))
    args = parser.parse_args()
    args.proof_dir.mkdir(parents=True,exist_ok=False)
    print(args.proof_dir,flush=True)
    start = CHECK['signature']()
    (args.proof_dir/'inputs.json').write_text(json.dumps(start,indent=2),encoding='utf-8')
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        for size in args.widths:
            run(chrome, size, args.proof_dir/str(size))
            print('PASS', size, flush=True)
        chrome.close()
    assert CHECK['signature']()==start, '候选文件发生变化'
