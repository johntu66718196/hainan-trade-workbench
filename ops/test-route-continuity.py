"""Validate the public comparison page in the same tab as an active assessment."""
import argparse
from playwright.sync_api import expect, sync_playwright

from route_step_ui import reveal_route_field, route_example


def exercise(browser, base, width):
    context = browser.new_context(viewport={"width":width,"height":900}, reduced_motion="reduce")
    page = context.new_page()
    errors = []
    page.on("pageerror",lambda exc: errors.append(str(exc)))
    page.goto(base.rstrip("/") + "/?journey=new")
    release = page.locator("html").get_attribute("data-release")
    assert release
    page.locator("#story").fill("从境外进口轴承，在海南组装成工业泵，卖到内地。")
    page.locator("#story").press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    page.locator("button[data-action=next]:visible").first.click()
    expect(page.locator("body")).to_have_attribute("data-page","2")
    page.locator("[data-value=imported]").fill("12345")
    page.locator("[data-value=imported]").press("Tab")
    scope = page.evaluate("HainanCompanion.scope()")
    assert scope.startswith("order:")
    page.locator('nav.voyage-lines a[href^="routes.html"]').click()
    expect(page.locator("#imported")).to_have_value("12345")
    reveal_route_field(page, "oneOff")
    expect(page.locator("#oneOff")).to_have_value("300000")  # 成本假设先按常用假设填好
    # 条件读关税测算的答案：还没核对时 6 项都显示待核，并给出去核对的按钮。
    reveal_route_field(page, "checks")
    expect(page.locator("#checks li b")).to_have_text(["待核"] * 6)
    expect(page.locator("[data-route-check]")).to_be_visible()
    expect(page.locator("[data-release-brand]")).to_contain_text("V"+release)
    assert page.evaluate("HainanCompanion.scope()") == scope
    reveal_route_field(page, "domestic").fill("2500")
    expect(route_example(page, "clove")).to_have_text("示例 · 丁香油深加工")
    expect(page.locator("#imported")).to_have_value("400000")
    page.locator("[data-companion-toggle]").click()
    page.locator("#companion-question").fill("这两条路线差多少？")
    page.locator("[data-companion-send]").click()
    expect(page.locator(".companion-answer").last).to_contain_text(page.locator("#headline").inner_text())
    page.locator("[data-companion-toggle]").click()
    expect(route_example(page, "own")).to_have_text("我的这批货")
    expect(page.locator("#domestic")).to_have_value("2500")
    page.locator("[data-companion-toggle]").click()
    page.locator("#companion-question").fill("这笔账还缺哪些数字？")
    page.locator("[data-companion-send]").click()
    expect(page.locator(".companion-log")).to_contain_text("内销成交价",timeout=30000)
    page.locator("#resume-journey").click()
    expect(page.locator("body")).to_have_attribute("data-page","2")
    expect(page.locator("[data-value=imported]")).to_have_value("12345")
    if not page.locator("#companion-question").is_visible():
        page.locator("[data-companion-toggle]").click()
    expect(page.locator(".companion-log")).to_contain_text("这笔账还缺哪些数字")
    assert page.evaluate("HainanCompanion.scope()") == scope
    page.goto(base.rstrip("/") + "/?journey=new")
    page.locator('nav.voyage-lines a[href^="routes.html"]').click()
    expect(page.locator("#imported")).to_have_value("")
    expect(page.locator("#domestic")).to_have_value("")
    expect(page.locator("[data-companion-toggle]")).to_be_visible()
    assert page.evaluate("HainanCompanion.scope()") != scope
    assert not errors,errors
    context.close()
    print(f"PASS {width}px · amounts, examples, chat, return and new-assessment isolation",flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:8874/")
    opts = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in [1440,390]:
            exercise(browser,opts.url,width)
        browser.close()
