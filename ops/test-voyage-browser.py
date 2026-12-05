"""Exercise the fifteen-screen intake with synthetic order amounts in a clean Chrome profile."""
import argparse
import json
import re
from time import monotonic
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Error, expect, sync_playwright

STORY = "我们是温州阀门厂，计划在海南建厂，进口欧洲阀门零件，在海南组装成阀门并试压后卖到内地。"
STAGES = ("需求", "基本情况", "进口料件", "境内料件", "内销价", "增值率", "条件核对", "收益", "报告")
ELIGIBLE = (("legal", "yes"), ("industry", "yes"), ("filing", "yes"),
            ("process", "make"), ("exceptions", "clear"), ("regime", "bonded"))


def run(url, directory, size, live):
    directory.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page(viewport={"width": size[0], "height": size[1]},
                                locale="zh-CN", reduced_motion="reduce", accept_downloads=True)
        page.set_default_timeout(8000)
        errors, requests, responses, seen = [], [], [], {}
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: requests.append((urlsplit(request.url).path, request.post_data or ""))
                if request.method == "POST" else None)

        def record(response):
            path = urlsplit(response.url).path
            if not response.ok or not path.endswith(("/api/draft", "/api/assist")):
                return
            try:
                doc = response.json()
            except Error:  # User navigation may cancel a superseded field query.
                return
            responses.append({"path": path, "mode": doc.get("mode"), "sources": len(doc.get("sources", [])),
                              "answer": doc.get("answer")})

        page.on("response", record)
        if not live:
            page.route("**/api/draft", lambda route: route.fulfill(status=503, json={"error": "离线验收"}))

        def stage(i):
            expect(page.locator("body")).to_have_attribute("data-page", str(i))
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), (size, i)
            heading = page.locator("#title").inner_text().strip()
            assert heading, i
            seen[i] = heading

        def shot(i):
            stage(i)
            page.screenshot(path=directory / f"{i+1:02d}-{STAGES[i]}.png", animations="disabled")

        def act(name):
            page.locator(f'button[data-action="{name}"]:visible').first.click()

        def next_to(i):
            act("next")
            stage(i)

        def back_to(i):
            act("back")
            stage(i)

        def input_amount(key, value):
            field = page.locator(f'[data-value="{key}"]').first
            parents = field.locator("xpath=ancestor::details")
            for panel in parents.all():
                if not panel.evaluate("(x)=>x.open"):
                    panel.locator(":scope > summary").click()
            field.fill(value)

        def choose(key, value):
            # All six conditions sit on page 6; answering stays on the page.
            button = page.locator(f'button[data-condition="{key}"][data-answer="{value}"]')
            button.click()
            expect(button).to_have_attribute("aria-pressed", "true")
            stage(6)

        page.goto(url + "#home")
        stage(0)
        description = page.locator("#story")
        description.fill(STORY)
        description.dispatch_event("keydown", {"key": "Enter", "code": "Enter", "isComposing": True, "keyCode": 229})
        stage(0)
        description.press("Shift+Enter")
        stage(0)
        shot(0)
        with page.expect_request(lambda request: request.url.endswith("/api/draft"), timeout=15000):
            description.press("Enter")
        stage(1)
        mainland = page.locator('[data-flow=mainland]')
        if mainland.get_attribute('aria-pressed') != 'true':
            mainland.click()
        if not live:
            product_panel = page.locator('details:not([open]):has([data-public=product]) > summary')
            if product_panel.count():
                product_panel.click()
            page.locator('[data-public="product"]').fill("工业阀门")
        shot(1)
        for i, (field, amount) in enumerate((("imported", "400000"), ("domestic", "100000"), ("sale", "700000")), 2):
            next_to(i)
            if field=="sale":
                page.locator('[data-sale-basis]').select_option('agreed')
            input_amount(field, amount)
            shot(i)
        next_to(5)
        expect(page.locator("#work")).to_contain_text(re.compile(r"40(?:\.0+)?%"))
        shot(5)
        next_to(6)
        shot(6)
        if live:
            page.locator('[data-companion-toggle]').click()
            page.locator("#companion-question").fill("只在海南组装阀门，就可以享受加工增值免关税吗？")
            with page.expect_response(lambda response: response.url.endswith("/api/assist"), timeout=135000):
                page.locator("[data-companion-send][type=submit]").click()
            expect(page.locator(".companion-answer").last).not_to_be_empty()
            page.screenshot(path=directory / "07-联网字段问答.png")
            page.locator('[data-companion-toggle]').click()
        for key, value in ELIGIBLE:
            choose(key, value)
        next_to(7)
        page.locator('details.quote-compare > summary').click()
        if page.locator("[data-compare-mode]").count():
            page.locator("[data-compare-mode]").select_option("mainland")
        for field, value in (("rate", "4"), ("extra", "3000"), ("baseline", "600000")):
            input_amount(field, value)
        shot(7)
        next_to(8)
        result = page.locator("#results")
        expect(result).to_contain_text("13,000")
        expect(result).to_contain_text("2.17%")
        if live:
            deadline = monotonic() + 155
            while not any(r["path"].endswith("/api/draft") and r["sources"] for r in responses):
                if monotonic() >= deadline:
                    raise AssertionError(("No completed live draft with cited sources", responses))
                page.wait_for_timeout(250)
        shot(8)
        article = page.locator("#quickConclDoc")
        expect(article.locator(".concl-tab tbody tr")).to_have_count(8)
        expect(article.locator(".concl-verdict")).to_contain_text("13,000")
        expect(article.locator(".concl-verdict")).to_contain_text("2.17%")
        expect(page.locator("[data-report-command=print]")).to_be_visible()
        expect(page.locator("[data-report-command=copy]")).to_be_visible()
        product = article.locator(".concl-kv tr").filter(has=page.get_by_role("rowheader", name="成品", exact=True))
        expect(product).to_contain_text("阀门")
        expect(product).to_contain_text("待核对" if live else "填报")
        expect(article).to_contain_text("附件一　计算过程")
        expect(article).to_contain_text("附件二　临界值")
        if size[0] >= 1200:
            from io import BytesIO
            from pypdf import PdfReader
            page.emulate_media(media="print")
            pdf = page.pdf(format="A4", print_background=True, prefer_css_page_size=True)
            page.emulate_media(media="screen")
            (directory / "本票打印报告.pdf").write_bytes(pdf)
            pages = PdfReader(BytesIO(pdf)).pages
            printed = "".join("".join(p.extract_text().split()) for p in pages)
            assert len(pages) >= 2 and all(s in printed for s in ("八项条件核对", "附件一", "附件二", "13,000")), (len(pages), printed[-600:])
        page.reload()
        stage(8)
        expect(result).to_contain_text("13,000")
        for i in (7, 6):
            back_to(i)
        choose("process", "pack")
        for i in (7, 8):
            next_to(i)
        expect(result).to_contain_text("3,000")
        expect(result).to_contain_text("多花")
        act("workorder")
        expect(page.locator("[data-order-bar] > strong")).to_have_text("加工增值明细")
        assert page.url.split("#")[-1] == "calc"
        order = page.evaluate("""()=>{const b=JSON.parse(localStorage.getItem('hainan_trade_desk_v16'));
                                    return b.orders.find(o=>o.id===b.active)}""")
        assert str(order["sale"]) == "700000"
        assert not errors, errors
        assert not any("700000" in body or "400000" in body for _, body in requests)
        if live:
            assert any(r["path"].endswith("/api/assist") and r["answer"] and r["mode"] in ("partial", "live")
                       for r in responses), responses
            assert any(r["path"].endswith("/api/draft") and r["sources"] for r in responses), responses
        receipt = {"viewport": size, "steps": [seen[i] for i in range(len(STAGES))], "syntheticInput": True,
                   "imeGuard": True, "netSavings": 13000, "costReductionPercent": 2.17,
                   "repackIneligibleExtraCost": 3000, "order": order["id"], "noAmountsSent": True,
                   "sources": responses, "pageErrors": errors}
        (directory / "验收.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(receipt, ensure_ascii=False))
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--proof-dir", type=Path, required=True)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--mobile", action="store_true")
    parser.add_argument("--size", help="explicit CSS viewport size, e.g. 320x640")
    args = parser.parse_args()
    dimensions = tuple(map(int, args.size.lower().split("x"))) if args.size else ((390, 844) if args.mobile else (1440, 810))
    run(args.url.rstrip("/") + "/", args.proof_dir, dimensions, args.live)
