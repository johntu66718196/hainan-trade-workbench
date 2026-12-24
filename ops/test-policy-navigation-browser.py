"""仅本机白名单。用真实控件验证政策查找、键盘焦点、横屏和单个资源缺失恢复。"""
import argparse
from datetime import datetime
import json
from pathlib import Path
import runpy
from urllib.parse import urlsplit, parse_qs

from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
GUIDE=runpy.run_path(str(ROOT/'ops/test-policy-guide-browser.py'))
BASE=GUIDE['BASE']


def run(browser, width, folder):
    folder.mkdir()
    checks,errors,outside,navigation,queries=[],[],[],[],[]
    page=GUIDE['STATIC']['isolated_page'](browser,width,BASE,errors)
    ctx=page.context
    ctx.set_default_timeout(5000)
    results={'width':width,'checks':checks,'errors':errors,'outside':outside,'policyLoads':navigation,'queriesInUrl':queries}
    def observe(req):
        if req.url.startswith(('http:','https:')) and not req.url.startswith(BASE):
            outside.append(req.url)
        if req.url.startswith(BASE) and (urlsplit(req.url).path == '/policy-cases.js' or
            req.resource_type=='document' and 'policy=' in req.url):
            navigation.append([req.resource_type,req.url,'referer' in req.headers])
        if any(s in req.url for s in ['SECRET-DRAFT','%E7%99%BD%E4%BA%91','%E6%99%AE%E9%80%9A%E5%AE%A2%E6%88%B7']):
            queries.append(req.url)
    ctx.on('request',observe)
    def click(loc):
        GUIDE['click'](loc,width)
    def snap(name,target=page):
        assert not errors and not outside and not queries,(errors,outside,queries)
        target.screenshot(path=folder/(name+'.png'),animations='disabled')
        checks.append(name)
    def panel(t):
        return t.locator('#tariff-companion')
    def show_results(t,word,topic):
        dock=panel(t)
        if dock.get_attribute('data-open')!='true':
            click(dock.locator('[data-companion-toggle]'))
        if not dock.locator('#assistant-site-tools').is_visible():
            click(dock.locator('[data-site-toggle]'))
        search=dock.locator('#assistant-site-tools input[type="search"]')
        search.fill(word)
        row=dock.locator(f'[data-site-policy="{topic}"]')
        expect(row).to_have_count(1)
        return row
    def start(url):
        page.goto(BASE+url,wait_until='load')
        if page.locator('#opening-skip').is_visible():
            click(page.locator('#opening-skip'))
        expect(page.locator('#opening-film')).to_be_hidden()
    try:
        start('')
        expect(page.locator('#policy-title')).to_be_focused()
        page.keyboard.press('Tab')
        expect(page.locator('[data-policy-to="buy"]')).to_be_focused()
        snap('01-skip-keyboard')
        page.keyboard.press('Enter')
        expect(page.locator('.pg-topics a')).to_have_count(5)
        page.locator('.pg-topics a').first.press('Enter')
        expect(page.locator('#policy-title')).to_be_focused()
        page.locator('[data-policy-case="2"]').press('Space')
        expect(page.locator('[data-policy-case="2"]')).to_be_focused()
        expect(page.locator('#pg-answer')).to_contain_text('持牌')
        snap('02-keyboard-answer')
        row=show_results(page,'广州 中转','visits')
        click(row.get_by_role('button',name='查看政策',exact=True))
        expect(page.locator('[data-policy-case="1"]')).to_have_attribute('aria-pressed','true')
        expect(page.locator('#pg-answer')).to_contain_text('2027 年 2 月 1 日')
        expect(panel(page)).to_have_attribute('data-open','false')
        assert len(ctx.pages)==1
        snap('03-reuse')
        page.set_viewport_size({'width':844,'height':390})
        page.locator('.pg-consult summary').scroll_into_view_if_needed()
        click(page.locator('.pg-consult summary'))
        page.locator('[data-pg-copy]').scroll_into_view_if_needed()
        GUIDE['capture'](page,'04-landscape',[],folder)
        snap('05-landscape-input')
        page.set_viewport_size({'width':width,'height':844})
        start('?journey=new')
        field=page.locator('#story')
        fictitious='虚构的旧单 SECRET-DRAFT 在海南加工后出口'
        field.fill(fictitious)
        field.blur()
        click(panel(page).locator('[data-companion-toggle]'))
        draft=page.locator('#companion-question')
        draft.fill('待发 SECRET-DRAFT')
        original=page.url
        order=page.evaluate("JSON.stringify(localStorage)")
        row=show_results(page,'白云机场','visits')
        snap('06-lookup')
        with ctx.expect_page() as opened:
            click(row.get_by_role('button',name='新页看政策',exact=True))
        new=opened.value
        new.on('pageerror',lambda e:errors.append(str(e)))
        new.wait_for_load_state('load')
        assert new.url==BASE+'?policy=visits&case=2',new.url
        assert new.evaluate("!window.opener && !document.referrer && !document.body.innerText.includes('SECRET-DRAFT')")
        expect(new.locator('#story')).to_have_count(0)
        expect(new.locator('[data-policy-case="1"]')).to_have_attribute('aria-pressed','true')
        expect(new.locator('#companion-question')).to_have_value('')
        snap('07-no-opener',new)
        new.close()
        assert page.url==original and order==page.evaluate('JSON.stringify(localStorage)')
        expect(field).to_have_value(fictitious)
        expect(draft).to_have_value('待发 SECRET-DRAFT')
        snap('08-old-draft')
        start('routes.html')
        before=len(navigation)
        row=show_results(page,'零件 岛内普通客户','resale')
        expect(row).to_contain_text('岛内普通客户')
        loads=navigation[before:]
        assert len(loads)==1 and loads[0][0]=='script' and not loads[0][2],loads
        assert not (set(parse_qs(urlsplit(loads[0][1]).query))-{'v'}),loads
        snap('09-lazy')
        before=page.evaluate('JSON.stringify(localStorage)')
        for asset in ['policy-guide.js','policy-cases.js','policy-companion.js','policy-guide.css','tariff-companion.js']:
            pattern='**/'+asset+'*'
            def deny(route):
                route.abort('failed')
            page.route(pattern,deny)
            start('?policy=returns')
            expect(page.locator('#story')).to_have_count(0)
            if asset in ('policy-guide.js','policy-cases.js'):
                expect(page.locator('#policy-title')).to_contain_text('暂时没能载入')
                expect(page.get_by_role('link',name='去测算',exact=True)).to_be_visible()
            else:
                expect(page.locator('#pg-answer')).to_contain_text('预退税')
                if asset=='policy-companion.js':
                    click(page.locator('[data-policy-ask]'))
                    expect(page.locator('.companion-intro')).to_contain_text('政策问答暂时没有载入')
                if asset=='tariff-companion.js':
                    expect(page.locator('[data-pg-retry]')).to_be_visible()
                if asset=='policy-guide.css':
                    expect(page.locator('.pg-paper').first).to_be_hidden()
                    expect(page.locator('#title')).to_be_hidden()
            assert before==page.evaluate('JSON.stringify(localStorage)'),asset
            snap('10-block-'+asset)
            page.unroute(pattern,deny)
            page.reload(wait_until='load')
            expect(page.locator('#pg-answer')).to_contain_text('预退税')
            expect(panel(page)).to_have_count(1)
        snap('11-recovery')
        results['passed']=True
    except Exception as exc:
        results.update(passed=False,failure=str(exc))
        page.screenshot(path=folder/'failure.png',animations='disabled')
        raise
    finally:
        page.goto('about:blank')
        ctx.unroute_all(behavior='wait')
        ctx.close()
        (folder/'checks.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widths',type=int,nargs='+',default=[390,1440])
    parser.add_argument('--proof-dir',type=Path,required=True)
    args=parser.parse_args()
    args.proof_dir.mkdir(exist_ok=False,parents=True)
    print(args.proof_dir,flush=True)
    start=GUIDE['signature']()
    (args.proof_dir/'inputs.json').write_text(json.dumps(start,indent=2),encoding='utf-8')
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        for width in args.widths:
            run(browser,width,args.proof_dir/str(width))
            print('PASS',width,flush=True)
        browser.close()
    assert start==GUIDE['signature'](),'修改产品后需要重新验证'
