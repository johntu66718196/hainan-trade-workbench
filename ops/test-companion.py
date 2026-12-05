"""Replay a visitor's jewelry exercise and then a separate real order through visible controls."""
import argparse
import json
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def run(browser, base, width, proof):
    context=browser.new_context(viewport={'width':width,'height':860},locale='zh-CN',reduced_motion='reduce')
    page=context.new_page()
    page.set_default_timeout(14000)
    faults, sent, answers=[], [], []
    page.on('pageerror',lambda e:faults.append(str(e)))
    page.on('request',lambda r:sent.append(r.post_data or '') if r.method=='POST' else None)
    page.goto(base.rstrip('/')+'/?coach=ingredient',wait_until='domcontentloaded')
    root=page.locator('#tariff-companion')
    field=root.locator('#companion-question')
    def ask(q, *words):
        expect(field).to_be_visible()
        old=root.locator('.companion-turn').count()
        field.fill(q)
        field.press('Enter')
        expect(root.locator('.companion-turn')).to_have_count(old+1)
        answer=root.locator('.companion-answer').last
        for word in words:
            expect(answer).to_contain_text(word,timeout=60000)
        answers.append({'question':q,'answer':answer.inner_text()})
    def toggle(want):
        if field.is_visible()!=want:root.locator('[data-companion-toggle]').click()
    ask('采购金托是啥意思？','金托')
    ask('那配石呢？','配石')
    expect(page.locator('[data-coach=retained]')).to_be_visible()
    page.locator('[data-coach=retained]').click()
    expect(page.locator('#coach-panel')).to_contain_text('25.00%')
    assert not re.search(r'DeepSeek|Harness',root.inner_text(),re.I)
    if proof:page.screenshot(path=proof/f'珠宝练习连续追问-{width}.png')
    page.locator('[data-coach=dismiss]').click()
    toggle(False)
    page.locator('#story').fill('我们在海南进口阀门零件，装配并测试后卖到内地。')
    page.locator('#story').press('Enter')
    page.locator('[data-flow=mainland]').click()
    page.locator('[data-action=next]').click()
    fee=page.locator('[data-value=imported]')
    fee.fill('356789')
    fee.press('Tab')
    page.locator('[data-action=next]').click()
    toggle(True)
    ask('那刚才那一万元算在哪？','金托','教学')
    expect(page.locator('[data-value=domestic]')).to_have_value('')
    ask('那我这批呢？','356,789','境内')
    page.reload(wait_until='domcontentloaded')
    toggle(True)
    expect(root).to_contain_text('采购金托是啥意思')
    ask('上一页我填的金额是多少？',re.compile(r'356,?789'))
    sizes=page.evaluate("""() => ['.companion-question','.companion-answer','#companion-question'].map(x=>getComputedStyle(document.querySelector(x)).fontSize)""")
    assert len(set(sizes))==1,sizes
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    assert not any('356789' in item for item in sent),'private order value sent to network'
    assert not faults,faults
    if proof:
        page.screenshot(path=proof/f'工单连续追问-{width}.png')
        (proof/f'跨页实测-{width}.json').write_text(json.dumps({'width':width,'fontSizes':sizes,'answers':answers,'pageErrors':faults},ensure_ascii=False,indent=2),encoding='utf-8')
    context.close()
    print(f'PASS {width}px exercise, branch back to order, private values, reload and type size',flush=True)


def quote_privacy(browser, base):
    cases = (
        ('请先读比较订单交付方案的业务指南。两份国际运输报价要统一哪些收费口径，才容易比较？', 'resolve'),
        ('比较海运报价时，哪些费用由发货人付，哪些由收货人付？', 'resolve'),
        ('报价两千元，怎么跟其他报价比较？', 'local'),
        ('报价两千，怎么跟其他报价比较？', 'local'),
        ('单价一元，请帮我比较。', 'local'),
        ('苗圃和剧团都可能需要周转箱，打给买方的第一通电话该问什么？', 'resolve'),
        ('给货代发询价邮件时，收件邮箱和联系电话各用来确认什么？', 'resolve'),
        ('订单号和发票编号在询价单中分别起什么作用？', 'resolve'),
        ('询价单上的联系方式一般写采购还是仓库的？', 'resolve'),
        ('供应商留电话和邮箱是为了确认什么？', 'resolve'),
        ('比较酒店厨房设备和水务备件这两个商机。请给两个筛选依据，再告诉我首先向买方核实什么。', 'resolve'),
        ('做矿场皮带和港口装卸机的商机，第一通电话该问什么？', 'resolve'),
        ('比较两个市场的实时行情，应该去哪里查公开数据？', 'resolve'),
        ('列出冷库相关商机', 'procurement'),
        ('请查找阀门采购项目', 'procurement'),
        ('买方电话是 0898-12345678，我该问什么？', 'local'),
        ('请写邮件给 buyer@example.org 询交付时间。', 'local'),
        ('联系人的手机号码为 138 1234 5678，先问什么？', 'local'),
        ('联系人是陈女士，给她的第一通电话该问什么？', 'local'),
        ('请比较订单编号 PO-TEST-367 的两份报价。', 'local'),
        ('买方是海口样本制造有限公司，第一通电话该问什么？', 'local'),
    )
    for question, kind in cases:
        with browser.new_context(locale='zh-CN', reduced_motion='reduce') as context:
            page = context.new_page()
            page.route('**/api/assistant/turn', lambda route: route.fulfill(
                json={'ok':True, 'action':'local', 'answer':'已收到。', 'links':[]}))
            page.goto(base.rstrip('/')+'/', wait_until='domcontentloaded')
            panel = page.locator('#tariff-companion')
            field = panel.locator('#companion-question')
            if not field.is_visible():
                panel.locator('[data-companion-toggle]').click()
            with page.expect_request(lambda request: '/api/assistant/turn' in request.url) as request:
                field.fill(question)
                field.press('Enter')
            payload = request.value.post_data_json
            assert payload['kind'] == kind, (question,payload)
            if kind == 'local':
                assert set(payload) == {'scene','kind'}, payload
            elif kind == 'procurement':
                assert payload['operation'] == 'search' and payload['query'] in ('阀门','冷库'),payload
            else:
                words = lambda text: ''.join(re.findall(r'[A-Za-z0-9\u3400-\u9fff]+',text))
                assert words(payload['question']) == words(question), payload
    print('PASS public phone, email, document and quote methods, private contacts, IDs, names and prices stay on device',flush=True)


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('url')
    cli.add_argument('--proof',type=Path)
    args=cli.parse_args()
    if args.proof:args.proof.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        quote_privacy(browser,args.url)
        for size in (1440,390):run(browser,args.url,size,args.proof)
        browser.close()
