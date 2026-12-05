"""Check that the first answer reaches the product field, research and the saved order."""
import argparse

from playwright.sync_api import expect, sync_playwright


def run(url, live=False):
    cases = [
        ("进口光源模组，在海南加工成商用舞台灯，然后卖到苏州。", "商用舞台灯"),
        ("想在海南烘焙咖啡生豆，研磨成咖啡粉并灌装，再卖到北京。", "咖啡粉"),
        ("进口光源模组到海南，成品还没确定。", ""),
    ]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for index, (story, expected) in enumerate(cases):
            page = browser.new_page(locale="zh-CN", reduced_motion="reduce")
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            real = live and index == 0
            if not real:
                page.route("**/api/draft", lambda route: route.fulfill(status=503, json={"error":"离线测试"}))
            page.goto(url.rstrip('/') + '/?journey=1')
            story_box = page.locator("#story")
            story_box.fill(story)
            product = page.locator('[data-public="product"]')
            with page.expect_request(lambda req: req.url.endswith("/api/draft")) as sent:
                story_box.press("Enter")
                expect(product).to_have_value(expected)
            assert sent.value.post_data_json["product"] == expected
            if real:
                response = sent.value.response()
                assert response and response.ok, response and response.status
                assert response.json()["subject"]["product"] == expected
            else:
                page.reload()
                expect(product).to_have_value(expected)
                if expected:
                    product.fill("定制咖啡粉")
                    product.press("Tab")
                    page.locator('#controls [data-action="next"]').click()
                    page.locator('#controls [data-action="back"]').click()
                    page.reload()
                    expect(product).to_have_value("定制咖啡粉")
            assert not errors, errors
            print(f"{'online' if real else 'offline'}: {story} => {expected!r}")
            page.context.close()
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("--live", action="store_true", help="also check a real draft response for the first case")
    args = parser.parse_args()
    run(args.url, args.live)
