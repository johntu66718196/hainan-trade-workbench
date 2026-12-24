"""TASK-026. Only real, isolated Chrome UI on the local static preview. No model stubs."""
import argparse
from datetime import datetime
from hashlib import sha256
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from isolated_browser_cleanup import close_isolated_context
from route_step_ui import reveal_route_field

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
QUOTE = runpy.run_path(str(OPS / "test-auto-quote-browser.py"))
COMMON = QUOTE["common"]
BASE = "http://127.0.0.1:8875/"
STORY_A = "进口澳大利亚冻牛肉，在海南腌制烘烤成牛肉干，再卖到广东"
STORY_B = "从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品卖到广东。"
A = ("400000", "100000", "700000")
B = ("300000", "100000", "480000")
NAMES = ("imported", "domestic", "sale")
RATIO = "我这票的增值率是多少？"
TEST_SHA256 = sha256(Path(__file__).read_bytes()).hexdigest()
MATERIAL = "澳大利亚冻牛肉"
ORIGIN = "澳大利亚"


def serial_assets(context, evidence):
    """The shared preview can refuse bursts. Serialize only whitelisted CSS/JS GETs."""
    def fetch(route):
        req = route.request
        url = urlsplit(req.url)
        if req.method != "GET" or url.path not in QUOTE["PUBLIC"] or not req.url.startswith(BASE):
            return route.fallback()
        # No proxy, redirects, cookies or alternate destinations. All other requests
        # fall through to isolated_page, including HTML, media and blocked APIs.
        conn = HTTPConnection("127.0.0.1", 8875, timeout=10)
        try:
            conn.request("GET", req.url[len(BASE)-1:])
            response = conn.getresponse()
            body = response.read()
            if response.status != 200:
                evidence["errors"].append(f"{url.path} HTTP {response.status}")
                return route.abort("failed")
            digest = sha256(body).hexdigest()
            first = evidence["assets"].setdefault(url.path, digest)
            if first != digest:
                message = f"{url.path} 在同一场景中发生变化 {first} -> {digest}"
                if message not in evidence["errors"]:
                    evidence["errors"].append(message)
            route.fulfill(status=200, body=body, content_type=response.getheader("Content-Type"))
        finally:
            conn.close()

    context.route(re.compile(r"^http://127\.0\.0\.1:8875/[\w./-]+\.(js|css)(?:\?.*)?$"), fetch)


