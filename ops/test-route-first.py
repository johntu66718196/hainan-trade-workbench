"""先比路线、再核关税：在干净的浏览器里按用户实操走一遍两条主线的来回。

    python ops/test-route-first.py --url http://127.0.0.1:8765/ [--proof-dir 截图目录]
"""
import re
import sys
from urllib.parse import parse_qs, urljoin, urlsplit
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from film import skip_opening  # noqa: E402
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from route_step_ui import reveal_route_field

STORY = "进口澳大利亚冻牛肉，在海南腌制烘烤成牛肉干，再卖到广东"
AMOUNTS = (("imported", "356000"), ("domestic", "0"), ("sale", "500000"), ("tariffRate", "12"),
           ("extraPerBatch", "8000"), ("oneOff", "300000"), ("batches", "24"), ("days", "45"),
           ("fundRate", "3.5"), ("vatRate", "9"))
ELIGIBLE = (("legal", "yes"), ("industry", "yes"), ("filing", "yes"), ("process", "make"),
            ("exceptions", "clear"), ("regime", "bonded"))


def context(browser):
    return browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN", reduced_motion="reduce")


def run(base, proof):
    shot = (lambda page, name: page.screenshot(path=proof / name, full_page=True)) if proof else (lambda *_: None)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = context(browser).new_page()
        page.set_default_timeout(15000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        page.goto(base, wait_until="domcontentloaded")

        skip_opening(page)
        expect(page.locator("nav.voyage-lines a")).to_have_text(["封关政策", "路线比较", "海南货运", "关税测算"])
        page.locator("#story").fill(STORY)
        page.locator('#controls [data-action="routes"]').click()
        page.wait_for_url("**/routes.html?order=*", timeout=30000)
        order_route = page.url
        reveal_route_field(page, "checks")
        expect(page.locator("#checks li b")).to_have_text(["待核"] * 6)
        for key, value in AMOUNTS:
            reveal_route_field(page, key).fill(value)
        expect(page.locator("#headline")).to_contain_text("少花")
        expect(page.locator("#follow")).to_contain_text("还有 6 项条件没核对")
        shot(page, "1-路线先出结果.png")

        page.locator("[data-route-check]").click()
        expect(page.locator("body")).to_have_attribute("data-page", "6", timeout=30000)
        page.locator("#progress button").nth(2).click()
        expect(page.locator('[data-value="imported"]')).to_have_value("356000")
        page.locator("#progress button").nth(4).click()
        expect(page.locator('[data-value="sale"]')).to_have_value("500000")
        page.locator("#progress button").nth(6).click()
        for key, value in ELIGIBLE:
            button = page.locator(f'button[data-condition="{key}"][data-answer="{value}"]')
            if not button.is_visible():
                reveal_condition(page, key)
            button.click()
            expect(button).to_have_attribute("aria-pressed", "true")
        for step in ("7", "8"):
            page.locator('button[data-action="next"]:visible').first.click()
            expect(page.locator("body")).to_have_attribute("data-page", step)
        # 正文可能在 pageshow 或打印前单独重绘，不能只核对页头导航。
        report_route = page.locator("#results .routes-more a")
        expect(report_route).to_have_js_property("href", order_route)
        page.reload(wait_until="load")
        skip_opening(page)
        expect(report_route).to_have_js_property("href", order_route)
        page.pdf(format="A4")
        expect(report_route).to_have_js_property("href", order_route)
        expect(page.locator('nav.voyage-lines a[href^="routes.html"]')).to_have_js_property("href", order_route)
        shot(page, "2-关税测算结论.png")

        page.locator('nav.voyage-lines a[href^="routes.html"]').click()
        page.wait_for_url("**/routes.html?order=*")
        reveal_route_field(page, "checks")
        expect(page.locator("#checks li b")).to_have_text(["符合"] * 6)
        expect(page.locator("#follow")).not_to_contain_text("没核对")
        # 在路线页改一个金额，回到主线只套用这一栏，而且只套用一次。
        reveal_route_field(page, "imported").fill("360000")
        page.locator("a[data-journey-link]").click()
        expect(page.locator("body")).to_have_attribute("data-page", "8")
        page.locator("#progress button").nth(2).click()
        expect(page.locator('[data-value="imported"]')).to_have_value("360000")
        page.locator('[data-value="imported"]').fill("370000")
        page.locator('[data-value="imported"]').press("Tab")
        page.reload()
        skip_opening(page)
        expect(page.locator('[data-value="imported"]')).to_have_value("370000")

        page.locator("#progress button").nth(6).click()
        if not page.locator('[data-condition-row="process"]').is_visible():
            reveal_condition(page, "process")
        page.locator('button[data-condition="process"][data-answer="pack"]').click()
        page.goto(base.rstrip("/") + "/routes.html")
        skip_opening(page)
        reveal_route_field(page, "checks")
        expect(page.locator('#checks li[data-state="no"]')).to_have_count(1)
        expect(page.locator("#imported")).to_have_value("370000")
        expect(page.locator("[data-route-check]")).to_have_text("回到关税测算修改条件 →")
        shot(page, "3-条件不符.png")

        direct = context(browser).new_page()
        direct.on("pageerror", lambda e: errors.append(str(e)))
        direct.goto(base, wait_until="domcontentloaded")
        skip_opening(direct)
        direct.locator("#story").fill("进口巴西咖啡生豆，在海南烘焙成咖啡熟豆，再卖到浙江")
        direct.locator('#controls [data-action="next"]').click()
        expect(direct.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
        # 新建后不等待另一次重绘。新标签不能依赖先前标签中的草稿。
        order = parse_qs(urlsplit(direct.url).query)["order"][0]
        route = direct.locator('nav.voyage-lines a[href^="routes.html"]')
        plain = urljoin(direct.url, "routes.html")
        linked = plain + "?order=" + order
        expect(route).to_have_js_property("href", linked)
        journey = direct.locator('nav.voyage-lines a[href*="journey"]')
        home = urljoin(direct.url, "./?journey=1")
        expect(journey).to_have_js_property("href", home + "&order=" + order)
        fresh = direct.context.new_page()
        fresh.goto(route.evaluate("a => a.href"), wait_until="load")
        expect(fresh.locator("a[data-journey-link]")).to_have_attribute("href", re.compile("order=" + re.escape(order)))
        fresh.close()
        direct.locator("#progress button").first.click()
        story = direct.locator("#story")
        accepted = story.input_value()
        story.fill(accepted + "，另询新方案")
        expect(route).to_have_js_property("href", plain + "?resume=draft")
        expect(journey).to_have_js_property("href", home + "&resume=draft")
        expect(direct.locator("#story-change")).to_be_visible()
        direct.locator("[data-undo-story]").click()
        expect(story).to_have_value(accepted)
        expect(route).to_have_js_property("href", linked)
        expect(journey).to_have_js_property("href", home + "&order=" + order)
        assert not errors, errors
        browser.close()
    print("PASS 先比路线 → 核对条件 → 结论 → 回到路线 → 改金额回主线 → 条件不符；直接核对照旧")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765/")
    parser.add_argument("--proof-dir", type=Path)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    run(args.url, args.proof_dir)
