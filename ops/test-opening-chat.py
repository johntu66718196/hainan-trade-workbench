"""Verify the home chat and its textarea together, using a fresh browser profile."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(browser, url, width):
    page = browser.new_page(viewport={"width": width, "height": 844}, locale="zh-CN",
                            is_mobile=width < 500, has_touch=width < 500)
    page.goto(url.rstrip("/") + "/?journey=new")
    story = page.locator("#story")
    page.locator("[data-companion-toggle]").first.click()

    def ask(question, expected_story, text):
        field = page.locator("#companion-question")
        field.fill(question)
        field.press("Enter")
        turn = page.locator(".companion-question").get_by_text(question, exact=True)
        expect(turn).to_be_visible()
        answer = turn.locator("..").locator(".companion-answer")
        expect(answer).not_to_be_empty(timeout=21000)
        if text:
            expect(answer).to_contain_text(text)
        expect(story).to_have_value(expected_story)

    try:
        ask("这个示例和练习题能拿来做什么？", "", "模拟")
        ask("测算这笔业务，点开以后会发生什么？", "", "成本")
        ask("你能不能帮我填？", "", "货叫什么")
        page.route("**/api/assistant/turn", lambda r: r.fulfill(status=503, json={"ok":False}))
        ask("我想查德国压力表的进口要求", "", "")
        ask("帮我看看进口泵芯的税率", "", "")
        ask("这个案例里写的是锂电池，跟我司无关", "", "保留")
        ask("在海南加工，卖到广州", "在海南加工，卖到广州", "货叫什么")
        ask("精密压力传感器", "在海南加工，卖到广州。精密压力传感器", "直接核对能否免税")
        current = "在海南加工，卖到厦门。精密压力传感器"
        ask("把目的地改成厦门", current, "厦门")
        ask("如果进口陶瓷坯，在海南上釉，你能帮我填吗？", current, "实际")
        ask("能否帮我查工业阀门适用哪个税号？", current, "")
    finally:
        page.close()


def check_bound_draft(browser, url, width, project_index):
    page = browser.new_page(viewport={"width": width, "height": 844}, locale="zh-CN",
                            is_mobile=width < 500, has_touch=width < 500)
    try:
        page.goto(url.rstrip("/") + "/?journey=new")
        own = "我们准备在海南生产激光位移传感器，卖给广东的设备厂。"
        page.locator("#story").fill(own)
        page.locator(".lead-compare-link").nth(project_index).click()
        page.get_by_role("link", name="用我公司进行测算").click()
        story = page.locator("#story")
        expect(story).to_be_visible()
        initial = story.input_value()
        assert "采购" in initial and own not in initial
        user_text = initial + "\n我方已预约周二勘察现场。"
        story.fill(user_text)
        evidence = page.evaluate("""() => {
          const b=JSON.parse(localStorage.getItem('hainan_trade_desk_v16'));
          const o=b.orders.find(x=>x.id===b.active);
          return JSON.parse(o.openingDraft.procurement).lead;
        }""")
        page.route("**/api/assistant/turn", lambda r: r.fulfill(status=503, json={"ok":False}))
        page.locator("[data-companion-toggle]").first.click()
        for question, needle in [("示例和练习题做什么？","模拟生意"),("我能自己测吗？","新建"),("能不能帮我填？","怎样供货"),("请把目的地改成厦门","交付要求")]:
            field = page.locator("#companion-question")
            field.fill(question)
            field.press("Enter")
            turn=page.locator(".companion-question").get_by_text(question,exact=True).locator("..")
            expect(turn.locator(".companion-answer")).to_contain_text(needle,timeout=10000)
            expect(story).to_have_value(user_text)
        field.fill("帮我填，我们从厦门发货")
        field.press("Enter")
        expect(story).to_have_value(user_text + "\n我方补充：我们从厦门发货")
        page.reload()
        expect(story).to_have_value(user_text + "\n我方补充：我们从厦门发货")
        after = page.evaluate("""() => {
          const b=JSON.parse(localStorage.getItem('hainan_trade_desk_v16'));
          const o=b.orders.find(x=>x.id===b.active);
          return {lead:JSON.parse(o.openingDraft.procurement).lead,
                   parked:b.orders.filter(x=>x.id!==b.active).map(x=>x.openingDraft?.story)};
        }""")
        assert after["lead"] == evidence and own in after["parked"]
    finally:
        page.close()



def assistant_message(page, question, history):
    field = page.locator("#companion-question")
    if not field.is_visible():
        page.locator("[data-companion-toggle]").first.click()
    field.fill(question)
    field.press("Enter")
    turn = page.locator(".companion-turn").filter(has=page.get_by_text(question, exact=True)).last
    answer = turn.locator(".companion-answer")
    expect(answer).not_to_be_empty(timeout=75000)
    reply = answer.inner_text()
    history.append({"question":question, "answer":reply, "page":page.locator("body").get_attribute("data-page")})
    return reply


def guided_journey(browser, url, width, proof):
    import json
    import re
    from pathlib import Path
    from example_picker_ui import choose_case

    base = url.rstrip("/") + "/"
    mode = {"viewport":{"width":width, "height":844}, "locale":"zh-CN",
            "is_mobile":width < 500, "has_touch":width < 500, "reduced_motion":"reduce"}
    case = json.loads((Path(__file__).resolve().parents[1]/"industry-cases.json").read_text("utf-8"))["cases"][0]
    history, faults, private_posts = [], [], []

    def open_order(page):
        page.on("pageerror", lambda error: faults.append(str(error)))
        page.on("request", lambda r: private_posts.append(r.url) if r.method == "POST" and
                re.search(r"356[,.]?789|35[.]6789|777[,.]?314",r.post_data or "") else None)
        page.goto(base + "?journey=new",wait_until="domcontentloaded")
        expect(page.locator("#story")).to_be_visible()

    def ask(page, question):
        return assistant_message(page,question,history)

    def capture(page, label):
        if proof:
            proof.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=proof / f"引导填表-{width}-{label}.png")

    def turn_to(page, step):
        panel=page.locator("#companion-question")
        if width < 500 and panel.is_visible():
            page.locator("[data-companion-toggle]").first.click()
        page.locator(f'#progress [data-step="{step}"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", str(step))

    with browser.new_context(**mode) as context:
        page=context.new_page()
        open_order(page)
        product = "泵" if width > 500 else "工业露点变送器"
        question = ("我刚好是做泵的，假如把泵从海南卖到内地怎么样？" if width > 500
                    else f"我是做{product}的，如果在海南生产然后卖到内地，能省多少钱？")
        ask(page,question)
        expect(page.locator("#story")).to_have_value("")
        ask(page,"带我一步一步算")
        expect(page.locator("body")).to_have_attribute("data-page","1")
        expect(page.locator('[data-flow="mainland"]')).to_have_attribute("aria-pressed","true")
        expect(page.locator('[data-triage-process="make"]')).to_be_visible()
        ask(page,"你可以直接帮我填好吗？")
        expect(page.locator('[data-triage-process="make"]')).to_be_visible()
        ask(page,"每一百公斤毛料切削会损耗几公斤，这个比例你按实际帮我折算填上")
        expect(page.locator("body")).to_have_attribute("data-page","1")
        expect(page.locator('[data-triage-process="make"]')).to_be_visible()
        ask(page,"还有其他生产工序")
        expect(page.locator('[data-public="processDetail"]')).to_be_visible()
        ask(page,"工序是装配、调试并测试成品")
        # The visitor can skip company identification and enter a quote.
        if page.locator("body").get_attribute("data-page") == "1":
            if width < 500 and page.locator("#companion-question").is_visible():
                page.locator("[data-companion-toggle]").first.click()
            page.locator('#controls button[data-action="next"]:visible').first.click()
        expect(page.locator("body")).to_have_attribute("data-page","2")
        imported=page.locator('[data-value="imported"]').first
        expect(imported).to_have_value("")
        ask(page,"假如进口料件是5万元，怎么算？")
        expect(imported).to_have_value("")
        ask(page,"35.6789万元")
        expect(page.locator("body")).to_have_attribute("data-page","3")
        review=ask(page,"能核对已经填写的内容吗？")
        assert product in review and "356,789" in review and "最近问过" not in review,review
        expect(page.locator("body")).to_have_attribute("data-page","3")
        turn_to(page,2)
        expect(imported).to_have_value("356789")
        capture(page,"实填进口金额")
        imported.fill("777314")
        imported.press("Tab")
        ask(page,"这笔进口金额填在这里，对吗？")
        expect(imported).to_have_value("777314")
        turn_to(page,0)
        story=page.locator("#story").input_value()
        assert product in story and "海南" in story and "内地" in story, story
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#story")).to_have_value(story)
        capture(page,"回看业务")
    with browser.new_context(**mode) as context:
        page=context.new_page()
        open_order(page)
        page.route("**/api/assistant/turn", lambda r: r.fulfill(status=503, json={"ok":False}))
        ask(page,"我是海南一家加工厂，做的产品是航空级钛合金紧固件，成品销往内地市场，先帮我判断一下这种情况走什么政策最合适。")
        facts="原料钛合金棒材是从境外进口的，运到海南岛内加工成紧固件再卖到内地"
        ask(page,facts+"，你按加工增值这个路子帮我把信息填进去。")
        expect(page.locator("body")).to_have_attribute("data-page","1")
        review=ask(page,"最后帮我把已填的内容过一遍，重点核对增值率算得对不对，以及最后能不能享受免关税，别把栏目填串了。")
        assert all(item in review for item in (facts,"内销成品：航空级钛合金紧固件","进口料件：钛合金棒材","销售去向：卖到内地","增值率还缺")),review
        assert "最近问过" not in review and "还不能" in review,review
        expect(page.locator("body")).to_have_attribute("data-page","1")
    with browser.new_context(**mode) as context:
        page=context.new_page()
        open_order(page)
        reply=ask(page,"请直接帮我填好")
        expect(page.locator("body")).to_have_attribute("data-page","0")
        expect(page.locator("#story")).to_have_value("")
        assert not re.search(r"已(?:经)?(?:帮你)?(?:填好|写好|填入)",reply),reply
        ask(page,"我是做空气弹簧的，如果在海南生产然后卖到内地，能省多少钱？")
        expect(page.locator("#story")).to_have_value("")
    with browser.new_context(**mode) as context:
        page=context.new_page()
        open_order(page)
        choose_case(page,case)
        ask(page,"直接帮我填好")
        page_no=page.locator("body").get_attribute("data-page")
        if page_no == "0":
            expect(page.locator("#story")).to_have_value("模拟询单｜"+case["story"])
            page.locator('#controls [data-action="next"]').click()
        if page.locator("body").get_attribute("data-page") == "1":
            if width < 500 and page.locator("#companion-question").is_visible():
                page.locator("[data-companion-toggle]").first.click()
            page.locator('#controls [data-action="next"]').click()
        expect(page.locator('[data-value="imported"]').first).to_have_value(str(case["quotes"]["imported"]["value"]))
    with browser.new_context(**mode) as context:
        page=context.new_page()
        open_order(page)
        page.locator(".lead-compare-link").first.click()
        page.get_by_role("link",name="用我公司进行测算").click()
        story=page.locator("#story")
        expect(story).to_be_visible()
        existing=story.input_value()
        assert "采购" in existing
        ask(page,"我司生产陶瓷液位计，如果把陶瓷液位计从海南卖到内地，会怎么样？")
        expect(story).to_have_value(existing)
        ask(page,"带我一步步算")
        expect(story).to_have_value(existing)
        if width < 500 and page.locator("#companion-question").is_visible():
            page.locator("[data-companion-toggle]").first.click()
        page.get_by_role("link", name="新算一批货").click()
        expect(story).to_have_value("")
        answer=ask(page,"直接帮我填好")
        expect(story).to_have_value("")
        assert "陶瓷液位计" not in answer and "采购" not in answer, answer
    assert not faults, faults
    assert not private_posts, private_posts
    if proof:
        (proof/f"助手表单实测-{width}.json").write_text(json.dumps(history,ensure_ascii=False,indent=2), encoding="utf-8")
    print(f"{width}px: assistant applied the current product, route, process and real quote; no hypothetical, old-case or private-value leakage.",flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--guide-only", action="store_true")
    parser.add_argument("--width", type=int, choices=(390,1440))
    parser.add_argument("--proof-dir", type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        for width in ([args.width] if args.width else [1440, 390]):
            if not args.guide_only:
                check(browser, args.url, width)
                check_bound_draft(browser, args.url, width, 0 if width == 1440 else 1)
                print(f"{width}px: own order and bound tender draft passed, including offline UI questions.")
            guided_journey(browser, args.url, width, args.proof_dir)
        browser.close()