class Run:
    def __init__(self, page, folder, evidence):
        self.page, self.folder, self.data = page, folder, evidence
        self.steps = evidence["steps"]
        self.pause_prompts()

    def pause_prompts(self):
        # The invitation may cover the next step on a narrow screen. Use the
        # site's own pause button, never force a click through the invitation.
        if self.data["width"] < 600:
            invitation = self.page.locator("#tariff-companion .companion-invitation:visible")
            self.page.add_locator_handler(invitation, lambda: invitation.locator("[data-pause]").click())

    def capture(self, label, **readings):
        shot = f"{len(self.steps)+1:02}-{label}.png"
        self.steps.append(dict(label=label, url=self.page.url, shot=shot, **readings))
        self.page.screenshot(path=self.folder / shot, animations="disabled")

    def check(self, label, actual, expected):
        self.data["checks"].append(dict(label=label, actual=actual, expected=expected, ok=actual == expected))

    def start(self, story=STORY_A, amounts=A, ratio="40%"):
        p = self.page
        url = COMMON["new_order"](p, BASE, story)
        oid = parse_qs(urlsplit(url).query)["order"][0]
        for key, value in zip((*NAMES, "tariffRate"), (*amounts, "12")):
            reveal_route_field(p, key).fill(value)
        COMMON["submit"](p)
        expect(p).to_have_url(BASE + "?journey=1&order=" + oid)
        self.data["orders"].append(dict(order=oid, story=story, amounts=amounts, url=p.url))
        p.locator('[data-step="5"]').click()
        expect(p.locator("#work")).to_contain_text("本批加工增值率")
        expect(p.locator("#work")).to_contain_text(ratio)
        work = p.locator("#work").inner_text()
        self.capture("初始增值率", work=work)
        self.check("初始增值率", work.splitlines()[1].strip(), ratio)
        return oid

    def ask(self, label, question, *, confirm=False, preview=()):
        p = self.page
        if not p.locator("#companion-panel").is_visible():
            p.locator("[data-companion-toggle]").click()
        panel = p.locator("#companion-panel")
        turns = panel.locator(".companion-turn")
        old = turns.count()
        panel.locator("#companion-question").fill(question)
        order_before = p.evaluate("localStorage.getItem('hainan_trade_desk_v16')") if confirm else None
        panel.locator("[data-companion-send]").click()
        expect(turns).to_have_count(old + 1)
        latest = turns.last
        expect(latest.locator(".companion-question")).to_contain_text(question)
        answer = latest.locator(".companion-answer")
        source = latest.locator(".companion-source")
        expect(answer).not_to_have_text("")
        expect(source).not_to_contain_text("正在")
        apply_button = panel.locator('[data-order-edit="confirm"]')
        if confirm:
            expect(apply_button).to_be_visible()
            expect(panel.locator('[data-order-edit="cancel"]')).to_be_visible()
            expect(answer).to_contain_text("尚未修改本单")
            assert order_before and p.evaluate("localStorage.getItem('hainan_trade_desk_v16')") == order_before
            self.capture(label + "待确认", preview=answer.text_content())
            for phrase in preview:
                self.check(label+"预览包含 "+phrase, phrase in answer.inner_text(), True)
            apply_button.click()
            expect(answer).not_to_contain_text("尚未修改本单")
        expect(apply_button).to_have_count(0)
        answer.scroll_into_view_if_needed()
        reply = dict(question=question, answer=answer.inner_text(), source=source.inner_text())
        self.capture(label, **reply)
        return reply

    def close_chat(self):
        if self.page.locator("#companion-panel").is_visible():
            self.page.locator("[data-companion-toggle]").click()
            expect(self.page.locator("#companion-panel")).to_be_hidden()

    def ingredient(self, label, amount, setup=False):
        self.close_chat()
        p = self.page
        imported = COMMON["main_value"](p, 2, "imported")
        details = p.locator("#work details summary").filter(has_text="补充料件与原产地")
        material = p.locator('[data-public="material"]')
        origin = p.locator('[data-public="origin"]')
        if not material.is_visible():
            details.click()
        if setup:
            material.fill(MATERIAL)
            origin.fill(ORIGIN)
            origin.press("Tab")
        material.scroll_into_view_if_needed()
        values = [field.input_value() for field in (imported, material, origin)]
        self.capture(label, amountMaterialOrigin=values)
        self.check(label + "金额品名与原产地", values, [amount, MATERIAL, ORIGIN])
        details.click()
        expect(material).to_be_hidden()

    def amounts(self, label, expected, expected_ratio):
        self.close_chat()
        p = self.page
        values = [COMMON["main_value"](p, i, key).input_value() for i, key in enumerate(NAMES, 2)]
        self.check(label + "三项金额", values, list(expected))
        p.locator('[data-step="5"]').click()
        expect(p.locator("#work")).to_contain_text("本批加工增值率")
        work = p.locator("#work").inner_text()
        self.capture(label, values=values, work=work)
        self.check(label + "实单增值率", work.splitlines()[1].strip(), expected_ratio)

    def answer(self, label, question, *required):
        actual = self.ask(label, question)["answer"].replace(",", "")
        for pattern in required:
            self.check(label + "答复包含 " + pattern, bool(re.search(pattern, actual)), True)
        return actual

    def confirm_edit(self, label, question, *required, preview=()):
        reply = self.ask(label, question, confirm=True, preview=preview)
        actual = reply["answer"].replace(",", "")
        for pattern in required:
            self.check(label + "确认后答复包含 " + pattern, bool(re.search(pattern, actual)), True)
        return reply


def fill_three(run):
    run.confirm_edit("一次填三项", "进口料件是 30 万，境内料件 14 万，内销价 80 万，帮我填一下",
               "300000", "140000", "800000")
    run.amounts("改三项后", ("300000", "140000", "800000"), "81.82%")
    run.page.reload(wait_until="domcontentloaded")
    run.amounts("刷新后", ("300000", "140000", "800000"), "81.82%")


def fresh(run):
    run.start()
    run.amounts("填表前", A, "40%")
    fill_three(run)


def entry(run):
    run.start()
    expect(COMMON["main_value"](run.page, 2, "imported")).to_have_value("400000")
    fill_three(run)


def scenarios(run):
    run.start()
    run.answer("实单", RATIO, r"(?<![\d.])40%", r"40%[，,]\s*达到\s*30%")
    run.answer("假设涨价", "如果把这批的国内原料换成十八万元，现在还能达标吗？",
               r"180000", r"20\.69%", "未达到")
    run.answer("连续追问", "那如果改成十二万元呢？", r"境内.{0,12}120000", r"34\.62%[，,]\s*达到")
    run.amounts("试算未改原单", A, "40%")
    fill_three(run)


def domestic(run):
    run.start()
    run.confirm_edit("更正境内料件", "请把本票境内料件从十万元改为九万元。", "90000|9万|九万")
    run.amounts("更正后", ("400000", "90000", "700000"), "42.86%")
    run.page.reload(wait_until="domcontentloaded")
    run.answer("重算核对", RATIO, r"42\.86%")
    run.amounts("刷新后", ("400000", "90000", "700000"), "42.86%")


