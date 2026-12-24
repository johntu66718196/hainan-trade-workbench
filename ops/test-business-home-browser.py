"""从企业首页往返到自己的订单，验证开场、公开阅读、历史与编号。仅本机隔离 Chrome。"""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from isolated_browser_cleanup import close_isolated_context
from route_step_ui import reveal_route_field

ROOT = Path(__file__).resolve().parents[1]
policy = runpy.run_path(str(ROOT/'ops/test-policy-journeys-browser.py'))
BASE = policy['BASE']
common = policy['common']
assert BASE == 'http://127.0.0.1:8875/'


def fingerprint():
    files = ('portal.js', 'opening-film.js', 'index.html', 'policy-guide.js', 'voyage.js',
             'policy-guide.css', 'order-navigation.js', 'routes.html', 'compare.html', 'desk.html',
             'order-storage.js', 'tariff-companion.js', 'voyage-data.js', 'route-handoff.js',
             'order-navigation.css', 'app.js')
    return {k: hashlib.sha256((ROOT/k).read_bytes()).hexdigest() for k in files}


def exercise(browser, width, output):
    folder = output / str(width)
    folder.mkdir()
    errors, blocked, checks = [], [], []
    page = policy['page_for'](browser, width, errors, blocked)
    page.on('request', lambda r: errors.append(r.url) if r.url.startswith(('https:', 'http:'))
            and not r.url.startswith(BASE) else None)
    film = page.locator('#opening-film')
    home = page.locator('#policy-title')
    resume = page.get_by_role('link', name='继续上次测算', exact=True)
    replay = page.locator('#opening-replay')

    def click(item):
        item.tap() if width < 600 else item.click()

    def snap(name):
        expect(page.locator('#tariff-companion')).to_have_count(1)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        page.screenshot(path=folder/(name+'.png'), animations='disabled')
        checks.append([name, page.url, page.locator('body').get_attribute('data-page')])

    def front():
        page.goto(BASE, wait_until='load')
        expect(film).to_be_visible()
        click(page.locator('#opening-skip'))
        expect(film).to_be_hidden()

    def at_home():
        expect(home).to_be_in_viewport()
        expect(home).to_contain_text('海南封关')
        expect(film).to_be_hidden()

    def book():
        return policy['stored_book'](page)

    def same_sale():
        expect(page.locator('body')).to_have_attribute('data-page', '4')
        expect(page.locator('[data-value=sale]')).to_have_value('500000')
        assert parse_qs(urlsplit(page.url).query).get('order') == [order_id], page.url

    try:
        raw = common['new_order'](page, BASE, '虚构编号单：进口阀门零件在海南装配，卖往广州，自测编号保护')
        order_id = parse_qs(urlsplit(raw).query)['order'][0]
        for k, v in dict(imported='300000', domestic='25000', sale='500000', tariffRate='12').items():
            reveal_route_field(page, k).fill(v)
        common['submit'](page)
        expect(common['main_value'](page, 4, 'sale')).to_have_value('500000')
        snap('01-order')
        before = book()
        front()
        snap('02-return')
        at_home()
        expect(resume).to_be_visible()
        assert resume.evaluate("""el=>{
          const r=el.getBoundingClientRect(),bottom=document.querySelector('#voyage').getBoundingClientRect().bottom;
          return r.top>=0 && r.bottom<=Math.min(innerHeight,bottom)+1 &&
            el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
        }"""), '继续上次测算未完整显示'
        assert before == book()
        assert '500000' not in page.locator('body').inner_text()
        click(replay)
        expect(film).to_be_visible()
        click(page.locator('#opening-skip'))
        expect(replay).to_be_focused()
        click(page.locator('[data-policy-to=make]'))
        click(page.locator('[data-policy-to=reexport]'))
        click(page.locator('[data-policy-case="1"]'))
        expect(page.locator('[data-policy-case="1"]')).to_have_attribute('aria-pressed','true')
        assert order_id not in page.url and '500000' not in page.locator('body').inner_text()
        assert before == book()
        snap('03-public')
        for _ in range(3):
            page.go_back(wait_until='load')
        at_home()
        expect(resume).to_be_visible()
        assert before == book()
        snap('04-back')
        click(resume)
        same_sale()
        snap('05-resumed')
        page.goto(BASE+'?policy=home', wait_until='load')
        at_home()
        expect(resume).to_be_visible()
        click(page.locator('[data-policy-to=operate]'))
        click(page.locator('[data-policy-to=returns]'))
        click(page.locator('.pg-trail [data-policy-to=home]'))
        expect(resume).to_be_visible()
        assert order_id not in page.url and '500000' not in page.locator('body').inner_text()
        click(replay)
        expect(film).to_be_visible()
        click(page.locator('#opening-skip'))
        expect(replay).to_be_focused()
        before = book()
        click(page.get_by_role('link', name='查看采购公告'))
        expect(page.locator('#lead-title')).to_be_in_viewport()
        expect(page.locator('[data-retry-leads]')).to_be_visible()
        assert before == book(), '仅看公告不能把测算改回第 1 步'
        snap('06-notice')
        page.go_back(wait_until='load')
        at_home()
        front()
        click(resume)
        same_sale()
        snap('07-after-notice')
        before = book()
        page.goto(BASE+'?journey=1&order=missing-test-order', wait_until='load')
        expect(page.get_by_role('heading', name='找不到这笔测算')).to_be_visible()
        expect(page.locator('#story')).to_have_count(0)
        assert before == book()
        snap('08-missing')
        click(page.get_by_role('link',name='选择本机已保存的测算'))
        expect(page.locator('[data-order-bar]')).to_be_visible()
        page.locator('#orderSearch').fill('自测编号保护')
        row = page.locator('#orderItems [data-order="'+order_id+'"]')
        expect(row).to_contain_text('阀门零件')
        expect(page.locator('#orderItems [data-order]')).to_have_count(1)
        snap('08b-found-order')
        click(page.locator('[data-order-bar] a').first)
        page.wait_for_url(BASE, wait_until='load')
        at_home()
        snap('09-desk-home')
        page.goto(BASE+'?journey=new', wait_until='load')
        draft = '虚构未提交草稿试验，准备将海南的咖啡出口到新加坡'
        page.locator('#story').fill(draft)
        before = book()
        front()
        at_home()
        assert draft not in page.locator('body').inner_text() and before == book()
        snap('10-draft-home')
        click(page.locator('[data-policy-to=buy]'))
        click(page.locator('.pg-trail [data-policy-to=home]'))
        expect(resume).to_be_visible()
        assert draft not in page.locator('body').inner_text() and before == book()
        click(resume)
        expect(page.locator('#story')).to_have_value(draft)
        snap('11-draft')
    except Exception:
        page.screenshot(path=folder/'failure.png', animations='disabled')
        raise
    finally:
        close_isolated_context(page.context, errors)
        (folder/'result.json').write_text(json.dumps(dict(checks=checks,errors=errors,blocked=blocked),
            ensure_ascii=False, indent=2), encoding='utf8')
    assert not errors, errors
    print('PASS', width, len(checks), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widths', type=int, nargs='+', default=[390, 1440])
    parser.add_argument('--proof-dir', type=Path, required=True)
    args = parser.parse_args()
    folder = args.proof_dir
    folder.mkdir(parents=True,exist_ok=False)
    before = fingerprint()
    (folder/'inputs.json').write_text(json.dumps(before, indent=2), encoding='utf8')
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', args=['--disable-background-networking','--disable-sync'])
        for w in args.widths:
            exercise(b, w, folder)
        b.close()
    assert before == fingerprint()
