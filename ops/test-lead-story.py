"""招标“用我公司进行测算”：回到首页时，业务描述总是这条招标的信息。

    python ops/test-lead-story.py [--url http://127.0.0.1:8765/]
覆盖两种曾经带不进来的情况：描述被清空过；在首页把自己的业务写进了招标草稿。
"""
import argparse
import re
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright

LEAD = "sz-hw20326069"


def fresh(browser, base):
    context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN", reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(20000)
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)))
    for path in ("**/api/draft", "**/api/research", "**/api/assist", "**/api/assistant/turn", "**/api/company*", "**/api/filing*"):
        page.route(path, lambda r: r.fulfill(status=503, json={"error": "离线验收"}))
    return context, page


def skip_film(page):
    film = page.locator("#opening-film")
    try:
        film.wait_for(state="visible", timeout=3000)
    except Exception:
        return
    film.get_by_role("button", name="跳过开场").click()
    expect(film).to_be_hidden()


def use_company(page, base):
    """在招标路线页点“用我公司进行测算”。"""
    page.goto(urljoin(base, "compare.html?lead=" + LEAD))
    page.get_by_role("link", name="用我公司进行测算").or_(page.get_by_role("button", name="用我公司进行测算")).first.click()
    page.wait_for_url("**assessLead=" + LEAD + "**")
    story = page.locator("#story")
    expect(story).to_be_visible()
    return story


def run(base):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        errors = []

        # 1. 全新浏览器：带入招标描述，句尾没有重复的句号。
        context, page = fresh(browser, base)
        story = use_company(page, base)
        text = story.input_value()
        assert "水下设备" in text or "深圳市水务" in text, text
        assert "。。" not in text, text
        # 公告里已知的都替用户填好：卖到内地、实际交付地点；用户只补自己公司和报价。
        state = page.evaluate("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'))")
        assert state["flow"] == "mainland", state["flow"]
        page.locator('#controls button[type="submit"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
        expect(page.locator('[data-proc-company-field="destination"]')).to_have_value(re.compile("深圳"))
        expect(page.locator('[data-proc-company-field="bidder"]')).to_have_value("")
        errors += page.errors
        context.close()

        # 2. 描述被清空过：再点一次，重新按招标填上，不是空白。
        context, page = fresh(browser, base)
        story = use_company(page, base)
        story.fill("")
        story.press("Tab")
        page.wait_for_timeout(400)
        story = use_company(page, base)
        assert "深圳市水务" in story.input_value() or "水下设备" in story.input_value(), repr(story.input_value())
        errors += page.errors
        context.close()

        # 3. 带入招标后直接回普通首页，写自己的业务并开始：不再绑到这条招标上；再点招标，描述仍是招标的。
        context, page = fresh(browser, base)
        use_company(page, base)
        page.goto(base)
        skip_film(page)
        story = page.locator("#story")
        assert "深圳市水务" not in story.input_value(), "普通首页不再停在招标草稿里"
        own = "进口德国轴承钢，在海南锻造磨削成精密轴承，再卖到重庆"
        story.fill(own)
        page.locator('#controls button[type="submit"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
        state = page.evaluate("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'))")
        assert not state.get("assessLeadId"), state.get("assessLeadId")
        assert state["story"] == own
        story = use_company(page, base)
        assert "深圳市水务" in story.input_value() or "水下设备" in story.input_value(), story.input_value()
        assert own not in story.input_value()

        # 4. 招标模式里“算我自己的单”开一笔新的。
        shortcut = page.locator(".lead-own-shortcut").first
        expect(shortcut).to_have_attribute("href", "./?journey=new#story")
        errors += page.errors
        context.close()

        # 5. 从招标页“返回招标”：回到首页的招标面板，弹窗只按这次的地址打开一次。
        context, page = fresh(browser, base)
        page.goto(base)
        skip_film(page)
        page.locator("#story").fill("进口巴西大豆，在海南压榨精炼成大豆油，再卖到广西")
        page.locator('#controls button[type="submit"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
        page.goto(urljoin(base, "?bid=" + LEAD + "&view=home"))
        expect(page.locator("body")).to_have_attribute("data-page", "0")
        expect(page.locator(".lead-board")).to_be_visible()
        assert "bid=" not in page.url and "journey=1" in page.url, page.url
        # 刷新：不重播开场，招标面板还在。
        page.reload()
        page.wait_for_timeout(1500)
        expect(page.locator("#opening-film")).to_be_hidden()
        expect(page.locator(".lead-board")).to_be_visible()
        errors += page.errors
        context.close()

        assert not errors, errors
        browser.close()
    print("PASS 招标带入描述：全新、清空过、写过自己业务三种情况都带入招标信息；自己的业务不绑到招标；返回招标回到首页面板")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765/")
    run(parser.parse_args().url)
