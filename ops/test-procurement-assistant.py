"""Exercise the procurement chat through its visible controls and the real local DSH executor."""
import argparse
from uuid import UUID

from playwright.sync_api import expect, sync_playwright


def exercise(browser, base, width):
    context = browser.new_context(viewport={"width": width, "height": 900}, locale="zh-CN", reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(10000)
    errors, runs, packets = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: packets.append(r.post_data_json) if r.url.endswith("/api/assistant/turn") else None)
    page.goto(base)
    page.locator(".lead-card").first.wait_for()
    first, second = "sz-hw20326069", "ha-2026-0098"
    dialog = page.locator("#lead-dialog")
    latest = page.locator(".companion-turn").last
    field = page.locator("#companion-question")
    panel = page.locator("#companion-panel")

    def opened(lead_id, view):
        if panel.is_visible():
            page.locator("[data-companion-toggle]").click()
        card=page.locator(f'.lead-board [data-lead-{view}="{lead_id}"]:visible')
        if card.count():
            card.click()
        else:
            page.locator("[data-lead-all]").click()
            dialog.locator(f'.lead-index-item [data-lead-detail="{lead_id}"]').click()
            if view!="detail":
                dialog.locator(f'[data-lead-{view}="{lead_id}"]').click()
        assert page.evaluate("HainanLeads.currentProject()") == lead_id

    def ask(question):
        field.fill(question)
        page.locator("[data-companion-send]").click()

    def live(action, op, tool, expected_id, text):
        with page.expect_response(lambda r: r.url.endswith("/api/assistant/turn")) as response:
            action()
        reply = response.value.json()
        assert response.value.ok and reply["action"] == "procurement", reply
        assert (reply["operation"], reply["leadId"]) == (op, expected_id), reply
        proof = reply["receipt"]
        assert proof["engine"] == "deepseek-harness" and proof["mode"] == "tool-only"
        assert proof["modelCalls"] == 0 and proof["usedTools"] == [tool]
        assert UUID(proof["runId"]) == UUID(proof["callId"]) and proof["runId"] not in runs
        runs.append(proof["runId"])
        expect(latest.locator(".companion-answer")).to_contain_text(text)
        return reply

    page.locator("[data-companion-toggle]").click()
    live(lambda: ask("我准备报10万，成本7万，想赚2万，最多能花多少运费"),"compare","prepare_procurement_quote","","最多 10,000 元")
    page.locator("[data-companion-toggle]").click()
    page.locator('a[href="routes.html"]').click()
    page.locator("[data-companion-toggle]").click()
    live(lambda: ask("如果运费1.1万呢"),"compare","prepare_procurement_quote","","低于目标 1,000 元")
    expect(latest.locator(".companion-answer")).to_contain_text("整批毛利 19,000 元")
    live(lambda: ask("如果运费1.2呢"),"compare","prepare_procurement_quote","","注明项目和单位")
    live(lambda: ask("如果运费1.3万元呢"),"compare","prepare_procurement_quote","","低于目标 3,000 元")
    page.locator("#resume-journey").click()
    page.locator(".lead-card").first.wait_for()
    if not panel.is_visible():
        page.locator("[data-companion-toggle]").click()
    if width==1440:
        for question,query,lead,text in [
            ("我是做水泵备件的，最近有什么订单能接？","水泵备件",first,"格兰富"),
            ("我厂做救护车改装，有没有合适的订单？","救护车改装",second,"淮安"),
            ("我做厨房设备，有什么招标能投？","厨房设备","tz-2026-10402","德普拉"),
            ("我做坚果礼盒，有什么招标能投？","坚果礼盒","ccgp-27820460","95,100 元"),
            ("我做月球车轮毂，有什么招标能投？","月球车轮毂","","没有找到"),
            ("查良乡医院的商机","良乡医院","bj-lxyy-20261203-04","660,000 元")]:
            live(lambda:ask(question),"search","search_procurement_notices",lead,text)
            assert packets[-1]["query"]==query
            if query=="坚果礼盒":
                live(lambda:ask("我准备报300万，这个价超限吗？"),"compare","prepare_procurement_quote",lead,"还缺与这份报价同范围的明确限价")
                expect(latest.locator(".companion-answer")).not_to_contain_text("超出本包限价")
        hospital="bj-lxyy-20261203-04"
        page.locator("[data-companion-toggle]").click()
        page.locator('a[href="routes.html"]').click()
        page.locator("[data-companion-toggle]").click()
        live(lambda:ask("我准备报80万，这个价超限吗？"),"compare","prepare_procurement_quote",hospital,"超出本包限价 14 万元")
        expect(latest.locator(".companion-answer")).to_contain_text("本包最高 66 万元")
        page.locator("#resume-journey").click()
        page.locator(".lead-card").first.wait_for()
        opened(hospital,"quote")
        dialog.locator('[data-quick-quote="revenue"]').fill("800000")
        live(lambda:dialog.locator("[data-ask-procurement]").click(),"compare","prepare_procurement_quote",hospital,"超出本包限价 14 万元")

    click_chat = lambda: dialog.locator("[data-ask-procurement]").click()
    opened(first, "detail")
    live(click_chat, "summary", "read_procurement_evidence", first, "97,617")
    assert page.evaluate("HainanLeads.currentProject()") is None
    expect(latest.get_by_role("link").first).to_have_attribute("href", "https://cg.sz-water.com.cn/hfcggg/95659.jhtml")
    opened(first, "supply")
    live(click_chat, "sourcing", "read_procurement_evidence", first, "格兰富")
    expect(latest.locator(".companion-answer")).to_contain_text("吴先生")
    live(lambda: ask("帮我给货代拟一份询价函"), "freightEnquiry", "prepare_procurement_quote", first, "请货代")
    opened(first, "quote")
    for key, value in {"revenue":"98765.43", "cost":"75123.22", "freight":"2100.11"}.items():
        dialog.locator(f'[data-quick-quote="{key}"]').fill(value)
    live(click_chat, "compare", "prepare_procurement_quote", first, "21,542.1")
    expect(latest.locator(".companion-source")).to_contain_text("本机计算")
    opened(second, "quote")
    live(click_chat, "compare", "prepare_procurement_quote", second, "拟报价")
    expect(latest.locator(".companion-answer")).not_to_contain_text("21,542")
    live(lambda: ask("查深圳的商机"), "search", "search_procurement_notices", first, "格兰富")
    live(lambda: ask("那厂家电话呢？"), "suppliers", "read_procurement_evidence", first, "+65 6681 9688")
    if width==1440:
        for button in ("[data-trade-launch]","[data-classroom-launch]"):
            page.locator("[data-companion-toggle]").click()
            page.locator(button).first.click()
            page.locator("[data-companion-toggle]").click()
            live(lambda:ask("刚才这单找哪个厂家？"),"suppliers","read_procurement_evidence",first,"格兰富")
            page.locator("[data-companion-toggle]").click()
            page.keyboard.press("Escape")
            if not panel.is_visible():
                page.locator("[data-companion-toggle]").click()
    for p in packets:
        assert set(p) == {"scene","kind","operation","query" if p["operation"]=="search" else "leadId"}, p
        assert p.get("query","") in ("","深圳","水泵备件","救护车改装","厨房设备","坚果礼盒","月球车轮毂","良乡医院")
    page.route("**/api/assistant/turn", lambda route: route.fulfill(status=503, json={"ok":False}))
    ask("这单的货代怎么联系？")
    expect(latest.locator(".companion-source")).to_contain_text("在线工具暂未连通")
    expect(latest.locator(".companion-answer")).to_contain_text("DHL")
    expect(latest.locator(".companion-answer")).to_contain_text("到仓运价")
    assert not errors, errors
    print(f"PASS {width}px: 3 native tools, {len(runs)} distinct DSH executions, local quote, project switch, follow-up, 503 fallback; receipt {runs[-1]}", flush=True)
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8876/")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440,390):
            exercise(browser,args.url,width)
