"""Check repeated homepage reloads in the same visitor tab."""
import argparse
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright


def check(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", args=["--autoplay-policy=document-user-activation-required"]
        )
        page = browser.new_page(reduced_motion="no-preference")
        opening = page.locator("#opening-film")
        skip = page.get_by_role("button", name="跳过开场")
        page.goto(url, wait_until="domcontentloaded")
        expect(opening).to_be_visible()
        skip.click()
        expect(page.locator("#story")).to_be_visible()

        for finish in (False, True, False):
            page.reload(wait_until="domcontentloaded")
            assert page.evaluate("performance.getEntriesByType('navigation')[0].type") == "reload"
            expect(opening).to_be_visible()
            if finish:
                expect(opening).to_be_hidden(timeout=30000)
            else:
                skip.click()
            expect(page.locator("#story")).to_be_visible()

        page.goto(urljoin(url, "?journey=1"), wait_until="domcontentloaded")
        page.reload(wait_until="domcontentloaded")
        expect(opening).to_be_hidden()
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:18935/")
    check(parser.parse_args().url)
    print("Homepage refresh, natural finish, skip and journey deep link passed.")
