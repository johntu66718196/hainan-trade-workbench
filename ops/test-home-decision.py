"""Test the one-sentence inquiry from the homepage. --live sends one public inquiry.

Other browser contexts replay that response or simulate an unavailable research service.
Order prices and scenario costs are synthetic and stay in a private browser profile.
"""
import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import draft_service


QUESTION = "我是一家浙江温州做阀门的公司，经常要进口欧美的零件，组装阀门以后再内销，假如我去海南建厂，能享受关税减免么？能减免多少？"
SECOND_QUESTION = "我们在广州生产纸盒，考虑去海南加工进口原纸做包装盒，卖回内地。"
KEY = "hainan_trade_desk_v16"
ACTIVE = "#homeAnswer"


def workbook(page):
    return page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", KEY)


def order(page):
    book = workbook(page)
    return next(o for o in book["orders"] if o["id"] == book["active"])


def save(proof, name, data):
    if proof:
        (proof / name).write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")


def describe(page, text=QUESTION):
    page.locator("#homeScenario").fill(text)
    choice = page.locator('input[name="homeCompare"][value="mainland"]')
    if not choice.is_checked():
        choice.check()


def submit(page):
    page.locator("#homeInquiry button[type=submit]").click()


def positioned(page, element):
    expect(element).to_be_in_viewport(ratio=0.75, timeout=10000)
    result = element.evaluate("""node => {
        const r=node.getBoundingClientRect();
        const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return { top:Math.round(r.top), bottom:Math.round(r.bottom),
                 width:innerWidth, height:innerHeight, unobscured:node.contains(hit) };
    }""")
    assert result["unobscured"], result
    return result


def decision(page, base):
    expect(page).to_have_url(base + "desk.html#home")
    answer = page.locator(ACTIVE)
    expect(answer).to_be_visible()
    heading = answer.locator(".draft-verdict h3")
    expect(heading).to_contain_text(re.compile("条件|可申请|有机会"))
    route = answer.locator("[data-duty-route]")
    expect(route).to_contain_text("海南")
    expect(route).to_contain_text(re.compile("内地|内销"))
    return answer, heading


def calculations(page, answer, outbound):
    count = len(outbound)
    base_order = order(page)
    optional = answer.locator("details[data-optional-trial]")
    if not optional.evaluate("box => box.open"):
        optional.locator("summary").click()
    fields = lambda key: answer.locator(f'[data-duty-field="{key}"]')
    net = answer.locator("[data-order-saving]")
    answer.locator("[data-duty-mode]").select_option("paid")
    fields("paid").fill("4000")
    fields("extra").fill("3000")
    fields("base").fill("100000")
    expect(net).to_contain_text(re.compile(r"1[,，]?000"))
    expect(net).to_contain_text(re.compile(r"1(?:\.0+)?\s*%"))
    positive = net.inner_text()
    fields("extra").fill("4000")
    expect(net).to_contain_text(re.compile("持平|抵消|0\s*元"))
    flat = net.inner_text()
    fields("extra").fill("5500")
    expect(net).to_contain_text(re.compile(r"1[,，]?500"))
    expect(net).to_contain_text(re.compile(r"多花|增加|高出|上升"))
    expect(net).to_contain_text(re.compile(r"1\.5(?:0+)?\s*%"))
    negative = net.inner_text()
    fields("extra").fill("-500")
    expect(net).to_contain_text(re.compile(r"4[,，]?500"))
    fields("base").fill("0")
    assert not re.search(r"(?:NaN|Infinity)\s*%", net.inner_text())
    fields("extra").fill("5500")
    fields("base").fill("")
    assert not re.search(r"1\.50?\s*%", net.inner_text())
    fields("base").fill("100000")
    assert len(outbound) == count, outbound[count:]
    refreshed = order(page)
    assert refreshed["id"] == base_order["id"] and refreshed.get("sale") == base_order.get("sale")
    return {"less": positive, "breakEven": flat, "more": negative, "privateCostRequests": 0}


