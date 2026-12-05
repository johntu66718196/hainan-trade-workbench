"""User-interface acceptance for the inquiry -> field assistant -> current batch flow.

Requires Playwright and installed Chrome. Default uses fixture public research responses.
Pass --live only when intentionally testing paid DeepSeek calls on a configured site.
"""
import argparse
import json
import runpy
from contextlib import nullcontext
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",help="Base URL of the workbench to test. By default, serve this checkout locally.")
    parser.add_argument("--live",action="store_true")
    parser.add_argument("--screenshots",type=Path)
    args=parser.parse_args()
    if args.screenshots: args.screenshots.mkdir(parents=True,exist_ok=True)
    local_site=runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site']
    target=args.url or ("http://127.0.0.1:8770/" if args.live else None)
    with (nullcontext(target) if target else local_site(order_turns=True)) as base, sync_playwright() as pw:
        root=base.rstrip("/")+"/"
        browser=pw.chromium.launch(channel="chrome",headless=True)
        page=browser.new_page(viewport={"width":1440,"height":930},locale="zh-CN")
        page.set_default_timeout(14000)
        posts=[]; errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.on("request",lambda r:posts.append((r.url,r.post_data)) if r.method=="POST" else None)
        if not args.live:
            fixture={"ok":True,"mode":"live","answer":"公开资料仅为线索，本批应补工艺单及备案记录。","sources":[{"title":"海关总署 2025 年第 158 号公告","url":"https://www.gov.cn/gongbao/2025/issue_12226/202508/content_7036967.html"}],"trace":{"queries":["工艺"],"bodiesRead":0}}
            def assistant_turn(route):
                kind=route.request.post_data_json['kind']
                route.fulfill(json={'ok':True,'action':'order' if kind=='resolve' else kind,'receipt':{'runId':'fixture'}})
            page.route('**/api/assistant/turn',assistant_turn)
            for endpoint in ("inquire","assist"):
                page.route("**/api/"+endpoint, lambda route:route.fulfill(json=fixture))

        page.goto(root+"desk.html#ai",wait_until="networkidle")
        page.locator("#askProduct").fill("椰子汁")
        page.locator("#askSpec").fill("榨汁、调配、灭菌后灌装")
        page.locator("#askQ").fill("在海南加工后销往内地，本单工序应提供哪些原始凭证？")
        with page.expect_response(lambda r:r.url==root+"api/inquire",timeout=110000) as event:
            page.locator("form#ask > .flow-actions button[type=submit]").click()
        result=event.value.json()
        assert event.value.ok and result["mode"] in ("live","partial")
        if result["mode"]=="live" and result.get("sources"):
            page.get_by_role("link",name="核对本单加工增值明细").click()
        else:
            expect(page.get_by_role("link",name="核对本单加工增值明细")).to_have_count(0)
            order_id=page.evaluate("new URL(location.href).searchParams.get('order')")
            assert order_id
            page.goto(root+"desk.html?order="+order_id+"#calc")

        panel=page.locator("#orderGuide");panel.wait_for()
        assert page.locator('[data-bind="product"]').input_value()=="椰子汁"
        assert page.locator('[data-bind="sale"]').input_value()==""
        assert "本单最近询单" in panel.inner_text()
        field=page.locator('[data-bind="sale"]');field.focus()
        public_count=len(posts)
        user_sentence="进口椰子10万元，境内包装2万元，整批内销价16万元"
        panel.locator('[data-ginput="draft"]').fill(user_sentence)
        panel.locator('[data-ga="local"]').click()
        panel.locator(".guide-sim").wait_for()
        assert "33.33%" in panel.locator(".guide-sim").inner_text()
        assert field.input_value()=="" and len(posts)==public_count
        if args.screenshots:
            page.screenshot(path=str(args.screenshots/"01-应用前预览.png"))
        panel.locator('[data-ga="apply"]').click()
        assert field.input_value()=="160000"
        assert "33.33%" in panel.locator("[data-guide-assess]").text_content(), panel.locator("[data-guide-assess]").text_content()
        assert page.locator('[data-bind="materials.0.amount"]').input_value()=="100000"
        assert page.locator('[data-bind="materials.1.amount"]').input_value()=="20000"
        assert len(posts)==public_count

        process=page.locator('[data-bind="checks.process"]')
        process.focus()
        actor=page.locator('#tariff-companion')
        actor.locator('[data-companion-toggle]').click()
        actor.locator('#companion-question').fill("我应该核对哪些生产记录才能判断这道工序？")
        with page.expect_response(lambda r:r.url==root+"api/assist",timeout=110000) as event:
            actor.locator('#companion-question').press('Enter')
        req=event.value.request.post_data_json; response=event.value.json()
        assert event.value.ok and set(req)<=set(("field","missing","product","spec","question","context")),req
        assert req["field"]=="checks.process" and "100000" not in json.dumps(req) and user_sentence not in str(req)
        assert response["mode"] in ("live","partial") and response.get("answer")
        print(json.dumps({"provider":"live" if args.live else "fixture","publicInquiry":result["mode"],"field":req["field"],"assistant":response["mode"],"trace":response.get("trace",{}),"materialIdeas":len(response.get("materialIdeas",[]))},ensure_ascii=False))
        page.reload(wait_until="networkidle")
        assert "33.33%" in panel.locator("[data-guide-assess]").text_content(), panel.locator("[data-guide-assess]").text_content()
        assert "本单最近询单" in panel.inner_text()
        assert process.input_value()=="unknown"
        process.select_option("no")
        assert "不符" in panel.locator("[data-guide-assess]").text_content(),panel.locator("[data-guide-assess]").text_content()
        if args.screenshots:
            page.screenshot(path=str(args.screenshots/"02-本票判断.png"))
        page.goto(root+"desk.html#orders",wait_until="networkidle")
        page.locator('[data-act="report"]').click()
        dialog=page.locator("dialog[open]")
        assert "本票进口关税判断" in dialog.inner_text() and "最近填表记录" in dialog.inner_text()
        dialog.evaluate("(d)=>d.close()")
        page.goto(root+"desk.html#calc",wait_until="networkidle")
        field.fill("170000");field.press("Tab")
        panel.locator('[data-ga="undo"]').click()
        assert field.input_value()=="170000" and page.locator('[data-bind="materials.0.amount"]').count()==0
        panel.locator('[data-ginput="draft"]').fill("本批从海南销往内地，本批进口料件全部是保税货物")
        panel.locator('[data-ga="local"]').click()
        panel.locator('[data-ga="apply"]').click()
        assert page.locator('[data-bind="checks.salesFlow"]').input_value()=="mainland"
        assert page.locator('[data-bind="checks.importRegime"]').input_value()=="bonded"
        page.set_viewport_size({"width":375,"height":812})
        page.locator("[data-guide-menu]").click()
        assert panel.locator('[data-ga="explain"]').is_visible()
        assert page.evaluate("document.documentElement.scrollWidth")==375
        if args.screenshots:page.screenshot(path=str(args.screenshots/"03-手机助手.png"))
        page.set_viewport_size({"width":1280,"height":850})
        page.goto(root+"desk.html#routes",wait_until="networkidle")
        expect(actor).to_have_attribute('data-scene','desk')
        actor.locator('[data-companion-toggle]').click()
        actor.locator('#companion-question').fill('这批货能省多少钱？')
        actor.locator('#companion-question').press('Enter')
        expect(actor.locator('.companion-turn .companion-answer').last).to_contain_text('先选择比较对象')
        old=actor.locator('.companion-log').inner_text()
        assert '省多少钱' in old and '哪些生产记录' in old
        actor.locator('[data-companion-toggle]').click()
        page.goto(root+"desk.html#orders",wait_until="networkidle")
        original=page.locator('#orderItems [data-order]').filter(has_text='椰子汁').first.get_attribute('data-order')
        page.locator('#page [data-act=new]').click()
        page.locator('#newName').fill('精密气体阀')
        page.locator('#newForm button[type=submit]').click()
        expect(actor.locator('.companion-scene')).to_contain_text('精密气体阀')
        actor.locator('[data-companion-toggle]').click()
        expect(actor.locator('.companion-turn')).to_have_count(0)
        actor.locator('#companion-question').fill('我们这单报价 298765 元，帮我看看？')
        before_private=len(posts)
        pre=len([r for r in posts if r[0].endswith('/api/assist')])
        actor.locator('#companion-question').press('Enter')
        expect(actor.locator('.companion-turn .companion-answer').last).to_contain_text('请回到「我的测算」填写')
        assert len([r for r in posts if r[0].endswith('/api/assist')])==pre
        assert all('298765' not in (body or '') for _,body in posts[before_private:])
        actor.locator('[data-companion-toggle]').click()
        page.goto(root+'desk.html#orders',wait_until="networkidle")
        page.locator('#orderItems [data-order="'+original+'"]').click()
        actor.locator('[data-companion-toggle]').click()
        expect(actor.locator('.companion-log')).to_contain_text('这批货能省多少钱')
        expect(actor.locator('.companion-log')).not_to_contain_text('298765')
        assert not errors,errors
        browser.close()
        print("PASS same-order handoff, preview, local privacy, field guidance, decision, persistence, report, safe undo, and mobile. Provider:", "live" if args.live else "fixture")


if __name__=="__main__":
    main()

