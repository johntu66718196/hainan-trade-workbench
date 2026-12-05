"""Exercise each simulated business using the same visible questions and reports as a customer."""
import argparse
import json
from pathlib import Path
from unicodedata import normalize
from playwright.sync_api import expect, sync_playwright


def advance(page, step):
    if page.locator("body").get_attribute("data-page")==str(step):
        page.locator('#controls button[data-action="next"]').click()
    expect(page.locator("body")).to_have_attribute("data-page",str(step+1))


def verify_practice(browser,base,drills):
    """One click on a practice case shows the table's result; cases switch without a prompt, and a changed case reopens on the table's figures."""
    context=browser.new_context(locale="zh-CN",viewport={"width":1360,"height":900},reduced_motion="reduce")
    page=context.new_page()
    page.set_default_timeout(12000)
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.goto(base,wait_until="domcontentloaded")
    expect(page.locator("body")).to_have_attribute("data-page","0")
    # The opening page asks one question. Samples and practice cases wait behind one button.
    picker=page.locator("[data-role-starters]")
    for role in drills:
        expect(picker.locator(f'[data-role-id="{role["id"]}"]')).to_have_count(1)
    assert picker.get_attribute("open") is None
    expect(picker.locator(":scope > summary")).to_have_text("示例和练习题")
    expect(page.locator("[data-role-id]").first).to_be_hidden()
    assert page.locator("#work [data-role-id]").count()==picker.locator("[data-role-id]").count(),"every sample sits inside the one picker"
    expect(page.locator("#story-keys")).to_be_hidden()
    page.locator("#story").focus()
    expect(page.locator("#story-keys")).to_be_visible()

    def open_case(role):
        if page.locator("body").get_attribute("data-page")!="0":
            page.locator('#progress [data-step="0"]').click()
            expect(page.locator("body")).to_have_attribute("data-page","0")
        if picker.get_attribute("open") is None:
            picker.locator(":scope > summary").click()
        picker.locator(f'[data-role-id="{role["id"]}"]').click()
        expect(page.locator("body")).to_have_attribute("data-page","5")
        expect(page.locator("#work")).to_contain_text(role["shows"].split("，")[0].replace("恰好 ",""))
        expect(page.locator("#work")).to_contain_text(role["expect"])

    for role in drills:
        open_case(role)
    first=drills[0]
    open_case(first)
    page.locator('#progress [data-step="4"]').click()
    expect(page.locator("body")).to_have_attribute("data-page","4")
    page.locator('#work input[type="number"]').first.fill("600000")
    open_case(first)
    # The built-in check reruns the engine's reference cases on the page, and the report is one click away.
    check=page.locator("#work details.self-check-panel")
    expect(check.locator("summary")).to_have_text("内置校验：9 组算例全部通过")
    check.locator("summary").click()
    expect(check.locator("tbody tr")).to_have_count(9)
    expect(check).to_contain_text("不扣除 14.2857%，不达标；扣除后 33.3333%，达标")
    expect(check).to_contain_text("不能免")
    page.locator('#work [data-go="8"]').click()
    expect(page.locator("body")).to_have_attribute("data-page","8")
    expect(page.locator("#results")).to_contain_text("附件三　内置校验：9 组算例全部通过")
    assert not errors,errors
    context.close()