def project_scope(answer):
    panel = answer.locator("[data-project-screen]")
    expect(panel).to_be_visible()
    expect(panel).to_contain_text(re.compile(r"10\s*(?:兆帕|MPa)", re.I))
    expect(panel).to_contain_text("碳钢")
    expect(panel).to_contain_text(re.compile("如|若|是否|核对|待查|候选|确认"))
    links = panel.locator("a[href]").evaluate_all("items=>items.map(a=>a.href)")
    assert any(urlsplit(link).hostname == "www.ndrc.gov.cn" and urlsplit(link).fragment == "page=97" for link in links), links
    return {"text": panel.inner_text(), "documents": links}


def mobile(browser, base, response, proof):
    page = browser.new_page(locale="zh-CN", viewport={"width": 390, "height": 844})
    page.clock.set_fixed_time("2026-12-04T12:00:00+08:00")
    held = []
    page.route("**/api/draft", lambda rt: held.append(rt))
    page.goto(base + "desk.html#home")
    describe(page)
    with page.expect_request(lambda req: req.url == base + "api/draft"):
        submit(page)
    status = page.locator("[data-home-status]")
    expect(status).not_to_be_empty()
    assert len(held) == 1 and page.url == base + "desk.html#home"
    # A second enter while research is pending must keep the same order and request.
    page.locator("#homeInquiry").evaluate("form => form.requestSubmit()")
    held[0].fulfill(json=response)
    answer, heading = decision(page, base)
    expect(answer.locator("[data-duty-reference]")).to_contain_text("84819010")
    bounds = positioned(page, heading)
    assert len(held) == 1 and page.evaluate("document.documentElement.scrollWidth") <= 390
    if proof:
        page.screenshot(path=proof / "首页答案-手机.png")
    page.close()
    return bounds


def failed(browser, base):
    page = browser.new_page(locale="zh-CN")
    page.clock.set_fixed_time("2026-12-04T12:00:00+08:00")
    page.route("**/api/draft", lambda rt: rt.fulfill(status=503, json={"error": "验收模拟研究服务不可用"}))
    page.goto(base + "desk.html#home")
    describe(page)
    submit(page)
    answer, _ = decision(page, base)
    expect(answer.locator("[data-home-status]")).to_contain_text(re.compile("未完成|失败|未取得|暂时|中断"))
    assert "84819010" not in answer.inner_text()
    assert not order(page).get("orderDraft")
    notice = answer.locator("[data-home-status]").inner_text()
    page.close()
    return notice


def legacy(browser, base, path, *, unavailable=False):
    saved = json.loads(path.read_text("utf-8"))
    prev = next(row for row in saved["orders"] if row["id"] == saved["active"])
    ctx = browser.new_context(locale="zh-CN")
    setup = f"if (!localStorage.getItem({json.dumps(KEY)})) localStorage.setItem({json.dumps(KEY)}, {json.dumps(json.dumps(saved, ensure_ascii=False))})"
    ctx.add_init_script(setup)
    page = ctx.new_page()
    posts = []
    page.route("**/api/draft", lambda rt: (posts.append(rt.request.url), rt.abort()))
    if unavailable:
        page.route("**/api/policies/project-screen?**",lambda rt: rt.fulfill(status=503,json={"error":"模拟索引暂不可用"}))
    page.goto(base + "desk.html#home")
    answer, _ = decision(page, base)
    expect(answer.locator("[data-duty-reference]")).to_contain_text("84819010")
    assert order(page)["id"] == prev["id"] and order(page).get("sale") == prev.get("sale")
    assert not posts, posts
    if unavailable:
        expect(answer).to_contain_text(re.compile("未读到项目目录|目录.*未完成|目录.*暂不可用"))
        assert not answer.locator("[data-project-screen]").count()
    else:
        project_scope(answer)
    text = {"status": answer.locator("[data-home-status]").inner_text(), "orderId": order(page)["id"],
            "projectEvidence": bool(answer.locator("[data-project-screen]").count()), "modelRequests": len(posts)}
    ctx.close()
    return text


