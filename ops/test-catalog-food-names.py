"""Exercise common-name tariff searches against a running catalogue on desktop and mobile."""
import argparse
import re
from playwright.sync_api import expect, sync_playwright


def verify(browser, site, width):
    page = browser.new_page(locale="zh-CN", viewport={"width": width, "height": 850})
    page.goto(site.rstrip("/") + "/?trade=1", wait_until="domcontentloaded")
    lookup = page.locator("[data-trade-lookup]")
    query = lookup.get_by_role("searchbox")
    result = lookup.locator("[data-trade-results]")
    lookup.get_by_role("combobox").select_option("export")
    query.fill("牛肉干")
    query.press("Enter")
    for code, condition in [("02102000", "干制"), ("16025090", "加工")]:
        row = result.locator("details").filter(has=page.locator("summary", has_text=code)).first
        heading = row.locator("summary").first
        expect(heading).to_contain_text(condition, timeout=20000)
        heading.click()
        expect(row.get_by_role("link", name="查看官方原文").first).to_have_attribute("href", re.compile(r"^https://.+[.]gov[.]cn/"))
        expect(row).not_to_contain_text("最惠国税率为")
        heading.click()
    lookup.get_by_role("combobox").select_option("import")
    query.fill("生牛肉")
    query.press("Enter")
    for code in ("02013000", "02023000"):
        expect(result.locator("summary").filter(has_text=code).first).to_be_visible(timeout=20000)
    assert lookup.evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
    page.close()
    print(f"{width}px: export jerky candidates and source links, imported raw beef candidates verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440, 390):
            verify(browser, args.url, width)
        browser.close()
