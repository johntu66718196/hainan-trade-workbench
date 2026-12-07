"""Trace requests AND visible order state. Backend turns are fixtures, no live model calls."""
import argparse
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

STORY = "我想从非洲进一批咖啡，到海南将后卖到内地"
QUESTION = "如果咖啡在海南加工后卖到内地，能享受加工增值免关税吗？"
ADVICE = "咖啡原料供应商怎样比较餐饮企业与食品加工厂这两类客户？"
REPLY = "已按提问比较条件，请核对适用范围与仍缺的资料。"
COURSE = "按当前课的题设讲解。"


def run(browser, base, width):
    context = browser.new_context(viewport={"width":width,"height":855}, reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(7500)
    packets, errors = [], []
    online = True
    page.on("pageerror", lambda err: errors.append(str(err)))

    def intercept(route):
        req = route.request
        if not req.url.startswith(base + "/"):
            return route.abort()
        path = urlsplit(req.url).path
        if req.method != "POST":
            return route.continue_()
        body = req.post_data_json or {}
        packets.append((path, body))
        if path.endswith("/api/assistant/turn"):
            if not online:
                return route.fulfill(status=503,json={"ok":False,"error":"测试离线"})
            kind = body["kind"]
            return route.fulfill(json={"ok":True,"action":"public" if kind=="resolve" else kind,
                "source":"公开咨询" if kind=="resolve" else "采购公告", "links":[],
                "leadId":"ccgp-27824402" if kind=="procurement" else "", "answer":REPLY,
                "receipt":{"runId":"test-run","mode":"agent-loop" if kind=="resolve" else "tool-only"}})
        if path.endswith("/api/classroom/guide"):
            return route.fulfill(json={"ok":True,"engine":"deepseek-harness","receipt":{"id":"lesson"},"guidance":COURSE})
        return route.fulfill(status=503,json={"ok":False})
    page.route("**/*", intercept)
    def ask(q):
        if not page.locator("#companion-question").is_visible():
            page.locator("[data-companion-toggle]").click()
        f = page.locator("#companion-question")
        f.fill(q)
        f.press("Enter")
        row=page.locator(".companion-turn").last
        expect(row.locator(".companion-question")).to_have_text(q)
        expect(row.locator(".companion-answer")).not_to_be_empty(timeout=10000)
        return row.locator(".companion-answer").inner_text()
    def resolved(q, scene):
        start=len(packets)
        answer=ask(q)
        assert answer==REPLY,(scene,q,answer,packets[start:])
        turns=[b for path,b in packets[start:] if path.endswith("/assistant/turn")]
        assert len(turns)==1 and turns[0]["kind"]=="resolve" and turns[0]["scene"]==scene,(q,turns)
    try:
        page.goto(base+"/")
        skip=page.locator("#opening-skip")
        if skip.is_visible():skip.click()
        page.add_locator_handler(skip,lambda:skip.click())
        page.wait_for_function("window.HainanLeads?.projects().some(x=>x.product==='咖啡')")
        assert "已填入" in ask(STORY)
        expect(page.locator("#story")).to_have_value(STORY)
        expect(page.locator("body")).to_have_attribute("data-page","0")
        assert not packets,packets
        ask("查找咖啡招标")
        assert packets[-1][1].get("operation")=="search" and packets[-1][1]["query"]=="咖啡",packets
        resolved(QUESTION,"journey")
        expect(page.locator("#story")).to_have_value(STORY)
        assert STORY not in str(packets)
        page.goto(base+"/routes.html")
        resolved("路线成本波动时，如何比较仓储和运输的不确定性？","journey")
        assert "120000" in ask("把内销成交价改为 120000")
        expect(page.locator("#sale")).to_have_value("120000")
        ask("如果把内销成交价改为 85000，会怎样？")
        expect(page.locator("#sale")).to_have_value("120000")
        page.goto(base+"/compare.html?lead=ccgp-27824402")
        page.locator("#comparison-content").wait_for()
        resolved(ADVICE,"journey")
        page.goto(base+"/desk.html#calc")
        resolved(ADVICE,"desk")
        page.goto(base+"/")
        page.locator("[data-classroom-launch]:visible").first.click()
        dialog=page.locator("#tariff-classroom")
        expect(dialog).to_be_visible()
        resolved(ADVICE,"classroom")
        # A selected lesson uses its own server contract; a general question above did not.
        if not dialog.locator("[data-current-lesson]").count():
            dialog.locator("[data-course-open]").first.click()
        assert ask("这题有什么依据？")==COURSE
        assert packets[-1][0].endswith("/api/classroom/guide")
        page.goto(base+"/")
        page.locator("[data-trade-launch]:visible").first.click()
        expect(page.locator("#tariff-lookup")).to_be_visible()
        resolved(ADVICE,"tariff")
        page.goto(base+"/?evolution=1")
        page.locator(".evo-shell").wait_for()
        resolved(ADVICE,"review")
        online=False
        msg=ask(ADVICE)
        assert msg!=REPLY and '医院' not in msg and any(w in msg for w in ('未','重试','暂','没有取得')),msg
        assert not errors,errors
        print(width,"px routing, read-only consultations, field edits, evidence and offline checks passed",flush=True)
    finally:
        context.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("base")
    args=parser.parse_args()
    assert urlsplit(args.base).hostname in ("127.0.0.1","localhost"),"Use a loopback test server"
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        for width in (1280,390):run(browser,args.base.rstrip("/"),width)
        browser.close()