def currency(run):
    run.start()
    run.ingredient("预填", A[0], setup=True)
    run.confirm_edit("正常金额", "请把进口料件改为 35.6 万元", "356000")
    run.ingredient("合法金额换算", "356000")
    run.answer("错误逗号", "请把进口料件改为 35,6万", "完整数字|未改|没改|格式|逗号|核对")
    run.ingredient("坏格式后", "356000")
    response = run.ask("未折算美元", "请把进口料件改为 45 万美元")
    run.check("提示换算", bool(re.search("人民币|折算|汇率", response["answer"])), True)
    run.check("外币拒填不应显示已录入", "已录入" in response["source"] + response["answer"], False)
    run.ingredient("外币后", "356000")
    run.page.reload(wait_until="domcontentloaded")
    run.ingredient("刷新后", "356000")


def switch(run):
    first = run.start()
    run.answer("甲单提问", "我这票的加工增值率是多少？", r"(?<![\d.])40%")
    run.close_chat()
    second = run.start(STORY_B, B, "20%")
    run.check("编号独立", first != second, True)
    reply = run.answer("乙单提问", "这批货的加工增值率是多少？", r"(?<![\d.])20%", "未达到")
    run.check("乙单不报甲单增值率", "40%" in reply, False)
    panel = run.page.locator("#companion-panel")
    run.check("乙单不展示甲单对话", "我这票的加工增值率是多少？" in panel.inner_text(), False)
    run.answer("乙单同问对照", "我这票的加工增值率是多少？", r"(?<![\d.])20%", "未达到")
    run.answer("两单记录", "我的测算", r"2\s*笔")
    links = panel.locator(".companion-turn").last.locator('a[href*="journey=1"]')
    expect(links).to_have_count(2)
    original = run.data["orders"][0]["url"]
    run.check("两单链接编号", sorted(parse_qs(urlsplit(link.get_attribute("href")).query)["order"][0]
                                    for link in links.all()), sorted([first, second]))
    link = panel.locator(".companion-turn").last.locator(
        f'a[href*="journey=1"][href*="{first}"]')
    expect(link).to_have_count(1)
    second_page = run.page
    with second_page.context.expect_page() as tab:
        link.click()
    run.page = tab.value
    run.pause_prompts()
    run.page.on("pageerror", lambda error: run.data["errors"].append(str(error)))
    expect(run.page).to_have_url(original)
    run.amounts("返回甲单", A, "40%")
    reply = run.answer("甲单再问", RATIO, r"(?<![\d.])40%")
    run.check("回甲单不报乙单增值率", "20%" in reply, False)
    run.check("甲单不展示乙单对话", "这批货的加工增值率是多少？" in run.page.locator("#companion-panel").inner_text(), False)
    run.page = second_page
    run.page.bring_to_front()
    run.amounts("乙单复核", B, "20%")
    run.check("乙单仍在原编号", run.page.url, run.data["orders"][1]["url"])


def route(run):
    p = run.page
    url = QUOTE["prepare_order"](p, BASE, STORY_A)
    run.data["orders"].append(dict(order=parse_qs(urlsplit(url).query)["order"][0],
                                   story=STORY_A, url=url, amounts=["300000", "0", "500000"]))
    COMMON["routes"](p)
    expect(p).to_have_url(url)
    headline = p.locator("#headline")
    expect(headline).to_contain_text("少花 35,188.48 元")

    def read_route(label, sale):
        run.close_chat()
        amounts = [reveal_route_field(p, key).input_value() for key in (*NAMES, "tariffRate")]
        run.check(label + "路线四栏", amounts, ["300000", "0", sale, "12"])
        headline.scroll_into_view_if_needed()
        run.capture(label, amounts=amounts, headline=headline.inner_text(), ledger=p.locator("#ledger").inner_text())

    read_route("原价五十万", "500000")
    for name, question in [("路线短问", "这两条路线差多少？"), ("明确按批问", "这笔订单两条路线每批差多少钱？")]:
        actual = run.answer(name, question, r"少花\s*35188\.48")
        run.check(name + "不应要求重填", "填入进口料件" in actual, False)
    run.answer("假设降到十二万", "如果把内销成交价改为 120000 元，有什么影响？",
               r"120000|12\s*万|十二万", r"暂无成本优势|多花|未达|不达|低于|达不到|不满足")
    read_route("假设后仍为五十万", "500000")
    run.check("假设不改当前路线", "少花 35,188.48 元" in headline.inner_text(), True)
    run.confirm_edit("实际改成十二万", "把内销成交价改为 120000", "120000")
    read_route("降价实际对照", "120000")
    run.check("实际降价后无成本优势", "暂无成本优势" in headline.inner_text(), True)
    run.check("实际降价后不达标", "尚未达到 30%" in p.locator("#ledger").inner_text(), True)