def verify_role(browser,base,role,proof,width):
    context=browser.new_context(locale="zh-CN",viewport={"width":width,"height":900},reduced_motion="reduce")
    page=context.new_page()
    page.set_default_timeout(12000)
    errors,packets=[],[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.on("request",lambda r: packets.append(r.post_data_json) if r.url.endswith("/api/draft") else None)
    page.goto(base,wait_until="domcontentloaded")
    picker=page.locator("[data-role-starters]")
    picker.locator(":scope > summary").click()
    role_button=picker.locator('[data-role-id="'+role['id']+'"]')
    expect(role_button).to_contain_text(role["role"])
    role_button.click()
    story=page.locator("#story")
    expect(story).to_have_value("模拟询单｜"+role["story"])
    assert not packets, "Selecting a role should only prepare the description."
    story.press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    cue=page.locator('[data-role-cue]')
    expect(cue).to_have_attribute('data-role-cue',role['id'])
    mainland = page.locator('[data-flow=mainland]')
    if mainland.get_attribute('aria-pressed') != 'true':
        mainland.click()
    more=page.locator('[data-triage-process=make]')
    if more.is_visible():
        more.click()
        expect(page.locator('[data-public=processDetail]')).to_be_visible()
    cue.locator('[data-role-company]').click()
    expect(page.locator('[data-public=company]')).to_have_value(role['company'])
    cue.locator('summary').click()
    assert cue.locator('a').first.get_attribute('href')==role['sources'][0]['url']
    advance(page,1)
    for step,k in enumerate(("imported","domestic","sale"),start=2):
        value=role["quotes"][k].get("value")
        box=page.locator('[data-value="'+k+'"]')
        if value is None:
            expect(box).to_have_value("")
            expect(cue.locator('[data-role-quote]')).to_have_count(0)
        else:
            cue.locator('[data-role-quote]').click()
            expect(box).to_have_value(str(value))
        advance(page,step)
    advance(page,5)
    pharma=role['id']=="pharma"
    selections=("yes","yes","unknown" if pharma else "no" if role['id']=="special-vehicle" else "yes","make","unknown" if pharma else "clear","unknown" if pharma else "bonded")
    # The six conditions share one page; each row shows this case's simulated answer while it is being answered.
    for name,value in zip(("legal","industry","filing","process","exceptions","regime"),selections):
        row=page.locator(f'[data-condition-row="{name}"]')
        # A process left open at page 2 is already recorded as "to be confirmed"; clicking the question makes it the row being answered.
        if row.get_attribute('data-current')!='true':row.locator('h3').click()
        expect(row).to_have_attribute('data-current','true')
        if role.get('conditions',{}).get(name):
            expect(row.locator('[data-role-row-note]')).to_be_visible()
        if row.locator(f'[data-answer="{value}"]').get_attribute('aria-pressed')!='true':row.locator(f'[data-answer="{value}"]').click()
        expect(row.locator(f'[data-answer="{value}"]')).to_have_attribute('aria-pressed','true')
        expect(page.locator('body')).to_have_attribute('data-page','6')
    advance(page,6)
    page.locator('details.quote-compare > summary').click()
    page.locator('[data-compare-mode]').select_option(role["cost"]["mode"])
    cue.locator('[data-role-quote]').click()
    for k in ("paid","extra","baseline"):
        if k in role['cost']:
            expect(page.locator('[data-value="'+k+'"]')).to_have_value(str(role["cost"][k]))
    advance(page,7)
    report=page.locator("#results")
    expect(report).to_contain_text("加工增值免关税")
    text=report.text_content()
    required={
        "chocolate":("44%","4,000 元","2.5%"),
        "pearl":("29.9%","1,000 元","未达到"),
        "pharma":("成本差额待算","进口料件","待补"),
        "special-vehicle":("40%","备案","0 元")
    }
    for fragment in required[role["id"]]:
        assert fragment in text,(role['id'],fragment,text[:2300])
    assert role['company'] in text and '模拟询单' in text
    verdict=report.locator('.concl-verdict').inner_text()
    if role['id'] in ('pearl','special-vehicle'):
        assert '当前填报条件下不适用' in verdict,verdict
    if role['id']=='pharma':
        assert '金额待补' in verdict,verdict
    # Inspect only this isolated browser's own new order. Never project simulation amounts into invoice facts.
    saved=page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16')).orders[0]")
    assert not saved.get('sale') and not saved['draftComposer']['dutyTrial'].get('extra')
    assert not any(m.get('amount') for m in saved['materials'] if m.get('voyageAggregate'))
    assert set(saved['voyage']['exampleKeys'].split(',')) >= {k for k in ('imported','domestic','sale') if 'value' in role['quotes'][k]}
    assert '虚构' in role['company']
    assert all(normalize('NFKC',packet.get('company',''))!=normalize('NFKC',role['company']) for packet in packets),packets
    expect(report).to_contain_text('只做测算练习，不构成报关或税务意见')
    expect(report).to_contain_text('本批事实来源')
    expect(report).to_contain_text('练习的公开取材')
    expect(report.locator('th',has_text='生产主体').locator('..')).not_to_contain_text(role['reportedCompany'])
    expect(report.locator('th',has_text='企业、产品与料件备案').locator('..')).to_contain_text('第七条')
    expect(report).to_contain_text('（模拟）')
    expect(cue.locator('summary')).to_be_visible()
    page.reload(wait_until="domcontentloaded")
    expect(cue).to_have_attribute('data-role-cue',role['id'])
    expect(report).to_contain_text(required[role['id']][0])
    assert not errors,errors
    if proof: page.screenshot(path=str(proof/(role["id"]+"-"+str(width)+".png")))
    result={"role":role["role"],"industry":role["industry"],"company":role["company"],"page":8,"width":width,"checks":list(required[role["id"]]),"judgment":verdict,"restored":True,"fictionalCompanyKeptLocal":True,"simulationValuesIsolated":True}
    context.close()
    return result


def protect_current(browser,base):
    context=browser.new_context(locale="zh-CN",reduced_motion="reduce")
    page=context.new_page()
    page.goto(base,wait_until="domcontentloaded")
    story=page.locator("#story")
    original="我想进口玻璃片，在海南加工成实验室观察窗，再卖到武汉。"
    story.fill(original)
    picker=page.locator("[data-role-starters]")
    picker.locator(":scope > summary").click()
    picker.locator("[data-role-id]").first.click()
    picker.get_by_role("button",name="保留当前描述").click()
    expect(story).to_have_value(original)
    story.press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    page.goto(base+"?cases=1",wait_until="domcontentloaded")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    page.get_by_role("button",name="继续这次测算",exact=True).click()
    expect(page.locator("[data-role-cue]")).to_have_count(0)
    page.locator('#controls [data-action=back]').click()
    expect(story).to_have_value(original)
    page.goto(base+"?cases=1",wait_until="domcontentloaded")
    expect(picker).to_have_attribute('open','')
    context.close()


def verify_own_order(browser,base,role):
    context=browser.new_context(locale="zh-CN",reduced_motion="reduce")
    page=context.new_page()
    page.goto(base,wait_until="domcontentloaded")
    story=page.locator("#story")
    story.fill(role["story"])
    story.press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    note=page.locator("[data-role-hint]")
    expect(note).to_have_attribute("data-role-hint",role["id"])
    expect(note).not_to_have_attribute("open","")
    note.locator("summary").click()
    expect(note).to_contain_text(role["customerHints"]["1"])
    assert note.locator("a").first.get_attribute("href")==role["sources"][0]["url"]
    expect(page.locator("[data-role-company],[data-role-cue]")).to_have_count(0)
    advance(page,1)
    expect(page.locator("[data-role-hint]")).to_have_attribute("data-role-hint",role["id"])
    expect(page.locator("[data-role-quote]")).to_have_count(0)
    expect(page.locator("[data-value=imported]")).to_have_value("")
    context.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument('url')
    parser.add_argument('--proof',type=Path)
    parser.add_argument('--width',action='append',type=int)
    args=parser.parse_args()
    if args.proof:args.proof.mkdir(exist_ok=True,parents=True)
    base=args.url.rstrip('/')+'/'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        page=browser.new_page()
        catalog=page.request.get(base+'industry-cases.json').json()['cases']
        page.close()
        drills=[r for r in catalog if r.get('kind')=='practice']
        catalog=[r for r in catalog if r.get('kind')!='practice']
        assert [r['code'] for r in drills]==['P1','P2','P3','P4']
        assert {r['industry'] for r in catalog}=={'高端食品加工','珠宝玉石','生物医药','高端装备制造'}
        verify_practice(browser,base,drills)
        reports=[]
        protect_current(browser,base)
        for role in catalog:
            verify_own_order(browser,base,role)
        for width in (args.width or [1360,390]):
            for role in catalog:
                item=verify_role(browser,base,role,args.proof,width)
                reports.append(item)
                print(json.dumps(item,ensure_ascii=False),flush=True)
        browser.close()
    if args.proof:(args.proof/'四种身份逐笔走到报告.json').write_text(json.dumps({'url':base,'cases':reports},ensure_ascii=False,indent=2),'utf8')