def run(base, live, proof, previous):
    if proof:
        proof.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(locale="zh-CN", viewport={"width": 1440, "height": 940})
        page.clock.set_fixed_time("2026-12-04T12:00:00+08:00")
        errors, outbound = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda req: outbound.append(req.post_data) if req.method == "POST" else None)
        if live:
            live_requests = []
            def only_first(rt):
                live_requests.append(rt.request.url)
                if len(live_requests) == 1:
                    rt.continue_()
                else:
                    rt.fulfill(status=409, json={"error": "验收发现重复研究请求"})
            page.route("**/api/draft", only_first)
        else:
            page.route("**/api/draft", lambda rt: rt.fulfill(json=draft_service.draft(None, draft_service.public_input(rt.request.post_data_json))))
        page.goto(base + "desk.html#home")
        describe(page)
        with page.expect_response(lambda res: res.url == base + "api/draft", timeout=180000) as event:
            submit(page)
        response = event.value.json()
        assert response["ok"] and (not live or response["mode"] in ("live", "partial"))
        answer, heading = decision(page, base)
        ref = answer.locator("[data-duty-reference]")
        expect(ref).to_contain_text("84819010")
        expect(ref).to_contain_text(re.compile(r"4\s*%"))
        expect(ref).to_contain_text(re.compile(r"4[,，]?000"))
        links = ref.locator("a[href]").evaluate_all("nodes=>nodes.map(n=>n.href)")
        assert any(urlsplit(link).hostname == "gss.mof.gov.cn" for link in links), links
        actions = answer.locator("[data-business-actions]")
        expect(actions).to_contain_text(re.compile("关税|海关"))
        expect(actions).to_contain_text(re.compile("运费|物流|货代"))
        expect(actions).to_contain_text(re.compile("加工|工序|工艺"))
        result = {"version": page.locator(".release").inner_text(), "question": QUESTION, "url": page.url,
                  "mode": response["mode"], "sourceCount": len(response.get("sources", [])),
                  "heading": heading.inner_text(), "route": answer.locator("[data-duty-route]").inner_text(),
                  "advice": actions.inner_text(), "reference": ref.inner_text(), "urls": links,
                  "desktopViewport": positioned(page, heading), "projectScope": project_scope(answer)}
        if proof:
            page.screenshot(path=proof / "首页答案-桌面.png")
        original = order(page)["id"]
        result["costExamples"] = calculations(page, answer, outbound)
        answer.get_by_role("button",name="查看本单依据与测算").click()
        expect(page).to_have_url(base + "desk.html#calc")
        assert order(page)["id"] == original
        page.locator('#sidebarNav a[href="#home"]').click()
        answer, _ = decision(page, base)
        expect(answer.locator('[data-duty-field="extra"]')).to_have_value("5500")
        page.reload()
        answer, _ = decision(page, base)
        expect(answer.locator('[data-duty-field="extra"]')).to_have_value("5500")
        describe(page)
        submit(page)
        assert order(page)["id"] == original
        assert len(outbound) == 1 and json.loads(outbound[0])["scenario"] == unicodedata.normalize("NFKC", QUESTION), outbound
        result["inquiryPosts"] = len(outbound)
        # Subsequent explicit, distinct business queries are intercepted, including in --live mode.
        page.route("**/api/draft", lambda rt: rt.fulfill(status=503, json={"error": "模拟另一单公开资料暂不可用"}))
        describe(page, SECOND_QUESTION)
        submit(page)
        expect(page.locator("[data-home-status]")).to_contain_text(re.compile("未完成|失败|未取得|暂时|中断"))
        assert order(page)["id"] != original
        assert "84819010" not in page.locator(ACTIVE).inner_text()
        assert all(val not in outbound[-1] for val in ("5500","100000","4000")), outbound[-1]
        assert not errors, errors
        result["mobileViewport"] = mobile(browser, base, response, proof)
        result["failedLookup"] = failed(browser, base)
        if previous:
            result["restoredOriginal"] = legacy(browser, base, previous)
            result["restoredWithoutCatalog"] = legacy(browser, base, previous, unavailable=True)
        save(proof, "首页决策验收.json", result)
        print(json.dumps({k: result[k] for k in ("version","mode","heading","desktopViewport","mobileViewport","inquiryPosts")}, ensure_ascii=False))
        browser.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--url", default="http://127.0.0.1:19363/")
    cli.add_argument("--live", action="store_true")
    cli.add_argument("--proof-dir", type=Path)
    cli.add_argument("--legacy-book", type=Path)
    opts = cli.parse_args()
    run(opts.url.rstrip("/") + "/", opts.live, opts.proof_dir, opts.legacy_book)

