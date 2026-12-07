"""Browser smoke for the Pages URL. Never send order data to an online backend."""
import argparse
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser, base, width):
    context = browser.new_context(viewport={"width": width, "height": 844})
    page = context.new_page()
    outbound = []

    def guard(route):
        path = urlsplit(route.request.url).path
        if "/api/" in path or route.request.method not in {"GET", "HEAD"}:
            outbound.append((route.request.method, path))
            route.abort()
        else:
            route.continue_()

    page.route("**/*", guard)
    try:
        for entry in ("", "routes.html", "compare.html", "desk.html"):
            page.goto(base + "/" + entry, wait_until="domcontentloaded")
            banner = page.locator("#pages-mode")
            expect(banner).to_be_visible()
            link = banner.get_by_role("link", name="在线问答与实时查询")
            expect(link).to_have_attribute("href", "https://indusmind.ai/hainan-trade/")
            if not entry:
                film = page.locator("#opening-film")
                expect(film).to_be_visible()
                page.mouse.click(width // 2, 280)
                expect(film.locator(".opening-pilot")).to_contain_text("耐心看完哦，很快的！")
                page.locator("#opening-skip").click()
            assert page.evaluate("async () => (await fetch('api/assistant/turn',{method:'POST',body:'{}'})).status") == 503
        page.goto(base + "/routes.html")
        page.locator("[data-companion-toggle]").click()
        chat = page.locator("#companion-question")
        chat.fill("把内销成交价改为 120000")
        chat.press("Enter")
        expect(page.locator("#sale")).to_have_value("120000")
        assert not outbound, outbound
        print(f"{width}px: four Pages entries, introduction, full-site link, local edit and API isolation passed", flush=True)
    finally:
        context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base")
    base = parser.parse_args().base.rstrip("/")
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 390):
            check(browser, base, width)
        browser.close()
