"""Browser regression coverage of the coach, with a stubbed runtime or an actual deployment."""
import argparse
import json
import re
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field


@contextmanager
def local_site(*,order_turns=False):
    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            # Exercise the normal browser entry point without a paid model. These
            # scenarios all discuss the current shipment or the active lesson.
            if not order_turns or self.path!='/api/assistant/turn':
                self.send_error(404)
                return
            body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            kind=body.get('kind')
            if kind not in ('local','scene','resolve','owner'):
                self.send_error(400)
                return
            result={'ok':True,'action':'order' if kind=='resolve' else kind,
                    'receipt':{'runId':'browser-fixture'}}
            payload=json.dumps(result).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
    site = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=Path(__file__).resolve().parents[1]))
    Thread(target=site.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{site.server_address[1]}/"
    finally:
        site.shutdown()
        site.server_close()


def exercise(browser, base, width, live, proof):
    page = browser.new_page(viewport={"width": width, "height": 830}, locale="zh-CN", reduced_motion="reduce")
    page.set_default_timeout(8000)
    errors, packets, completed = [], [], []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("request", lambda req: packets.append(req.post_data_json) if req.url.endswith("/api/coach") else None)
    def track(response):
        if response.ok and response.url.endswith("/api/coach"):
            completed.append(response.request.post_data_json)
    page.on("response", track)
    fail = False
    if not live:
        def handle(route):
            route.fulfill(status=503 if fail else 200, json={"ok": not fail, "engine": "deepseek-harness",
                "guidance":"模拟接口，仅用于验收页面及分支行为。","receipt":{"id":"browser-test","version":"test","tools":["policy"]}})
        page.route("**/api/coach", handle)
        page.route("**/api/status", lambda r: r.fulfill(json={"ok":True, "modelAvailable":False}))
        page.route("**/api/draft", lambda r: r.fulfill(status=503, json={"ok":False,"error":"离线测试"}))
    change = lambda key: page.locator(f'[data-coach="{key}"]').click()
    panel = page.locator("#coach-panel")
    ready = page.locator("#coach-network small")
    page.goto(base + "?coach=1")
    expect(panel).to_contain_text("模拟订单")
    for query, fragments in (
        ("这题没看懂，到底谁多花钱？", ("整批净省 13,000 元", "整批多花 2,000 元")),
        ("18,000 元是在原来 3,000 元上再加吗？", ("海南多花 3,000 元", "海南多花 18,000 元", "只用新差额")),
        ("多花多少就不划算了？", ("16,000 元", "持平")),
        ("运费涨了，还能免税吗？", ("送到客户", "免税判断照旧")),
    ):
        field = page.locator("#companion-question")
        field.fill(query)
        field.press("Enter")
        for fragment in fragments:
            expect(page.locator(".companion-answer").last).to_contain_text(fragment)
    page.get_by_role("button",name="回到题目",exact=True).click()
    change("cost")
    expect(panel).to_contain_text("整批净省 13,000 元")
    expect(panel).to_contain_text("整批多花 2,000 元")
    expect(ready).to_have_text("关税小助手 · 练习提示", timeout=90000)
    if proof:
        page.screenshot(path=proof / f"教练-费用练习-{width}.png")
    change("edit")
    page.locator("#coach-fee").fill("16000")
    change("calculate")
    expect(panel).to_contain_text("两种方案成本持平")
    change("switch")
    change("eligibility")
    expect(panel).to_contain_text("不能享受加工增值免进口关税")
    change("ingredient")
    for query, fragment in (("采购金托是啥意思","金属底座"),("那配石呢","小宝石"),("这1万元算在哪","计入境内采购料件")):
        field = page.locator("#companion-question")
        field.fill(query)
        field.press("Enter")
        expect(page.locator(".companion-answer").last).to_contain_text(fragment)
    expect(page.locator("#story")).to_have_value("")
    if not live:
        field.fill("配石只用了一部分，怎样根据领料记录分摊？")
        field.press("Enter")
        expect(page.locator(".companion-answer").last).to_contain_text("模拟接口")
        payload = next(pkt for pkt in reversed(packets) if "practice" in pkt)
        assert payload["practice"] == "ingredient" and payload["phase"] == "question"
        assert payload["previous"] == "mount" and "orderId" not in payload
    page.get_by_role("button",name="回到题目",exact=True).click()
    change("discarded")
    expect(panel).to_contain_text("31.82%")
    expect(panel).to_contain_text("25.00%")
    expect(panel).to_contain_text("另一批首饰")
    change("retained")
    expect(panel).to_contain_text("配石全部镶入本批")
    expect(ready).to_have_text("关税小助手 · 练习提示",timeout=90000)
    assert completed[-1]["topic"]=="ingredient" and completed[-1]["outcome"]=="retained",completed
    if proof:
        page.screenshot(path=proof / f"教练-珠宝配石练习-{width}.png")
    expect(page.locator("#story")).to_have_value("")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    for packet in packets:
        if "practice" in packet:
            assert set(packet) == {"practice","phase","selection","choice","basis","previous","question"}
            continue
        assert set(packet) == {"basis","choice","event","mode","outcome","topic"},packet
        assert all(isinstance(v,str) and re.fullmatch("[a-z]+",v) for v in packet.values()),packet
    if not live:
        change("dismiss")  # Start a fresh request rather than restoring this tab's completed exercise.
        fail = True
        page.goto(base + "?coach=ingredient")
        expect(page.locator('[data-coach="retry"]')).to_be_visible(timeout=12000)
        fail = False
        change("retry")
        expect(ready).to_contain_text("关税小助手")
        change("dismiss")
        expect(page.locator("#companion-question")).to_be_visible()
        page.locator('[data-companion-toggle]').click()
        page.locator("#story").fill("从境外进口阀门零件，拟在海南组装阀门，内销到上海。")
        page.locator("#story").press("Enter")
        mainland = page.locator('[data-flow=mainland]')
        if mainland.get_attribute('aria-pressed') != 'true':
            mainland.click()
        for key,value in (("imported","400000"),("domestic","100000"),("sale","700000")):
            page.locator('[data-action="next"]').click()
            page.locator(f'[data-value="{key}"]').fill(value)
        for _ in range(2):
            page.locator('[data-action="next"]').click()
        expect(page.locator("body")).to_have_attribute("data-page","6")
        # The six conditions share page 6; answering stays on the page.
        for key,val in (("legal","yes"),("industry","yes"),("filing","yes"),("process","make"),("exceptions","clear"),("regime","bonded")):
            reveal_condition(page, key)
            page.locator(f'[data-condition="{key}"][data-answer="{val}"]').click()
            expect(page.locator("body")).to_have_attribute("data-page","6")
            if key=="process":
                # The coach sends its note about the process after a short pause; let it go out before moving on.
                for _ in range(40):
                    if any(p.get("topic")=="process" and p.get("basis")=="order" and p.get("outcome")=="unconfirmed" for p in packets):break
                    page.wait_for_timeout(100)
        page.locator('[data-action="next"]').click()
        expect(page.locator("body")).to_have_attribute("data-page","7")
        page.locator('details.quote-compare > summary').click()
        select=page.locator("[data-compare-mode]")
        if select.count():
            reveal_quote_field(page, "compareMode")
            select.select_option("mainland")
        for key,val in (("rate","4"),("baseline","600000"),("extra","3000")):
            reveal_quote_field(page, key)
            item=page.locator(f'[data-value="{key}"]')
            for detail in item.locator("xpath=ancestor::details").all():
                if not detail.evaluate("d=>d.open"):
                    detail.locator(":scope > summary").click()
            item.fill(val)
            item.press("Tab")
        reveal_quote_field(page, "extra")
        fee=page.locator('[data-value="extra"]')
        fee.fill("18000")
        fee.press("Tab")
        expect(page.locator("[data-companion-toggle]")).to_be_visible()
        page.locator('[data-companion-toggle]').click()
        expect(panel).to_contain_text(re.compile(r"由 3,000 元\s*调整为 18,000 元"))
        expect(ready).to_have_text("关税小助手 · 练习提示")
        change("branch")
        expect(panel).to_contain_text("用这批货试算")
        page.locator("#coach-fee").fill("5000")
        change("calculate")
        expect(panel).to_contain_text("整批净省 11,000 元")
        expect(fee).to_have_value("18000")
        assert any(p.get("topic")=="cost" and p["basis"]=="order" and p["event"]=="change" and p["outcome"]=="loss" for p in packets)
        assert any(p.get("topic")=="process" and p["basis"]=="order" and p["outcome"]=="unconfirmed" for p in packets)
    assert not errors,errors
    page.close()
    print(f"PASS {width}px; {len(packets)} coach requests; live={live}", flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--live-url",help="A running deployment. Sends only teaching examples.")
    parser.add_argument("--proof-dir",type=Path)
    args=parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw, local_site(order_turns=True) as local:
        browser=pw.chromium.launch(channel="chrome")
        for width in (1440,390):
            exercise(browser,(args.live_url or local).rstrip("/")+"/",width,bool(args.live_url),args.proof_dir)
        browser.close()