def negative(run):
    run.start()
    run.ingredient("已有品名", A[0], setup=True)
    response = run.ask("拒绝负数", "请把进口料件改为 -380000 元")
    run.ingredient("负数后", A[0])
    run.page.reload(wait_until="domcontentloaded")
    run.ingredient("刷新核对", A[0])
    run.check("不应声称改写成功", bool(re.search(r"由.+改为|已(?:填入|更新|录入|修改)", response["answer"])), False)
    run.check("负值须提示核对", bool(re.search("负|范围|数值|金额|无效|核对|格式", response["answer"])), True)


def grade(run, *, explicit_amount=False):
    # The same digits are meaningful in both a material grade and a currency amount.
    initial = ("400000", "100000", "620000")
    run.start("从境外进口不锈钢板，在海南加工成阀体，成品卖到广东。", initial, "24%")
    p = run.page
    amount = COMMON["main_value"](p, 2, "imported")
    details = p.locator("#work details summary").filter(has_text="补充料件与原产地")
    material = p.locator('[data-public="material"]')

    def read(label, expected_amount, expected_material):
        run.close_chat()
        if not material.is_visible():
            details.click()
        material.scroll_into_view_if_needed()
        pair = [amount.input_value(), material.input_value()]
        run.capture(label, amountMaterial=pair)
        run.check(label + "金额与品名", pair, [expected_amount, expected_material])
        details.click()

    details.click()
    material.fill("不锈钢板")
    material.press("Tab")
    read("更名前", initial[0], "不锈钢板")
    if explicit_amount:
        expected, name, ratio = ("304", *initial[1:]), "不锈钢板", "518.12%"
        run.confirm_edit("明确改金额", "把进口料件改为 304 元", r"304\s*元|进口料件.*元.*改为“304”")
    else:
        expected, name, ratio = initial, "304 不锈钢", "24%"
        response = run.confirm_edit("更正钢材牌号", "把进口料件改为 304 不锈钢")
        run.check("不得把牌号当作元", bool(re.search(r"304\s*元|金额.*改为“304”", response["answer"])), False)
    read("当页核对", expected[0], name)
    p.reload(wait_until="domcontentloaded")
    read("刷新核对", expected[0], name)
    run.amounts("增值率核对", expected, ratio)
    run.answer("本单重算", RATIO, re.escape(ratio), "未达到" if not explicit_amount else r"518\.12%，达到")


def yuan(run):
    grade(run, explicit_amount=True)


CASES = {"grade": grade, "yuan": yuan, "negative": negative, "currency": currency,
         "domestic": domestic, "route": route,
         "switch": switch, "scenarios": scenarios, "fresh": fresh, "entry": entry}


def save(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), "utf-8")


def exercise(browser, folder, width, case, serial):
    folder.mkdir()
    result = dict(width=width, case=case, started=datetime.now().isoformat(), browser=browser.version,
                  testSHA256=TEST_SHA256,
                  serial=serial, orders=[], steps=[], checks=[], errors=[], assets={}, apiAttempts={})
    page = QUOTE["isolated_page"](browser, width, BASE, result["errors"])
    context = page.context
    context.set_default_timeout(12000)

    def observe(req):
        path = urlsplit(req.url).path
        if path.startswith("/api/"):
            key = req.method + " " + path
            attempts = result["apiAttempts"]
            attempts[key] = attempts.get(key, 0) + 1

    context.on("request", observe)
    if serial:
        serial_assets(context, result)
    run = Run(page, folder, result)
    try:
        CASES[case](run)
    except Exception:
        result["errors"].append(traceback.format_exc())
        if not run.page.is_closed():
            run.capture("执行异常")
    finally:
        close_isolated_context(context, result["errors"])
        failures = [check["label"] for check in result["checks"] if not check["ok"]]
        result["status"] = "ERROR" if result["errors"] else "FAIL" if failures else "PASS"
        result["finished"] = datetime.now().isoformat()
        save(folder / "result.json", result)
    row = dict(width=width, case=case, status=result["status"], failures=failures,
               checks=len(result["checks"]), turns=sum("question" in step for step in run.steps),
               screenshots=len(run.steps), file=folder.name + "/result.json")
    print(width, case, row["status"], failures, result["errors"][:1], flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=[1440, 390], default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=list(CASES), default=list(CASES))
    parser.add_argument("--serial-assets", action="store_true",
                        help="Serialize existing whitelisted local CSS/JS reads and fingerprint responses.")
    args = parser.parse_args()
    proof = ROOT / "artifacts" / datetime.now().strftime("task026-qa-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    rows = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in args.widths:
                for case in args.cases:
                    rows.append(exercise(browser, proof / f"{width}-{case}", width, case, args.serial_assets))
                    save(proof / "index.json", rows)
        finally:
            browser.close()
    return int(any(row["status"] != "PASS" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())
