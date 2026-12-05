"""Exercise the natural-language mainland factory comparison in a fresh Chrome profile.

The default substitutes the local public-only researcher at the draft HTTP boundary.
--live sends one public question. Private example amounts are entered afterwards.
An optional V1.6 workbook replays an independently captured pre-fix inquiry.
"""
import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

QUESTION = "我是一家浙江温州做阀门的公司，经常要进口欧美的零件，组装阀门以后再内销，假如我去海南建厂，能享受关税减免么？能减免多少？"
KEY = "hainan_trade_desk_v16"


def current_order(page):
    return page.evaluate(
        """key => {
          const book = JSON.parse(localStorage.getItem(key));
          return book.orders.find(row => row.id === book.active);
        }""",
        KEY,
    )


def visible_answer(page):
    heading = page.locator(".draft-verdict h3")
    expect(heading).to_contain_text(re.compile("条件|申请|可能"))
    assert "先核对是否" not in heading.inner_text()
    route = page.locator("[data-duty-route]")
    expect(route).to_contain_text("海南")
    expect(route).to_contain_text(re.compile("内地|内销"))
    assert "出口" not in route.inner_text()
    return {"heading": heading.inner_text(), "route": route.inner_text()}


def tax_references(page, draft):
    ref = page.locator("[data-duty-reference]")
    expect(ref).to_be_visible()
    expect(ref).to_contain_text(re.compile("税号|税目|税率|归类"))
    urls = ref.locator("a[href]").evaluate_all("(links) => links.map(a => a.href)")
    assert any((urlsplit(link).hostname or "").endswith(".gov.cn") for link in urls), urls
    classes = draft.get("classificationCandidates", [])
    assert all(not (str(c.get("code", "")).startswith("848190") and c.get("role") == "product") for c in classes), classes
    return {"visible": ref.inner_text(), "urls": urls, "candidates": [
        {k: row.get(k) for k in ("goods", "role", "code", "label")} for row in classes
    ]}


def first_screen(page, proof, filename):
    heading = page.locator(".draft-verdict h3")
    expect(heading).to_be_in_viewport(ratio=0.8, timeout=5000)
    bounds = heading.evaluate("""element => {
        const r = element.getBoundingClientRect();
        const px = r.x + r.width / 2, py = r.y + r.height / 2;
        return {top: Math.round(r.top), bottom: Math.round(r.bottom),
                viewportHeight: innerHeight, viewportWidth: innerWidth,
                readable: element.contains(document.elementFromPoint(px, py))};
    }""")
    assert bounds["readable"], bounds
    if proof:
        page.screenshot(path=proof / filename)
    return bounds


def mobile_inquiry(browser, base, response, proof):
    mobile = browser.new_page(locale="zh-CN", viewport={"width": 390, "height": 844})
    mobile.route("**/api/draft", lambda rt: rt.fulfill(json=response))
    mobile.goto(base + "#calc")
    entry = mobile.locator("[data-dtext]")
    if not entry.is_visible():
        mobile.locator("[data-guide-menu]").click()
    entry.fill(QUESTION)
    mobile.locator("[data-da=generate]").click()
    expect(mobile.locator('[data-did="product"]')).to_be_attached()
    visible_answer(mobile)
    bounds = first_screen(mobile, proof, "温州询单手机显示.png")
    assert mobile.evaluate("document.documentElement.scrollWidth") <= 390
    mobile.close()
    return bounds

def private_calculation(page):
    sent = []
    page.on("request", lambda req: sent.append(req.url) if req.method == "POST" else None)
    mode = page.locator("[data-duty-mode]")
    result = page.locator("[data-duty-result]")
    original = current_order(page)
    assert original.get("sale") in ("", None)
    optional = page.locator("details[data-optional-trial]")
    if not optional.evaluate("box => box.open"):
        optional.locator("summary").click()
    expect(result).to_be_visible()
    before = result.inner_text()
    mode.select_option("rate")
    page.locator("[data-duty-field=value]").fill("100000")
    page.locator("[data-duty-field=rate]").fill("4")
    expect(result).to_contain_text(re.compile(r"4[,，]?000(?:\.0+)?\s*元"))
    from_rate = result.inner_text()
    mode.select_option("paid")
    page.locator("[data-duty-field=paid]").fill("5888")
    expect(result).to_contain_text(re.compile(r"5[,，]?888(?:\.0+)?\s*元"))
    from_paid = result.inner_text()
    page.locator("[data-duty-field=paid]").fill("0")
    expect(result).to_contain_text(re.compile(r"(?<![\d.,])0(?:\.0+)?\s*元"))
    zero = result.inner_text()
    page.locator("[data-duty-field=paid]").fill("")
    expect(result).not_to_have_text(zero)
    actual = current_order(page)
    assert actual.get("sale") == original.get("sale")
    assert actual.get("materials") == original.get("materials")
    assert not sent, sent
    return {"initial": before, "100000x4pct": from_rate, "paid5888": from_paid, "paidZero": zero,
            "cleared": result.inner_text(), "submittedPrices": False}


