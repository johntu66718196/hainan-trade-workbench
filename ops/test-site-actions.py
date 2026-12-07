"""Replay assistant search, writes and navigation. All API calls are kept offline."""
import argparse
import re
from playwright.sync_api import expect, sync_playwright


def run(browser,base,width):
    context=browser.new_context(viewport={"width":width,"height":845},reduced_motion="reduce")
    page=context.new_page()
    page.set_default_timeout(5500)
    errors,packets=[],[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def local(route):
        if not route.request.url.startswith(base+"/"):
            route.abort()
        elif route.request.url.endswith("/api/leads"):
            route.continue_()  # Local bundled procurement catalogue.
        elif "/api/" in route.request.url:
            if route.request.url.endswith("/api/assistant/turn"):
                packets.append(route.request.post_data)
            route.fulfill(status=503,json={"error":"测试离线"})
        else:
            route.continue_()
    page.route("**/*",local)
    chat=page.locator("#companion-question")
    answer=page.locator(".companion-answer").last
    def ask(q):
        if not page.locator("#companion-panel").is_visible():page.locator("[data-companion-toggle]").click()
        chat.fill(q);chat.press("Enter")
    def search(q):
        if not page.locator("#companion-panel").is_visible():page.locator("[data-companion-toggle]").click()
        if not page.locator("#assistant-site-tools").is_visible():page.locator("[data-site-toggle]").click()
        page.locator("#assistant-site-tools input[type=search]").fill(q)
    # The opening reminder is local to the film. Its controls keep their own actions.
    page.goto(base+"/")
    film=page.locator("#opening-film")
    expect(film).to_be_visible()
    x,y=width//2,280
    page.mouse.click(x,y,button="right")
    expect(film.locator(".opening-pilot")).to_be_hidden()
    page.keyboard.press("Escape")
    page.mouse.click(x,y)
    expect(film.locator(".opening-pilot")).to_be_visible()
    expect(film.locator(".opening-pilot")).to_contain_text("耐心看完哦，很快的！")
    expect(page.locator("#companion-panel")).to_be_hidden()
    expect(film.locator(".opening-pilot")).to_be_hidden(timeout=4500)
    page.locator("#opening-sound").click()
    expect(film.locator(".opening-pilot")).to_be_hidden()
    page.mouse.click(x,y)
    page.locator("#opening-skip").click()
    expect(film).to_be_hidden()
    page.locator("#opening-replay").click()
    expect(film.locator(".opening-pilot")).to_be_hidden()
    page.locator("#opening-skip").click()
    page.add_locator_handler(page.locator("#opening-skip"),lambda:page.locator("#opening-skip").click())
    page.goto(base+"/routes.html")
    ask("把内销成交价改为 120000")
    expect(answer).to_contain_text("120000")
    expect(page.locator("#sale")).to_have_value("120000")
    ask("把资金年利率改为 105")
    expect(answer).to_contain_text("核对数值")
    expect(page.locator("#fundRate")).not_to_have_value("105")
    ask("勾选料件在海南进口征税商品清单上")
    expect(page.locator("#onList")).to_be_checked()
    ask("取消勾选料件在海南进口征税商品清单上")
    expect(page.locator("#onList")).not_to_be_checked()
    search("一次性投入")
    item=page.locator(".site-action-row").filter(has=page.get_by_text("一次性投入",exact=True)).filter(has=page.get_by_role("button",name="填写",exact=True)).first
    item.get_by_role("button",name="填写",exact=True).click()
    page.get_by_label("填写一次性投入").fill("20000")
    page.locator("#assistant-site-tools").get_by_role("button",name="应用").click()
    expect(page.locator("#oneOff")).to_have_value("20000")
    ask("删除所有订单")
    expect(answer).to_contain_text("确认执行")
    assert not packets,packets
    search("生产企业")
    expect(page.locator("[data-site-results]")).to_contain_text("主测算")
    ask("打开我的测算")
    expect(page).to_have_url(re.compile("desk.html.*#orders"))
    search("查找不到的测试词条")
    expect(page.locator("[data-site-status]")).to_contain_text("没有匹配项")
    page.goto(base+"/?journey=new")
    page.locator("#story").fill("我们从国外进口阀体，在海南装成调节阀，销售去向尚未确定。")
    page.locator("#story").press("Enter")
    page.locator("[data-flow=mainland]").first.wait_for(state="attached")
    ask("把销售去向选为卖到内地")
    expect(page.locator("[data-flow=mainland]").first).to_have_attribute("aria-pressed","true")
    # Asking about an unvisited step must keep the page's eligibility guard.
    ask("定位本批测算报告")
    expect(page.locator("[data-site-status]")).to_contain_text("尚未解锁")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    page.goto(base+"/?lookup=1")
    page.locator("#tariff-lookup[open]").wait_for()
    ask("把商品名或商品编码改为 阀体")
    expect(page.locator('#tariff-lookup input[type=search]').first).to_have_value("阀体")
    page.goto(base+"/?classroom=1")
    page.locator("#tariff-classroom[open]").wait_for()
    assert page.locator('#tariff-classroom [data-site-toggle]').count()==1
    page.goto(base+"/?evolution=1")
    search("路线比较")
    expect(page.locator("[data-site-results]")).to_contain_text("路线比较")
    page.goto(base+"/desk.html#calc")
    form_tab=page.locator('[data-dview="form"]')
    if form_tab.is_visible():form_tab.click()
    page.locator("[data-act=addMat]").first.click()
    page.locator("[data-act=addMat]").first.click()
    rows=page.locator('[data-bind$=".name"]')
    expect(rows).to_have_count(2)
    ask("把料件/品项名称改为 测试件")
    expect(answer).to_contain_text("2 个匹配项")
    assert all(field.input_value()!="测试件" for field in rows.all())
    hits=page.locator(".site-action-row").filter(has=page.get_by_role("button",name="填入这一项"))
    expect(hits).to_have_count(2)
    hits.nth(1).get_by_role("button",name="填入这一项").click()
    expect(rows.nth(0)).not_to_have_value("测试件")
    expect(rows.nth(1)).to_have_value("测试件")
    page.reload()
    expect(rows.nth(1)).to_have_value("测试件")
    page.goto(base+"/?journey=new")
    lead=page.locator(".lead-board [data-lead-detail]").first
    lead.wait_for()
    lead_id=lead.get_attribute("data-lead-detail")
    page.goto(base+"/compare.html?lead="+lead_id)
    page.locator("#comparison-content").wait_for()
    search("看怎么算的")
    expect(page.locator("[data-site-results]")).to_contain_text("看怎么算的")
    assert not errors,errors
    context.close()
    print(width,"px search, direct edits, bounds, options, protected actions and navigation passed",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("base")
    url=parser.parse_args().base.rstrip("/")
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        for width in (1280,390):run(browser,url,width)
        browser.close()
