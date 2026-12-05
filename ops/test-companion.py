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


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('url')
    cli.add_argument('--proof',type=Path)
    args=cli.parse_args()
    if args.proof:args.proof.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        for size in (1440,390):run(browser,args.url,size,args.proof)
        browser.close()
