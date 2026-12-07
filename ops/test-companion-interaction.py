"""Check that invitations follow the live form and use the same assistant on mobile and desktop."""
import argparse
import re
from playwright.sync_api import expect, sync_playwright


def exercise(browser, base, width):
    context = browser.new_context(viewport={"width": width, "height": 850}, reduced_motion="reduce",
                                  is_mobile=width < 760, has_touch=width < 760)
    page = context.new_page()
    faults, packets = [], []
    page.on("pageerror", lambda error: faults.append(str(error)))
    page.on("request", lambda req: packets.append(req.post_data) if req.url.endswith("/api/assistant/turn") else None)
    page.goto(base)
    skip = page.locator("#opening-skip")
    if skip.is_visible():
        skip.click()
    story = page.locator("#story")
    bubble = page.locator(".companion-invitation")
    chat = page.locator("#companion-question")
    story.click()
    expect(bubble).to_be_visible()
    expect(story).to_be_focused()
    expect(bubble).to_contain_text("加工")
    assert not packets, packets
    if width < 760:
        assert story.bounding_box()["y"] < page.locator(".lead-board").bounding_box()["y"]
    expect(bubble.locator("#companion-question")).to_be_visible()
    chat.fill("我们从境外进口阀体，在海南装配成调节阀，卖给广东工厂。")
    chat.press("Enter")
    expect(page.locator(".companion-turn")).to_have_count(1)
    expect(page.locator("body")).to_have_attribute("data-page","1")
    page.locator("[data-companion-toggle]").click()
    page.goto(base+"/routes.html")
    amount = page.locator("#sale")
    amount.click()
    expect(bubble).to_contain_text("不含增值税")
    expect(amount).to_be_focused()
    expect(bubble.locator("#companion-question")).to_be_visible()
    chat.fill("这里怎么填？")
    chat.press("Enter")
    expect(page.locator(".companion-answer").last).to_contain_text("不含增值税", timeout=20000)
    page.locator("[data-companion-toggle]").click()
    page.locator("#domestic").click()
    expect(bubble).to_contain_text("境内")
    bubble.get_by_text("暂停提示").click()
    amount.click()
    expect(bubble).to_be_hidden()
    page.reload()
    amount.click()
    expect(bubble).to_be_hidden()
    page.locator("[data-companion-toggle]").click()
    page.locator("[data-companion-toggle]").click()
    amount.click()
    expect(bubble).to_be_visible()
    page.goto(base+"/?journey=new")
    if skip.is_visible():
        skip.click()
    page.locator(".lead-board [data-lead-detail]").first.click()
    topic=page.locator("#lead-dialog .companion-invitation [data-topic]")
    expect(topic).to_have_text("看要求")
    with page.expect_response(lambda r: r.url.endswith("/api/assistant/turn")) as response:
        topic.click()
    result=response.value.json()
    assert response.value.ok and result["receipt"]["runId"]
    assert result["action"]=="procurement"
    expect(page.locator("#lead-dialog .companion-answer").last).not_to_be_empty()
    page.locator("[data-companion-toggle]").click()
    page.locator("[data-lead-close]").click()
    page.locator("[data-trade-launch]").click()
    expect(page.locator("#tariff-lookup .companion-invitation")).to_be_visible()
    page.keyboard.press("Escape")
    if page.locator("#tariff-lookup").is_visible():
        page.keyboard.press("Escape")
    page.locator("[data-classroom-launch]").click()
    expect(page.locator("#tariff-classroom .companion-invitation")).to_be_visible()
    page.goto(base+"/?journey=new")
    if skip.is_visible():
        skip.click()
    page.locator("[data-role-select]").click()
    page.locator("[data-role-case]").first.click()
    page.get_by_role("button",name="比较示例路线").click()
    expect(page).to_have_url(re.compile(r"/routes\.html\?order="))
    page.go_back()
    if skip.is_visible():
        skip.click()
    page.get_by_role("button",name="逐项核对示例关税").click()
    expect(page.locator("body")).to_have_attribute("data-page","1")
    assert not faults, faults
    context.close()
    print(f"{width}px: order entry, contextual reply, field focus and pause passed", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base")
    args = parser.parse_args()
    with sync_playwright() as driver:
        browser = driver.chromium.launch()
        for width in (1280, 390):
            exercise(browser, args.base.rstrip("/"), width)
        browser.close()
