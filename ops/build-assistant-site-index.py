"""Refresh the static field directory from a clean browser and the bundled curriculum."""
import argparse
import json
from pathlib import Path
from urllib.parse import quote, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


# 这些使用说明只描述已经实现的入口。生成目录时不遍历任何真实工单。
SITE_GUIDES = [
    {
        "capability": "sale",
        "id": "routes",
        "title": "出口报价和毛利",
        "path": "本单出海路线 → 算报价和毛利",
        "keys": "出口毛利 算报价和毛利 客户还价 目标单价 保本单价 接单 报价能接吗",
        "tip": "用客户还价和本批成本算毛利，倒推达到目标要报多少。加工后出口和成品转运出口都能试。"
    },
    {
        "capability": "timing",
        "id": "routes",
        "title": "比较运费和交期",
        "path": "本单出海路线 → 比运费和交期",
        "keys": "比运费和交期 交货 验收日期 装运时间 路线费用 截止日期",
        "tip": "对照两条路线的费用和天数，按装运、签收或验收核对截止日。只到港的时效不能承诺到仓。"
    },
    {
        "capability": "funds",
        "id": "routes",
        "title": "出口垫资",
        "path": "出口报价结果 → 估算要垫多少钱",
        "keys": "周转资金 预付比例 首付款 垫付 资金缺口 估算要垫多少钱",
        "tip": "看收尾款前要垫多少，分开算首款能先用和不能另加的情况。已计入手头资金的首款不能再加。"
    },
    {
        "capability": "inquiry",
        "id": "story",
        "title": "向供应商询价",
        "path": "进口准备 → 先写供应商询价信",
        "keys": "供应商询价 询价草稿 询价信 采购问价 发询盘",
        "tip": "成品去向还没定，也能先按规格、数量和收货要求写询价信。中英文草稿由你核对后自行发送。"
    },
    {
        "capability": "purchase",
        "id": "story",
        "title": "两家供应商到厂比价",
        "path": "进口料件 → 询价或比较两家到厂报价",
        "keys": "采购比价 比两家报价 比较供应商 到厂成本 加急费 首笔货款",
        "tip": "按同一批货和收货点比较总价、验收日与首笔货款，还能试算加急是否划算。含费整价要拆清才能带入单据。"
    },
    {
        "capability": "exchange",
        "id": "routes",
        "title": "收汇和换汇试算",
        "path": "出口报价结果 → 查看计算明细和待补项 · 换汇试算",
        "keys": "汇率波动 汇兑损益 已换汇 结汇 毛利变化",
        "tip": "填好报价和全程成本后，分开算已确定和未确定汇率的部分，看手续费和汇率变化对毛利的影响。只做试算。"
    },
    {
        "capability": "balance",
        "id": "routes",
        "title": "核对出口实收和尾款",
        "path": "本单出海路线 → 准备对外回复",
        "keys": "核对实收 尾款对账 收款 逾期 应收 货款到账",
        "tip": "用实际成交额、到账记录和日期核对还欠多少，再准备回信。报价或拟付比例不能当作已到账。"
    },
    {
        "capability": "island",
        "id": "story",
        "title": "核对海南岛内销售",
        "path": "关税测算 → 销售去向 → 海南岛内销售",
        "keys": "海南销售 岛内交货 销售日期",
        "tip": "成品在海南岛内销售时，按销售日期核对适用范围。供应商送到海南工厂，不代表成品就在岛内销售。"
    }
]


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
        page.locator("[data-role-case=chocolate]").click()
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
    for guide in SITE_GUIDES:
        add(guide)
    output=list(entries.values())
    (ROOT/"assistant-site-index.json").write_text(json.dumps(output,ensure_ascii=False,indent=1)+"\n","utf-8")
    print("Indexed",len(output),"public fields, choices and learning questions")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("local_url")
    build(parser.parse_args().local_url.rstrip("/"))
