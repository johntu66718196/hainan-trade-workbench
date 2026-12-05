"""Verify recovery from a failed homepage script request in a real, fresh browser."""

import argparse
import json
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def run(base_url):
    assert urlsplit(base_url).hostname == "127.0.0.1", (
        "Use the local candidate for fault injection"
    )
    base_url = base_url.rstrip("/") + "/"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        ctx = browser.new_context(
            locale="zh-CN", viewport={"width": 390, "height": 844}
        )
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base_url)
        page.locator("#story").fill("进口阀门零件，在海南组装并试压，再卖到内地。")
        page.locator("#story").press("Enter")
        expect(page.locator("body")).to_have_attribute("data-page", "1")
        page.locator("button[data-action=next]:visible").first.click()
        expect(page.locator("body")).to_have_attribute("data-page", "2")
        imported = page.locator('[data-value="imported"]').first
        imported.fill("45800")
        imported.blur()
        attempts = []

        def drop_first(route):
            attempts.append(route.request.url)
            if len(attempts) == 1:
                route.abort("failed")
            else:
                route.continue_()

        page.route("**/engine.js?*", drop_first)
        page.reload(wait_until="commit")
        expect(imported).to_have_value("45800", timeout=10000)
        expect(page.locator("body")).to_have_attribute("data-page", "2")
        assert len(attempts) == 2 and not errors, (attempts, errors)
        ctx.close()

        ctx = browser.new_context(
            locale="zh-CN", viewport={"width": 390, "height": 844}
        )
        page = ctx.new_page()
        attempts = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def keep_failing(route):
            attempts.append(route.request.url)
            route.abort("failed")

        page.route("**/engine.js?*", keep_failing)
        project_url = base_url + "?assessLead=sz-hw20326069#story"
        page.goto(project_url, wait_until="commit")
        retry = page.get_by_role("button", name="重新加载测算")
        expect(retry).to_be_visible(timeout=10000)
        for _ in range(2):
            page.wait_for_timeout(125)
            assert len(attempts) == 2, "Unexpected additional automatic navigation"
        assert page.url == project_url
        page.unroute("**/engine.js?*", keep_failing)
        retry.click()
        expect(page.locator("#story")).to_have_value(re.compile("格兰富|备件"))
        assert not errors, errors
        ctx.close()
        browser.close()
    print(
        json.dumps(
            {
                "transient": "recovered",
                "savedAmount": 45800,
                "savedStep": 2,
                "persistent": "one retry plus manual recovery",
                "projectPreserved": True,
                "uncaughtErrors": errors,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--url", required=True)
    run(cli.parse_args().url)
