"""Read a field hint and follow it into the same assistant in each existing branch."""
from pathlib import Path
import re
import runpy

from playwright.sync_api import expect, sync_playwright


def check(browser, base, width):
    page = browser.new_page(locale="zh-CN", reduced_motion="reduce", viewport={"width": width, "height": 850})
    errors, course_requests = [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)))

    def guide(route):
        course_requests.append(route.request.post_data_json)
        route.fulfill(status=503, json={"ok": False, "providerStatus": "unavailable"})

    page.route("**/api/classroom/guide", guide)
    page.goto(base + "?trade=1")
    trade = page.locator("#tariff-lookup")
    expect(trade).to_be_visible()
    query, direction = trade.get_by_role("searchbox"), trade.get_by_role("combobox")
    query.fill("齿轮泵")
    direction.select_option("import")
    expect(trade.locator(".question-help-trigger")).to_have_count(2)
    for ordinal, heading, example in [(0, "商品名", "齿轮泵"), (1, "查询方向", "从德国买泵送到海南")]:
        trigger = trade.locator(".question-help-trigger").nth(ordinal)
        expect(trigger).to_have_accessible_name(re.compile(heading))
        trigger.click()
        panel = trade.locator(".question-help-pop")
        expect(panel).to_contain_text(example)
        expect(query).to_have_value("齿轮泵")
        expect(direction).to_have_value("import")
        if ordinal == 0:
            page.keyboard.press("Escape")
            expect(trade).to_be_visible()
            expect(trigger).to_be_focused()
        else:
            panel.get_by_role("button", name="问关税小助手").click()
            answer = trade.locator(".companion-turn").last
            expect(answer).to_contain_text("从境外买货进中国")
            expect(trade).to_be_visible()

    for path in ["?classroom=1&lesson=hs", "desk.html#calc"]:
        page.goto(base + path)
        course = page.locator("#tariff-classroom")
        if path.startswith("desk"):
            page.locator("[data-classroom-launch]:visible").click()
        expect(course).to_be_visible()
        question = course.locator(".question-help-heading .question-help-trigger")
        question.click()
        panel = course.locator(".question-help-pop")
        expect(panel).to_be_visible()
        expect(panel.locator(".question-help-example")).not_to_be_empty()
        page.keyboard.press("Escape")
        course.locator("[data-course-action=exercise]").click()
        expect(question).to_have_count(1)
        question.click()
        expect(panel).to_be_visible()
        expect(course.locator("[name=course-choice]:checked")).to_have_count(0)
        panel.get_by_role("button", name="问关税小助手").click()
        expect(course.locator(".companion-turn .companion-answer").last).to_be_visible()
        expect(course).to_be_visible()
        assert course_requests[-1]["phase"] == "practice"
        assert course_requests[-1]["action"] == "hint"
        assert "给我一点思路" in course_requests[-1]["question"]
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    local_site = runpy.run_path(str(Path(__file__).with_name("test-harness-coach.py")))["local_site"]
    with local_site(order_turns=True) as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440, 390):
            check(browser, base, width)
        browser.close()
    print("PASS scoped branch hints, live form values and current-dialog chat on desktop and mobile.")
