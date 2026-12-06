"""关税小助手的本单问答：本单问题用本机的本单数字回答，岔开话题后能回来，一句话改数直接生效。

意图由模型判断：用一个假的问答接口模拟模型（问沉香答沉香，问本单就返回 order），检查浏览器接住判断后用本单数字回答。不花模型额度。
    python ops/test-assistant-order.py --url http://127.0.0.1:8765/
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from film import skip_opening  # noqa: E402
import argparse
import json

from playwright.sync_api import expect, sync_playwright

SIDE = "海南出口沉香从贸易到物流全路径流程"


def run(base):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN", reduced_motion="reduce")
        page = context.new_page()
        page.set_default_timeout(20000)
        turns, posts, errors = [], [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: posts.append(r.post_data or "") if r.method == "POST" else None)

        def fake(route):
            body = route.request.post_data_json or {}
            turns.append(body)
            if body.get("kind") == "resolve":
                if "沉香" in body.get("question", ""):
                    return route.fulfill(json={"ok": True, "action": "public", "topic": "沉香出口", "answer": "沉香出口先核对物种和目的地要求。",
                                               "source": "公开咨询", "links": [], "receipt": {"runId": "fake"}})
                # 模型判断这是在问本单：服务器只回“order”，数字由浏览器用本单数据回答。
                return route.fulfill(json={"ok": True, "action": "order", "topic": "", "links": [], "receipt": {"runId": "fake"}})
            return route.fulfill(json={"ok": True, "action": body.get("kind", "local"), "receipt": {"runId": "fake"}})

        page.route("**/api/assistant/turn", fake)
        page.route("**/api/assist", lambda r: r.fulfill(json={"ok": True, "mode": "partial", "answer": "已按本栏核对填法。"}))
        page.route("**/api/draft", lambda r: r.fulfill(status=503, json={"error": "离线验收"}))
        page.goto(base, wait_until="domcontentloaded")
        skip_opening(page)
        def ask(question):
            field = page.locator("#companion-question")
            if not field.is_visible():
                page.locator("[data-companion-toggle]").first.click()
            before = len(turns)
            count = page.locator(".companion-turn").count()
            field.fill(question)
            field.press("Enter")
            page.wait_for_function("n => document.querySelectorAll('.companion-turn').length > n && "
                                   "!document.querySelector('.companion-turn:last-child .companion-source').innerText.includes('正在') && "
                                   "document.querySelector('.companion-turn:last-child .companion-answer').innerText.trim()", arg=count)
            sent = turns[before:]
            return page.locator(".companion-turn .companion-answer").last.inner_text(), [t.get("kind") for t in sent], sent

        page.locator("#story").fill("进口活性炭原料，在海南加工成活性炭滤芯后卖往内地")
        page.locator('#controls [data-action="next"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1")
        mainland = page.locator("[data-flow=mainland]")
        if mainland.count() and mainland.get_attribute("aria-pressed") != "true":
            mainland.click()
        for i, (key, value) in enumerate((("imported", "356789"), ("domestic", "0"), ("sale", "640000")), 2):
            page.locator('button[data-action="next"]:visible').first.click()
            expect(page.locator("body")).to_have_attribute("data-page", str(i))
            if key == "sale" and page.locator("[data-sale-basis]").count():
                page.locator("[data-sale-basis]").select_option("agreed")
            page.locator(f'[data-value="{key}"]').first.fill(value)
            page.locator(f'[data-value="{key}"]').first.press("Tab")

        # 1 不岔开：模型判断是本单问题后，用本单数字回答。
        answer, kinds, _ = ask("现在增值率多少？够 30% 吗？")
        assert "79.38%" in answer, (answer, kinds)
        # 2 岔开到沉香，再回来。
        answer, kinds, _ = ask(SIDE)
        assert "沉香" in answer, answer
        for question in ("那我这批呢？", "现在增值率多少？够 30% 吗？"):
            answer, kinds, sent = ask(question)
            assert "沉香" not in answer and "79.38%" in answer, (question, answer)
        # 3 一句话改数，岔开话题后也直接生效。
        ask(SIDE)
        answer, kinds, _ = ask("请把进口料件改为 437891 元")
        page.locator("#progress button").nth(2).click()
        expect(page.locator('[data-value="imported"]')).to_have_value("437891")
        assert not any(a in body for body in posts for a in ("356789", "437891", "640000")), "金额没有发给服务器"
        assert not errors, errors
        browser.close()
    print("PASS 本单问答：模型判断为本单后用本单数字回答；岔开后能回到本单；一句话改数生效；金额不出本机")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765/")
    run(parser.parse_args().url)
