"""Exercise V1.6.5 against a running site in isolated browser profiles, using synthetic costs."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright


def run(base, proof_dir=None, live=False):
    old_key = "hainan_trade_desk_v11"
    new_key = "hainan_trade_desk_v16"
    original = {
        "id":"cost-regression", "product":"测试阀门", "company":"验收样本",
        "businessDate":"2026-12-04", "sale":"1300000", "quantity":"1000", "destination":"宁波",
        "materials":[{"kind":"import","name":"测试阀芯","amount":"800000","rate":"10"}],
        "noDomestic":True, "checks":{}, "options":{}, "tasks":[], "history":[],
        "route":{"baseLabel":"现有上海工厂","useRates":False,"hRevenue":"1350000","baseRevenue":"1300000",
                 "hProcessing":"100000","baseProcessing":"100000","hLogistics":"10000","baseLogistics":"10000",
                 "hOther":"10000","baseOther":"10000","hDuty":"80000","baseDuty":"80000"},
    }
    prior = json.dumps({"active":original["id"],"orders":[original],"version":"1.1"},ensure_ascii=False)
    if proof_dir:
        proof_dir.mkdir(exist_ok=True,parents=True)
    records = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome",headless=True)
        page = browser.new_page(viewport={"width":1440,"height":940},locale="zh-CN")
        errors, posts = [], []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("request",lambda req: posts.append(req.url) if req.method=="POST" else None)
        page.goto(base+"desk.html#home")
        page.locator("#homeInquiry").wait_for()
        assert not page.locator("input[name=homeCompare]:checked").count()
        if proof_dir:
            page.screenshot(path=proof_dir/"首页.png")
        page.evaluate("([k,v])=>localStorage.setItem(k,v)",[old_key,prior])
        page.evaluate("(k)=>localStorage.removeItem(k)",new_key)
        page.reload()
        page.locator('a[href="#routes"]').first.click()
        outcome = page.locator(".cost-outcome").first
        def check(label, direction, amount, percent):
            expected = [str(amount),str(percent)]
            values = [s.splitlines()[0].strip().replace(",","").rstrip("%元").strip()
                      for s in outcome.locator(".cost-numbers strong").all_text_contents()]
            assert values==expected,(label,values,expected)
            assert direction in outcome.inner_text(),(label,outcome.inner_text())
            records[label] = outcome.inner_text()
        def change(field,amount):
            ctl=page.locator(f'[data-bind="route.{field}"]')
            ctl.fill(str(amount))
            ctl.press("Tab")
        check("同成本不同旧售价","持平",0,0)
        change("hProcessing",60000)
        check("整批下降","节省",40000,4)
        if proof_dir:
            page.screenshot(path=proof_dir/"整批成本下降.png")
        change("hProcessing",150000)
        check("整批上升","多花",50000,5)
        change("hLogistics","")
        assert "临界" in page.locator("#liveRoutes").inner_text()
        assert outcome.locator(".cost-numbers strong").first.inner_text().startswith("—")
        editor=page.locator("[data-cost-query]").first
        editor.fill("海南这批运费报价1.8万元")
        page.locator("[data-cost-preview]").first.click()
        assert page.locator('[data-bind="route.hLogistics"]').input_value()==""
        page.locator("[data-cost-apply]").first.click()
        check("运费报价经确认重算","多花",58000,5.8)
        assert not posts,posts
        page.locator('input[name=routeCompare][value=island]').check()
        assert "海南现行待遇" in page.locator("#liveRoutes").inner_text()
        page.locator('input[name=routeCompare][value=mainland]').check()
        check("切回原方案","多花",58000,5.8)
        page.reload()
        check("刷新后","多花",58000,5.8)
        assert page.evaluate("(k)=>localStorage.getItem(k)",old_key)==prior
        page.locator('[data-bind="route.useRates"]').check()
        change("baseMaterial",900000)
        assert outcome.locator("[data-cost-warning]").is_visible()
        assert outcome.locator(".cost-numbers strong").first.inner_text().startswith("—")
        page.locator('[data-bind="route.useRates"]').uncheck()
        check("料件另行计价并采用手工税额","节省",42000,3.82)
        page.set_viewport_size({"width":390,"height":844})
        page.goto(base+"desk.html#home")
        assert page.evaluate("document.documentElement.scrollWidth")<=390
        if proof_dir:
            page.screenshot(path=proof_dir/"手机首页.png")
            (proof_dir/"整批对照实测.json").write_text(json.dumps(records,ensure_ascii=False,indent=2),"utf-8")
        assert not errors,errors
        if live:
            inquiry=browser.new_page(locale="zh-CN")
            inquiry.goto(base+"desk.html#home")
            inquiry.locator("#homeScenario").fill("参照正大兴隆咖啡公开案例，目前在海南烘焙哥伦比亚咖啡生豆，拼配成熟豆销往北京，希望比较这批货申请享惠前后的成本。")
            inquiry.locator('input[name=homeCompare][value=island]').check()
            with inquiry.expect_response(lambda r:r.url==base+"api/draft",timeout=150000) as event:
                inquiry.locator("#homeInquiry button[type=submit]").click()
            payload=event.value.json()
            assert event.value.ok and payload.get("ok") and payload.get("mode") in ("live","partial"),payload.get("mode")
            inquiry.wait_for_function("""key => {
              const data=JSON.parse(localStorage.getItem(key));
              return data && data.orders.find(o=>o.id===data.active)?.orderDraft?.fields?.length>0;
            }""",arg=new_key,timeout=10000)
            mode=inquiry.evaluate("""key => {const s=JSON.parse(localStorage.getItem(key));
              return s.orders.find(o=>o.id===s.active).route.compareMode}""",new_key)
            assert mode=="island",mode
            summary={"mode":payload.get("mode"),"product":(payload.get("subject") or {}).get("product"),
                     "sourceCount":len(payload.get("sources") or []),"comparison":mode}
            assert "熟豆" in (summary["product"] or ""), summary
            assert summary["sourceCount"] > 0, summary
            if proof_dir:
                (proof_dir/"咖啡公开询单.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),"utf-8")
            print(json.dumps(summary,ensure_ascii=False))
        browser.close()
    print("PASS: fresh landing, legacy copy and rollback isolation, cost changes, missing freight, local-only correction, comparison switching, persistence, mobile.")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:18766/")
    parser.add_argument("--proof-dir",type=Path)
    parser.add_argument("--live",action="store_true",help="Run one public coffee inquiry against the configured AI service")
    args=parser.parse_args()
    run(args.url.rstrip("/")+"/",args.proof_dir,args.live)