def save_report(path, label, data):
    if path:
        (path / label).write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")


def run(base, live, proof, legacy):
    if proof:
        proof.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        ctx = browser.new_context(locale="zh-CN", viewport={"width": 1440, "height": 940})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        if not live:
            import draft_service

            def local_response(route):
                fields = draft_service.public_input(route.request.post_data_json)
                route.fulfill(json=draft_service.draft(None, fields))

            page.route("**/api/draft", local_response)
        page.goto(base + "#calc")
        date = page.locator('[data-bind="businessDate"]')
        date.fill("2026-12-04")
        date.press("Tab")
        page.locator('[data-dtab="draft"]').click()
        page.locator("[data-dtext]").fill(QUESTION)
        with page.expect_response(lambda resp: resp.url == base + "api/draft", timeout=210000) as reply:
            page.locator("[data-da=generate]").click()
        response = reply.value.json()
        assert reply.value.ok and response.get("ok"), response.get("notice")
        if live:
            assert response.get("mode") in ("live", "partial"), response.get("mode")
        page.wait_for_function("""key => {
          const book = JSON.parse(localStorage.getItem(key));
          return book?.orders.find(o => o.id === book.active)?.orderDraft?.fields?.length > 0;
        }""", arg=KEY)
        order = current_order(page)
        public = order["orderDraft"]
        assert "阀门" in public["subject"]["product"], public["subject"]
        assert (order.get("route") or {}).get("compareMode") == "mainland", order.get("route")
        result = visible_answer(page)
        result.update({"input": QUESTION, "version": page.locator(".release").inner_text(),
                       "mode": response.get("mode"), "sources": len(response.get("sources", [])),
                       "subject": public["subject"], "references": tax_references(page, public)})
        result["desktopAfterSubmit"] = first_screen(page, proof, "温州询单初步结论.png")
        result["mobileAfterSubmit"] = mobile_inquiry(browser, base, response, proof)
        result["localEstimate"] = private_calculation(page)
        page.locator("[data-da=trial]").click()
        trial = page.locator("[data-trial-out]")
        expect(trial).not_to_be_empty()
        assert "流向待核" not in trial.inner_text(), trial.inner_text()
        result["trial"] = trial.inner_text()
        page.set_viewport_size({"width": 390, "height": 844})
        expect(page.locator("[data-duty-mode]")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth") <= 390
        page.locator("[data-nav=routes]").filter(visible=True).last.click()
        expect(page).to_have_url(re.compile(r"#routes$"))
        assert current_order(page)["id"] == order["id"]
        assert not errors, errors
        save_report(proof, "温州阀门询单.json", result)
        failure = browser.new_page(locale="zh-CN")
        failure.route("**/api/draft", lambda rt: rt.fulfill(status=503, json={"error": "验收模拟服务中断"}))
        failure.goto(base + "#calc")
        failure.locator("[data-dtext]").fill(QUESTION)
        failure.locator("[data-da=generate]").click()
        expect(failure.locator(".draft-note")).to_contain_text("公开检索未完成")
        fallback = visible_answer(failure)
        assert not current_order(failure).get("orderDraft")
        fallback["notice"] = failure.locator(".draft-note").inner_text()
        save_report(proof, "检索中断保留初筛.json", fallback)
        failure.close()
        if legacy:
            book = json.loads(legacy.read_text("utf-8"))
            active = next(row for row in book["orders"] if row["id"] == book["active"])
            old = browser.new_context(locale="zh-CN", viewport={"width": 1440, "height": 940})
            js = "if(!localStorage.getItem(%s))localStorage.setItem(%s,%s)" % (
                json.dumps(KEY), json.dumps(KEY), json.dumps(json.dumps(book, ensure_ascii=False)))
            old.add_init_script(js)
            oldpage = old.new_page()
            # Replay the response just exercised; the historical order and all page code are real.
            oldpage.route("**/api/draft", lambda rt: rt.fulfill(json=response))
            oldpage.goto(base + "#calc")
            old_result = visible_answer(oldpage)
            saved = current_order(oldpage)
            assert saved["id"] == active["id"] and saved.get("sale") == active.get("sale")
            old_result.update({"version": oldpage.locator(".release").inner_text(),
                               "keptOrderId": True, "keptSale": True})
            save_report(proof, "原工单重开.json", old_result)
            old.close()
        print("PASS", result["version"], result["mode"], result["heading"], flush=True)
        browser.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--url", default="http://127.0.0.1:8765/")
    cli.add_argument("--live", action="store_true")
    cli.add_argument("--proof-dir", type=Path)
    cli.add_argument("--legacy-book", type=Path)
    args = cli.parse_args()
    run(args.url.rstrip("/") + "/", args.live, args.proof_dir, args.legacy_book)
