"""Acceptance test for the whole-order draft. Start V1.4 server before running.
Public research is intercepted with synthetic fixtures. No AI billing or users' data.
"""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

def fixture(company="椰岛演示集团", product="椰汁"):
    return {"ok":True,"mode":"live","model":"test-fixture","checkedAt":"2026-12-04","researchRevision":"1.5.1",
            "summary":"核对椰汁成品、椰肉榨取和生产批次，再评估跨二线内销。",
            "subject":{"company":company,"product":product,"spec":"","destination":"内地"},
            "companyCandidates":[{"name":company+"有限公司","reason":"示例正文出现完整名称。","sourceIds":["S1"]}],
            "processes":[{"name":"椰肉榨取","reason":"核对工艺卡。","sourceIds":[]},{"name":"杀菌灌装","reason":"核对生产记录。","sourceIds":[]}],
            "materials":[{"name":"椰子","kind":"","reason":"核对本单采购单。","sourceIds":[]}],
            "flows":[{"name":"海南加工后销往内地","reason":"以销售合同核对。","sourceIds":[]}],
            "conditions":[{"name":"核对实际生产企业备案","reason":"取得本批备案资料。","sourceIds":[]}],
            "questions":["本批原料来源是哪一票？"],"scenarioFields":{"sale":None,"quantity":None,"tariffRate":None},
            "sources":[{"id":"S1","url":"https://www.customs.gov.cn/","title":"模拟取证页","detail":company+"有限公司是本测试的虚构主体。","level":"测试来源"}],
            "trace":{"queries":["test-fixture"],"bodiesRead":1,"citations":1}}
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:8765/")
    parser.add_argument("--screenshots",type=Path)
    args=parser.parse_args();base=args.url.rstrip("/")+"/"
    if args.screenshots:args.screenshots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome",headless=True)
        page=browser.new_page(viewport={"width":1440,"height":940},locale="zh-CN")
        page.set_default_timeout(10000)
        errors=[];calls=[];pending=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        def intercepted(route):
            calls.append(route.request.post_data_json)
            pending.append(route)
        page.route("**/api/draft",intercepted)
        def state(order_id=None):
            data=page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16'))")
            return next(o for o in data["orders"] if o["id"]==(order_id or data["active"]))
        def click(sel):page.locator(sel).first.click()
        def generation():
            with page.expect_request(lambda r:r.url==base+"api/draft"):click('[data-da="generate"]')
        def reply(res):
            assert pending
            pending.pop(0).fulfill(json=res)
            page.wait_for_function("!document.querySelector('[data-da=generate]')?.disabled")
        page.goto(base+"desk.html#home")
        click('[data-act="showDemo"]')
        page.goto(base+"#calc")
        host=page.locator("#orderGuide")
        host.wait_for()
        cols=page.locator(".calc-columns").bounding_box();right=host.bounding_box()
        assert right["width"]/cols["width"]>=0.48,(right,cols)
        if args.screenshots:page.screenshot(path=str(args.screenshots/"01-整单助手.png"))
        page.locator("[data-dtext]").fill("我是椰岛演示集团，进口椰子10万元，整批内销价16万元，在海南加工成椰汁后卖到内地。")
        generation()
        req=calls[-1]
        assert set(req)=={"company","product","spec","scenario","destination","businessDate"}
        assert req["product"]=="" and req["company"]=="" and "椰岛演示集团" in req["scenario"],req
        assert "16万" not in str(req) and "10万" not in str(req) and "机械密封" not in str(req)
        reply(fixture())
        page.locator("#draftMaterials [data-dfocus]").first.wait_for()
        actual=state();created_id=actual["id"];assert created_id!="v16-example"
        assert actual["demo"] is False and actual["sale"]=="" and not actual["materials"]
        assert actual["checks"]["enterprise"]=="unknown"
        assert "椰汁" in page.locator("#draftFormColumn").inner_text()
        assert "椰子" in page.locator("#draftMaterials").inner_text()
        assert "160000" in page.locator('[data-dfocus="sale"]').inner_text()
        assert "核对实际生产企业备案" in page.locator("#draftConditions").inner_text()
        assert "0 /" in page.locator(".draft-review-head").inner_text()
        assert "用户自述" in page.locator('[data-did="sale"] > summary').inner_text()
        assert "影响结论" in page.locator('[data-did="sale"] > summary').inner_text()
        assert page.locator('[data-dfocus="checks.filing"]').count()==1
        assert page.locator('[data-dfocus="measures.quota"]').count()==1
        flow=page.locator('[data-did="flow"]')
        flow.locator(":scope > summary").click()
        flow.locator("[data-dedit]").select_option("island")
        flow.locator('[data-daction="edit"]').click()
        assert "岛内销售" in page.locator(".draft-verdict h3").inner_text()
        click('[data-da="trial"]');assert "岛内销售" in page.locator("[data-trial-out]").inner_text()
        assert state()["checks"].get("salesFlow","unknown")=="unknown"
        click('[data-da="undo"]')
        d=page.locator('[data-did="spec"]');d.locator("summary").first.click()
        alt=d.locator('[data-dalt]');alt.select_option(index=1)
        d.locator('[data-daction="edit"]').click()
        assert next(f for f in state()["orderDraft"]["fields"] if f["id"]=="spec")["status"]=="chosen"
        assert not state().get("spec")
        d=page.locator('[data-did="spec"]');d.locator('[data-daction="pending"]').click()
        assert next(f for f in state()["orderDraft"]["fields"] if f["id"]=="spec")["status"]=="pending"
        click('[data-da="undo"]')
        assert next(f for f in state()["orderDraft"]["fields"] if f["id"]=="spec")["status"]=="chosen"
        company=page.locator('[data-did="company"]');company.locator("summary").first.click()
        company.locator(".draft-confirm summary").click()
        company.locator('[data-daction="confirm"]').click();assert not state()["company"]
        company.locator("[data-dverified]").check()
        company.locator("[data-devidence]").fill("演示工商登记对照件")
        company.locator('[data-daction="confirm"]').click()
        assert state()["company"].endswith("有限公司")
        assert not state()["materials"]
        click('[data-dleft="actual"]')
        page.locator('[data-bind="sale"]').fill("190000")
        click('[data-dtab="draft"]')
        page.locator('[data-dtext]').fill("核对榨汁工序的公开要求")
        generation();assert calls[-1]["company"].endswith("有限公司")
        page.locator('[data-bind="sale"]').fill("195000")
        reply(fixture(state()["company"]))
        assert state()["sale"]=="195000" and "期间" in state()["draftComposer"]["notice"]
        page.reload();click('[data-dtab="draft"]');click('[data-dleft="draft"]')
        assert "195000" in page.locator('[data-dfocus="sale"]').inner_text()
        assert state()["orderDraft"]["subject"]["product"]=="椰汁"
        generation()
        page.goto(base+"#orders");click('[data-order="v16-example"]');page.goto(base+"#calc")
        reply(fixture());assert state()["id"]=="v16-example" and not state().get("orderDraft")
        assert state(created_id)["product"]=="" and state(created_id)["sale"]=="195000"
        page.goto(base+"#orders");click('[data-order="'+created_id+'"]');page.goto(base+"#calc")
        if args.screenshots:page.screenshot(path=str(args.screenshots/"02-建议与实录.png"))
        page.set_viewport_size({"width":375,"height":812});page.reload()
        assert host.is_visible() and page.locator(".draft-verdict").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth")==375
        if args.screenshots:page.screenshot(path=str(args.screenshots/"03-手机整单助手.png"))
        click("[data-dview=form]");assert page.locator("#draftFormColumn").is_visible()
        click("[data-guide-menu]");assert host.is_visible()
        # An existing manual abbreviation never changes until replacement is specifically agreed.
        page.set_viewport_size({"width":1440,"height":940})
        page.goto(base+"desk.html#home");click('[data-act="new"]')
        page.locator("#newName").fill("椰汁");page.locator("#newCompany").fill("椰树集团")
        page.locator("#newQuestion").fill("核对椰汁生产工序与二线内销条件。")
        click("#newForm button")
        page.locator('[data-dtext]').fill("椰树集团进口椰子，在海南加工成椰汁，再卖到内地")
        generation();assert calls[-1]["company"]=="椰树集团"
        answer=fixture("椰树集团");answer.pop("researchRevision");answer["companyCandidates"][0]["name"]="椰树集团海南椰汁饮料有限公司"
        answer["sources"][0]["detail"]="合成测试正文：椰树集团海南椰汁饮料有限公司。"
        reply(answer);proj=page.locator('[data-dfocus=company]').first;proj.wait_for()
        assert "椰树集团海南椰汁饮料有限公司" in proj.inner_text()
        assert state()["company"]=="椰树集团"
        c=page.locator('[data-did=company]')
        c.locator("summary").first.click();c.locator(".draft-confirm summary").click()
        c.locator("[data-dverified]").check();c.locator("[data-devidence]").fill("合成登记资料")
        c.locator('[data-daction=confirm]').click();assert state()["company"]=="椰树集团"
        c.locator("[data-dreplace]").check();c.locator('[data-daction=confirm]').click()
        assert state()["company"]=="椰树集团海南椰汁饮料有限公司"
        # A reviewer deliberately keeps one field unknown. New advice may never replace that choice.
        suspension=page.locator('[data-did="measures.suspension"]')
        click('[data-dfocus="measures.suspension"]')
        suspension.locator('[data-daction="edit"]').click()
        old_order=state()
        reviewed=lambda row:next(f for f in row["orderDraft"]["fields"] if f["id"]=="measures.suspension")
        assert reviewed(old_order)["value"]=="unknown" and reviewed(old_order)["touched"]
        assert "这格沿用旧分析" not in page.locator('[data-dfocus="measures.suspension"]').inner_text()
        # The local upgrade action is available on the very field that prompted the question.
        assert page.locator('#draftWorkspace .draft-upgrade').is_visible()
        old_filing=page.locator('.draft-stale').filter(has=page.locator('[data-dfocus="checks.filing"]'))
        assert "这格沿用旧分析" in old_filing.inner_text()
        page.locator('[data-bind="businessDate"]').fill('2026-01-15')
        page.locator('[data-bind="businessDate"]').press('Tab')
        click('[data-dtab="draft"]')
        page.locator('[data-dtext]').fill("收件人是未公开经办人，本地备注 46888 元")
        old_snapshot=page.context.storage_state()
        # Reloading an old order starts the repeat lookup without clicking a button.
        with page.expect_request(lambda r:r.url==base+'api/draft'):
            page.reload(wait_until='domcontentloaded')
        assert '未公开经办人' not in str(calls[-1]) and '46888' not in str(calls[-1])
        assert calls[-1].get('businessDate')=='2026-01-15'
        assert calls[-1]['company']=='椰树集团' and calls[-1]['product']=='椰汁' and not calls[-1]['destination']
        assert old_filing.get_by_role('button',name='正在更新本单建议…').is_disabled()
        assert page.locator('[data-da="upgrade"]').is_disabled()
        updated=fixture(state()["company"])
        updated['researchRevision']='1.6.1'
        updated['assessments']=[
            {'path':'checks.filing','value':'unknown','guidance':{'kind':'order_choice','headline':'查这批椰汁是否列在备案范围','question':'这批椰汁、椰子和榨取工序都在备案表中吗？','choices':[{'value':'yes','label':'三项均覆盖'},{'value':'no','label':'有一项未备案'}]}},
            {'path':'measures.suspension','value':'unknown','guidance':{'kind':'inference','headline':'新出现的措施线索','scenarioValue':'applies'}},
            {'path':'measures.quota','value':'unknown','guidance':{'kind':'scoped_no_match','headline':'候选税号未列入 2026 配额表','question':'本批归类和候选号列一致吗？','choices':[]}}
        ]
        updated['classificationCandidates']=[{'goods':'椰子','role':'import','code':'08011200','label':'测试候选','quotaAnswer':'候选税号未列入本表'}]
        reply(updated)
        assert page.locator('#draftWorkspace .draft-upgrade').count()==0
        assert page.locator('.draft-stale').count()==0 and state()["id"]==old_order["id"]
        assert reviewed(state())["value"]=="unknown" and reviewed(state())["status"]=="chosen"
        assert "人工保留待查" in page.locator('[data-dfocus="measures.suspension"]').inner_text()
        assert "新出现的措施线索" in page.locator('.draft-projection').filter(has=page.locator('[data-dfocus="measures.suspension"]')).inner_text()
        ctx=browser.new_context(storage_state=old_snapshot)
        failed=ctx.new_page();attempts=[]
        def offline(route):
            attempts.append(route.request.post_data_json)
            route.fulfill(status=503,json={'error':'离线模拟'})
        failed.route('**/api/draft',offline)
        failed.goto(base+'#calc')
        failed.locator('.draft-note').filter(has_text='离线模拟').wait_for()
        assert len(attempts)==1
        failed.reload()
        retry=failed.locator('.draft-stale').filter(has=failed.locator('[data-dfocus="checks.filing"]')).get_by_role('button',name='更新本单建议')
        retry.wait_for();assert retry.is_enabled() and len(attempts)==1
        with failed.expect_request(lambda r:r.url==base+'api/draft'):retry.click()
        assert len(attempts)==2
        ctx.close()
        # V1.6 kept research revision 1.5.1. Only unfinished product extraction needs a repeat lookup.
        from copy import deepcopy
        sentence="在海南烘焙哥伦比亚咖啡生豆，拼配成熟豆销往北京。"
        for case in ('missing', 'known', 'reviewed', 'no-public-input', 'current'):
            snapshot=deepcopy(page.context.storage_state())
            saved=next(item for site in snapshot['origins'] for item in site['localStorage'] if item['name'].startswith('hainan_trade_desk_') and json.loads(item['value']).get('active')==state()['id'])
            book=json.loads(saved['value'])
            item=next(o for o in book['orders'] if o['id']==book['active'])
            d=item['orderDraft']
            item['product']=d['subject']['product']='椰汁' if case=='known' else ''
            d['researchRevision']='1.6.1' if case=='current' else '1.5.1'
            d['publicInput'].update(product='',scenario='' if case=='no-public-input' else sentence)
            prod=next(f for f in d['fields'] if f['id']=='product')
            prod['touched']=case=='reviewed'
            prod.pop('confirmation',None)
            item['draftComposer'].pop('publicRecheck',None)
            saved['value']=json.dumps(book,ensure_ascii=False)
            isolated=browser.new_context(storage_state=snapshot)
            tab=isolated.new_page()
            sent=[]
            def recover(route):
                sent.append(route.request.post_data_json)
                repair=fixture(product='熟豆')
                repair['researchRevision']='1.6.1'
                route.fulfill(json=repair)
            tab.route('**/api/draft',recover)
            tab.goto(base+'#calc')
            tab.locator('#draftWorkspace').wait_for()
            if case=='missing':
                tab.wait_for_function("""k=>{const b=JSON.parse(localStorage.getItem(k));return b.orders.find(o=>o.id===b.active).orderDraft.subject.product==='熟豆'}""",arg=saved['name'])
                assert sent[0]['scenario']==sentence.replace('，',',').rstrip('。') and not sent[0]['product'],sent
                retained=tab.evaluate("""k=>{const b=JSON.parse(localStorage.getItem(k));return b.orders.find(o=>o.id===b.active).orderDraft.fields.find(f=>f.id==='company')}""",saved['name'])
                assert retained['confirmation']['proof']=='合成登记资料'
                tab.reload()
                tab.locator('#draftWorkspace').wait_for()
                assert len(sent)==1
            else:
                assert not sent,(case,sent)
            isolated.close()
        assert state()["orderDraft"]["analysisVersion"]=="1.5" and state()["company"]=="椰树集团海南椰汁饮料有限公司"
        firm=next(f for f in state()["orderDraft"]["fields"] if f['id']=='company')
        assert firm['confirmation']['verified'] and firm['confirmation']['proof']=='合成登记资料'
        assert "候选税号未列入 2026 配额表" in page.locator('[data-dfocus="measures.quota"]').inner_text()
        if args.screenshots:
            page.locator('[data-dfocus="checks.filing"]').scroll_into_view_if_needed()
            page.screenshot(path=str(args.screenshots/"04-原单更新后逐格建议.png"))
        click('[data-djump="checks.filing"]')
        filing=page.locator('[data-did="checks.filing"]')
        assert filing.locator('[data-dpick][aria-pressed=true]').count()==0
        filing.get_by_role('button',name='有一项未备案').click()
        assert '不适用' in filing.locator('[data-pick-out]').inner_text()
        assert state()['checks']['filing']=='unknown'
        click('[data-da="trial"]')
        assert '如果其余条件全部满足' in page.locator('[data-trial-out]').inner_text()
        assert '不能据此预计免税' in page.locator('[data-trial-out]').inner_text()
        if args.screenshots:
            page.locator('[data-trial-out]').scroll_into_view_if_needed()
            page.screenshot(path=str(args.screenshots/"05-未备案情景.png"))
        # A region cannot substitute for a specific origin. Bind the response to precisely one good.
        origin_form=page.locator('[data-originform]');country=origin_form.locator('[name=country]')
        assert origin_form.locator('[name=goods]').input_value()=='椰子'
        country.fill('东南亚');origin_form.locator('button[type=submit]').click()
        assert '具体国家或地区' in origin_form.inner_text()
        country.fill('越南')
        with page.expect_request(lambda r:r.url==base+'api/draft'):origin_form.locator('button[type=submit]').click()
        assert calls[-1]['originFacts']==[{'goods':'椰子','country':'越南'}]
        from datetime import datetime,timezone
        from copy import deepcopy
        enriched=deepcopy(updated)
        enriched['classificationCandidates'].append({'goods':'果汁浓浆','role':'import','code':'20098919','label':'测试候选'})
        now=datetime.now(timezone.utc).isoformat()
        enriched['sources'].append({'id':'M-test','title':'对该进口品项征收措施（夹具）','url':'https://www.mofcom.gov.cn/fixture','detail':'仅适用已确认原产国家的特定货物','level':'本次取得官方公告正文','freshness':'live','checkedAt':now})
        enriched['assessments'].append({'path':'measures.remedy','value':'unknown','guidance':{'kind':'public_hit','headline':'某类规格匹配一条公告','scenarioValue':'applies','sourceIds':['M-test']},
          'scopeEvidence':{'scopeMatch':True,'goods':'椰子','origin':'越南','title':'合成公告范围','reason':'该公告涉及指定规格。','sourceDigest':'fixture-digest','businessDate':state()['businessDate'],'sourceIds':['M-test']}})
        reply(enriched)
        assert '暂不能' in page.locator('.draft-verdict h3').inner_text()
        scope=page.locator('.draft-scope-alert')
        scope.locator('summary').click()
        check=scope.locator('form')
        check.locator('[name=hs]').fill('08011200');check.locator('[name=origin]').fill('越南')
        check.locator('[name=proof]').fill('货物归类意见第二页');check.locator('[name=note]').fill('本批品种和规格不在该公告列出的品项范围内。')
        check.locator('[name=confirmed]').check();check.locator('[type=submit]').click()
        scope.get_by_text('本批已有范围复核记录',exact=True).wait_for()
        origin_form.locator('[name=goods]').select_option('果汁浓浆')
        assert origin_form.locator('[name=country]').input_value()==''
        origin_form.locator('[name=country]').fill('泰国')
        with page.expect_request(lambda r:r.url==base+'api/draft'):origin_form.locator('button[type=submit]').click()
        assert calls[-1]['originFacts']==[{'goods':'椰子','country':'越南'},{'goods':'果汁浓浆','country':'泰国'}]
        reply(updated)
        assert state()['orderDraft']['evidenceConflicts'][0]['carried']
        assert '暂不能' in page.locator('.draft-verdict h3').inner_text()
        page.route("**/api/policies",lambda rt:rt.fulfill(json={"ok":True,"ruleStatus":"正式规则版本冻结，变动待复核","sources":[],"monitor":{"ruleEvidence":{"status":"changed","detail":"核心附件出现变化"},"intervalHours":24,"latestRun":{"status":"partial","finishedAt":"2026-12-01T10:00:00Z","attempted":4,"succeeded":3,"failed":1},"lastCompleteAt":"2026-11-28T09:00:00Z","groups":[{"label":"政府附件","total":4,"verified":2,"stale":1,"failed":1,"pending":0,"portals":0}],"rateCoverage":"导航入口并未逐税号核实"}}))
        page.route("**/api/policies/quota?**",lambda rt:rt.fulfill(json={"ok":True,"status":"listed","answer":"已列入年度关税配额表，仍需匹配归类及其他措施。","source":{"url":"https://www.gov.cn/","title":"测试年度表"},"checkedAt":"2026-12-01T10:00:00Z"}))
        page.goto(base+"#policy");click('[data-act="refreshPolicy"]')
        page.wait_for_function("document.body.innerText.includes('部分来源失败')")
        assert "核实 2 / 4" in page.locator("#page").inner_text()
        assert "导航入口并未逐税号核实" in page.locator("#page").inner_text()
        form=page.locator("#quotaLookup");form.locator("[name=hs]").fill("10019900")
        form.locator("[type=date]").fill("2026-11-03");form.locator("button").click()
        form.get_by_text("在本表列明",exact=True).wait_for()
        page.goto(base+"#orders");click('[data-order="v16-example"]');page.goto(base+"#calc")
        page.locator('[data-bind="materials.0.hs"]').fill("10019900")
        page.locator('[data-bind="materials.0.hs"]').press('Tab')
        page.wait_for_function("document.querySelector('[data-line-result]').textContent.includes('附件列明')")
        assert state()["materials"][0]["quotaLookup"]["status"]=="listed"
        page.locator('[data-bind="materials.0.hs"]').fill("10029900")
        assert "重新核查" in page.locator('[data-line-result]').first.inner_text()
        page.locator('[data-bind="sale"]').fill("150000")
        click('[data-dtab="draft"]')
        assert "依旧版条文试算" in page.locator(".draft-verdict").inner_text()
        sim=page.locator(".risk-case").filter(has=page.locator("[data-risk-sim]")).first
        sim.locator("summary").click();sim.locator("[data-risk-sim]").first.click()
        assert "30%" in sim.locator("[data-sim-result]").inner_text()
        # Material/quote and policy lookups can refresh the same panel after the user runs a simulation.
        page.locator('[data-bind="sale"]').dispatch_event("input")
        assert "30%" in sim.locator("[data-sim-result]").inner_text()
        assert state()["sale"]=="150000"
        assert len(calls)==7 and not errors,(calls,errors)
        print("PASS: wide assistant, demo isolation, local money, projected form, expert review, sources, undo, written-value conflicts, in-flight order changes, refresh and mobile.")
        browser.close()
if __name__=="__main__":
    main()

