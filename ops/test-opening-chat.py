"""Verify the home chat and its textarea together, using a fresh browser profile."""
import argparse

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
        ask("精密压力传感器", "在海南加工，卖到广州。精密压力传感器", "测算这笔业务")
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        for i,width in enumerate([1440, 390]):
            check(browser, args.url, width)
            check_bound_draft(browser, args.url, width, i)
            print(f"{width}px: own order and bound tender draft passed, including offline UI questions.")
        browser.close()
