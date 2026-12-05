"""Replay when Singapore transit advice should and should not surface in a shipment."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect


def order(browser,base,story):
    ctx=browser.new_context(viewport={'width':1440,'height':900},locale='zh-CN',reduced_motion='reduce')
    page=ctx.new_page()
    page.goto(base+'?journey=1')
    page.locator('#story').fill(story)
    page.locator('#story').press('Enter')
    expect(page.locator('[data-flow=mainland]')).to_be_visible()
    page.locator('[data-companion-toggle]').click()
    return page


def ask(page,q):
    field=page.locator('#companion-question')
    log=page.locator('.companion-turn')
    n=log.count();field.fill(q);field.press('Enter')
    expect(log).to_have_count(n+1)
    expect(log.last.locator('.companion-answer')).not_to_be_empty(timeout=50000)
    return log.last


def run(browser,base,proof):
    domestic=order(browser,base,'在海南组装进口阀门零件，再把阀门卖到内地。')
    expect(domestic.locator('.companion-suggest')).not_to_contain_text('新加坡')
    domesticReply=ask(domestic,'我还要填哪些金额？')
    expect(domesticReply).not_to_contain_text('新加坡')
    ordinary=domesticReply.locator('.companion-answer').inner_text()
    sg=order(browser,base,'这批进口阀芯经新加坡换船，再运到海南组装阀门，卖到内地。')
    chip=sg.locator('.companion-suggest').get_by_role('button',name='新加坡这段，先问货代什么？')
    expect(chip).to_be_visible();chip.click()
    turn=sg.locator('.companion-turn').last
    expect(turn).to_contain_text('下一程目的地')
    links=turn.locator('.companion-links a')
    assert links.count()==2
    receipts=[{'question':turn.locator('.companion-question').inner_text(),
        'answer':turn.locator('.companion-answer').inner_text(),'urls':links.evaluate_all('(a)=>a.map(x=>x.href)')}]
    for q,needed in [('如果改成让当地客户提货呢？','进口许可'),('长期存仓的话，垫税和仓租怎么比？','仓租'),('新加坡自由贸易区暂存能算进海南免税吗？','海南的加工情况')]:
        turn=ask(sg,q)
        expect(turn).to_contain_text(needed)
        urls=turn.locator('.companion-links a').evaluate_all('(a)=>a.map(x=>x.href)')
        assert urls and all(u.startswith('https://www.customs.gov.sg/doing-business/') for u in urls)
        receipts.append(dict(question=q,answer=turn.locator('.companion-answer').inner_text(),urls=urls))
    direct=ask(domestic,'如果我把货先放新加坡的自由贸易区呢？')
    expect(direct).to_contain_text('获准仓库')
    assert sg.evaluate("HainanTransitAdvice.suggestion({story:'从新加坡供应商采购阀体，在海南组装后卖到内地'})")==''
    assert sg.evaluate("HainanTransitAdvice.suggestion({story:'从新加坡供应商采购阀体，在上海仓储，最后卖到内地'})")==''
    assert sg.evaluate("HainanTransitAdvice.answer('从新加坡供应商买的阀体，在上海暂存怎么操作？',{})") is None
    assert sg.evaluate("HainanTransitAdvice.answer('我这单可以免税吗？',{story:'从浙江买零件在海南加工卖内地'})") is None
    if proof:sg.screenshot(path=str(proof/'经新加坡工单-实际聊天.png'))
    sg.goto(base+'desk.html#world')
    expect(sg.locator('[data-transit-question]').first).to_be_visible()
    expect(sg.get_by_text('海南未来情景',exact=True)).to_have_count(0)
    sg.locator('[data-transit-question]').first.click()
    expect(sg.locator('.companion-turn').last).to_contain_text('移动许可')
    if proof:
        (proof/'工单建议实测.json').write_text(json.dumps(dict(singapore=receipts,
           domesticOrderNoSuggestion=True,ordinaryDomesticAnswer=ordinary,
           singaporeSupplierAloneNoSuggestion=True,legacyLinkOpensAssistant=True),indent=2,ensure_ascii=False),encoding='utf-8')
    return 'PASS: Singapore route, local delivery, cash flow, Hainan boundary, negative domestic cases, legacy link'


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('url');parser.add_argument('--proof',type=Path)
    args=parser.parse_args()
    if args.proof:args.proof.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        print(run(browser,args.url.rstrip('/')+'/',args.proof))
        browser.close()

