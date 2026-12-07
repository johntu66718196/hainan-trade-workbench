"""Refresh the static field directory from a clean browser and the bundled curriculum."""
import argparse
import json
from pathlib import Path
from urllib.parse import quote, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def build(base):
    if urlsplit(base).hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("Use a local development server")
    entries = {}
    def add(entry):
        if not entry["title"]:
            return
        entry = {k:v for k,v in entry.items() if v or (k=="step" and v==0)}
        key = (entry["id"],entry.get("step"),entry.get("lesson"),entry["title"],entry.get("path"))
        entries[key] = entry

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(reduced_motion="reduce")
        def offline(route):
            url = urlsplit(route.request.url)
            if url.netloc != urlsplit(base).netloc:
                route.abort()
            elif url.path == "/api/leads":
                # This endpoint reads the bundled public snapshot without contacting suppliers.
                route.continue_()
            elif "/api/" in url.path:
                route.fulfill(status=503,json={"error":"离线生成字段目录"})
            else:
                route.continue_()
        page.route("**/*",offline)
        page.add_locator_handler(page.locator("#opening-skip"), lambda:page.locator("#opening-skip").click())
        def capture(destination, section, step=None, project_view=None):
            page.wait_for_function("()=>typeof window.HainanCompanion?.pageFields==='function'")
            for row in page.evaluate("HainanCompanion.pageFields()"):
                path=" · ".join(filter(None,[section,row.pop("path","")]))
                add({**row,"id":destination,"path":section if project_view else path,"step":step,"projectView":project_view})
        page.goto(base+"/routes.html")
        capture("routes","路线比较")
        page.goto(base+"/?journey=new")
        page.locator("[data-role-select]").click()
        page.locator("[data-role-case=practice-p1]").click()
        capture("story","主测算",0)
        step_keys=["story","flow company product flowDate material origin publicSpec processDetail","imported","domestic supplierName supplierGoods","sale","threshold","conditions legal industry filing process exceptions regime","compareMode dutyMode rate paid extra baseline quoteCommonCost dutyAmount basis","result"]
        for entry in page.evaluate("HainanQuestionHelp.directory()"):
            step=next((i for i,keys in enumerate(step_keys) if entry["key"] in keys.split()),None)
            add({"id":"story","title":entry["question"],"tip":entry["tip"],"example":entry["example"],
                 "path":"主测算 · 填写说明","step":step})
        page.locator("#controls [data-action=next]").click()
        for step in range(1,9):
            page.wait_for_selector(f'body[data-page="{step}"]')
            capture("story","主测算 · 第"+str(step+1)+"页",step)
            if step in (2,3,4):
                for mode in ("unit","total"):
                    choice=page.locator('[data-document-mode="'+mode+'"]')
                    if choice.count() and choice.first.is_visible():
                        choice.first.click()
                        capture("story","主测算 · 第"+str(step+1)+"页 · 单据",step)
                direct=page.locator('[data-action=direct-cny]')
                if direct.count() and direct.first.is_visible():
                    direct.first.click()
            if step<8:
                page.locator('#controls [data-action=next]').click()
        for view in ("home","calc","routes","orders","ai","policy","world"):
            page.goto(base+"/desk.html#"+view)
            page.wait_for_function("document.readyState==='complete'")
            capture("desk:"+view, "专业台 · "+{"home":"测算摘要","calc":"加工增值","routes":"整批成本","orders":"我的测算","ai":"产品资料","policy":"政策依据","world":"新加坡转运"}[view])
        page.goto(base+"/?lookup=1")
        page.wait_for_selector("#tariff-lookup[open]")
        capture("trade","商品税则与监管")
        page.goto(base+"/?journey=new")
        notice=page.locator("[data-lead-detail]").first
        notice.wait_for()
        public_id=notice.get_attribute("data-lead-detail")
        for mode in ("quote","supply","route"):
            page.goto(base+"/?bid="+quote(public_id)+"&view="+mode)
            page.locator("#lead-dialog[open]").wait_for()
            capture("leads","采购项目 · "+{"quote":"毛利试算","supply":"厂家与物流","route":"费用明细"}[mode],project_view=mode)
        page.goto(base+"/compare.html?lead="+quote(public_id))
        page.locator("#comparison-content").wait_for()
        capture("compare","采购项目 · 两条送货路线")
        page.goto(base+"/?evolution=1")
        page.locator(".evo-shell").wait_for()
        capture("evolution","资料更新与复核")
        browser.close()
    course=json.loads((ROOT/"classroom-curriculum.json").read_text("utf-8-sig"))
    for lesson in course["lessons"]:
        for exercise in [lesson,*lesson.get("practice",[])]:
            add({"id":"classroom","lesson":lesson["id"],"title":exercise.get("question") or lesson["title"],
                 "path":"关税小课堂 · "+lesson["title"], "tip":exercise.get("hint",""),
                 "options":[o["text"] for o in exercise.get("options",[])]})
            for option in exercise.get("options",[]):
                add({"id":"classroom","lesson":lesson["id"],"title":option["text"],
                     "path":"课堂选项 · "+lesson["title"],"tip":option.get("feedback","")})
    output=list(entries.values())
    (ROOT/"assistant-site-index.json").write_text(json.dumps(output,ensure_ascii=False,indent=1)+"\n","utf-8")
    print("Indexed",len(output),"public fields, choices and learning questions")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("local_url")
    build(parser.parse_args().local_url.rstrip("/"))
