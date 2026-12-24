"""TASK-027 export decision. No external service, model, storage injection or product imports."""
import argparse
from datetime import datetime
from decimal import Decimal, ROUND_CEILING
from hashlib import sha256
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
DEST = runpy.run_path(str(OPS / "test-route-destination-browser.py"))
QUOTE = QA["QUOTE"]  # ops/test-auto-quote-browser.py, including the server's static allowlist
BASE = "http://127.0.0.1:8875/"
VIEW = "export-quote-view.js"
PROCESS = "从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品直接出口新加坡。"
TRANSIT = "我们从广东采购包装好的咖啡成品，经海南发到新加坡，把产品卖到海外。"
QUESTION = "客户只肯按这个单价，哪条路线能按期交付，至少报多少钱？"
INPUTS = dict(currency="USD", fx="7.10", qty="100", unit="件", price="120",
              goods="70000", common="2000", labelA="直发甲QA7K8R", feeA="3000",
              labelB="中转乙QA9K3X", feeB="5000", target="15", deadline="20",
              daysA="22", daysB="17")
FIXED = {"A": ("75000", "10200", "105.64", "124.28"),
         "B": ("77000", "8200", "108.46", "127.59")}
SECOND = dict(qty="10", unit="箱", price="101", goods="700", common="0", labelA="海运丙QA2F6V",
              feeA="0", target="0", deadline="0", daysA="0")
CANARIES = ("QA7K8R", "QA9K3X", "QA2F6V")
STEPS = {
    "batch": ("qty", "unit"), "price": ("currency", "price", "fx"),
    "cost": ("goods", "common", "target"), "routeA": ("labelA", "scopeA", "feeA"),
    "routeB": ("labelB", "scopeB", "feeB"), "time": ("deadline", "daysA", "daysB"),
    "funding": ("deposit", "funds"),
}
STEP_FOR = {key: step for step, keys in STEPS.items() for key in keys}
SAVE = QA["save"]
TEST_SHA = sha256(Path(__file__).read_bytes()).hexdigest()


def numbers(text):
    normalized = re.sub(r"(?<=\d)[,，](?=\d{3}(?!\d))", "", text).replace("−", "-")
    return {Decimal(value) for value in re.findall(r"-?\d+(?:\.\d+)?", normalized)}


def decision_errors(text, winner):
    # Both prices also appear in the ledger. Its rows cannot prove the recommendation.
    head = text.strip().split("\n", 1)[0]
    name = re.escape(INPUTS["label" + winner])
    profit, floor = FIXED[winner][1], FIXED[winner][3]
    tests = {
        "按期路线": rf"{name}[^，。；\n]{{0,24}}(?:赶得上|按时|能按期|能准时|满足交期|如期)",
        "客户价未达标": r"未达|不足|低于|谈价|提价",
        "目标单价与币种": rf"USD\s*{re.escape(floor)}(?!\d)",
        "所选路线毛利": r"整批毛利",
    }
    errors = [label for label, pattern in tests.items() if not re.search(pattern, head)]
    if Decimal(profit) not in numbers(head):
        errors.append("所选路线毛利金额")
    return errors


def private_attempt(url, body):
    text = unquote(url + "\n" + (body or ""))
    return (any(marker in text for marker in CANARIES) or QUESTION in text
            or json.dumps(QUESTION, ensure_ascii=True)[1:-1] in text)


def offline():
    # Independent fixed oracles. Never use the site's calculator to predict its own result.
    factor = Decimal(INPUTS["fx"]) * Decimal(INPUTS["qty"])
    revenue = factor * Decimal(INPUTS["price"])
    discounted = factor * (1 - Decimal(INPUTS["target"]) / 100)
    if revenue != 85200:
        raise AssertionError(revenue)
    for key, expected in FIXED.items():
        cost = sum(Decimal(INPUTS[f]) for f in ("goods", "common", "fee" + key))
        break_even, floor = [(cost / f).quantize(Decimal(".01"), rounding=ROUND_CEILING)
                             for f in (factor, discounted)]
        if (cost, revenue - cost, break_even, floor) != tuple(map(Decimal, expected)):
            raise AssertionError((key, expected))
        if not (floor - Decimal(".01")) * discounted < cost <= floor * discounted:
            raise AssertionError(floor)
    if numbers("USD 127.59 / 8,200.00 / −10，200 元") != {Decimal("127.59"), 8200, -10200}:
        raise AssertionError("金额识别错误")
    if not private_attempt(BASE + "api/assistant/turn", json.dumps(INPUTS)):
        raise AssertionError("未识别敏感标记")
    if private_attempt(BASE + "api/assistant/turn", '{"scene":"routes","kind":"local"}'):
        raise AssertionError("误报本地统计")
    if not private_attempt(BASE + "api/assistant/turn", json.dumps({"question": QUESTION})):
        raise AssertionError("漏掉转义后的原问题")
    if not private_attempt(BASE + "routes.html?reference=QA7K8R", None):
        raise AssertionError("漏掉路径中的报价标记")
    sample = "中转乙QA9K3X 能按期，整批毛利 8,200 元，未达目标。至少报 USD 127.59 / 件。"
    if decision_errors(sample, "B") or not decision_errors("甲路线可行\n" + sample, "B"):
        raise AssertionError("不能仅凭明细中有正确金额就判定推荐正确")
    if not (Decimal("124.27") * discounted < 75000 <= Decimal("124.28") * discounted):
        raise AssertionError("目标价边界")
    if (Decimal(70000) / factor).quantize(Decimal(".01"), rounding=ROUND_CEILING) != Decimal("98.60"):
        raise AssertionError("零费用单价")
    if not (Decimal(130) * factor == 92300 and (Decimal(78000) / discounted).quantize(
            Decimal(".01"), rounding=ROUND_CEILING) == Decimal("129.25")):
        raise AssertionError("跨标签合并对照")
    return dict(mode="offline", status="PASS", expected=FIXED, question=QUESTION,
                browserRun=False, widths=[1440, 390], cases=list(CASES), testSHA256=TEST_SHA)


def preflight(evidence):
    routes = (ROOT / "routes.html").read_text("utf-8-sig")
    linked = set(re.findall(r'<script\b[^>]*\bsrc=["\'](?:\./|/)?(export-quote[\w-]*\.js)(?:\?[^"\']*)?["\']',
                            routes, re.I))
    if VIEW not in linked:
        raise RuntimeError("routes.html 尚未接入 export-quote-view.js，未发起任何请求")
    if not all(name in routes for name in ("export-steps.js", "export-steps.css")):
        raise RuntimeError("routes.html 尚未接入分步报价，未发起任何请求")
    files = ["routes.html", "export-quote.css", "export-steps.js", "export-steps.css", *sorted(linked)]
    for name in files:
        if "/" + name not in QUOTE["PUBLIC"] or not (ROOT / name).is_file():
            raise RuntimeError(f"{name} 尚不在本机静态白名单或文件未就绪")
    for name in files:
        conn = HTTPConnection("127.0.0.1", 8875, timeout=8)
        try:
            conn.request("GET", "/" + name)
            res = conn.getresponse()
            digest = sha256(res.read()).hexdigest()
            evidence[name] = dict(status=res.status, sha256=digest)
            if res.status != 200 or digest != sha256((ROOT / name).read_bytes()).hexdigest():
                raise RuntimeError(f"8875 的 {name} 尚未与工作目录一致")
        finally:
            conn.close()


class ExportRun(QA["Run"]):
    def new(self, story=PROCESS):
        url = QUOTE["common"]["new_order"](self.page, BASE, story)
        oid = DEST["order_id"](url)
        self.check("新单不复用旧编号", oid in self.data["orders"], False)
        self.data["orders"][oid] = story
        self.mounted(url)
        return url

    def mounted(self, url):
        expect(self.page).to_have_url(url)
        expect(self.page.locator("#export-quote")).to_be_visible()
        expect(self.page.locator("#entry")).to_be_hidden()
        expect(self.page.locator("#ledger")).to_be_hidden()
        expect(self.page.locator("#export-quote")).to_have_attribute("data-export-step", re.compile(".+"))
        expect(self.field("currency")).to_be_attached()

    def field(self, key):
        return self.page.locator("#eq-" + key)

    def go(self, step):
        host = self.page.locator("#export-quote")
        expect(host).to_have_attribute("data-export-step", re.compile(".+"))
        current = host.get_attribute("data-export-step")
        if current == "home":
            task = "timing" if step in {"time", "routeB"} else "quote"
            if step == "result" and host.locator('[data-eq-task="result"]').is_visible():
                task = "result"
            host.locator(f'[data-eq-task="{task}"]').click()
            current = {"quote": "batch", "timing": "time", "result": "result"}[task]
            expect(host).to_have_attribute("data-export-step", current)
        if current != step:
            following = {"batch": "price", "price": "cost", "cost": "routeA", "time": "routeA",
                         "routeA": "routeB"}
            if following.get(current) == step and "下一步" in self.field("next").inner_text():
                self.field("next").click()
            else:
                jump = self.field("jump")
                if jump.get_attribute("open") is None:
                    jump.locator("summary").click()
                jump.locator(f'[data-eq-step="{step}"]').click()
            expect(host).to_have_attribute("data-export-step", step)
        if step == "price":
            expect(self.field("currency")).to_be_visible()

    def show_result(self):
        self.go("result")
        expect(self.field("summary")).to_be_visible()
        details = self.field("breakdown")
        if details.get_attribute("open") is None:
            details.locator("summary").click()
        expect(self.field("result-A")).to_be_visible()

    def fill(self, **values):
        unknown = values.keys() - STEP_FOR.keys()
        if unknown:
            raise KeyError(unknown)
        for step, keys in STEPS.items():
            if values.keys().isdisjoint(keys):
                continue
            self.go(step)
            for key in keys:
                if key not in values:
                    continue
                field = self.field(key)
                expect(field).to_be_visible()
                if key in {"currency", "scopeA", "scopeB"}:
                    field.select_option(values[key])
                else:
                    field.fill(values[key])
                    field.press("Tab")
            # Check the actual visible controls after selecting a currency, which can reveal FX.
            visible = self.page.locator("#export-quote :is(input,select,textarea):visible").evaluate_all(
                "controls => controls.map(el => el.id)")
            local = step == "price" and self.field("currency").input_value() == "CNY"
            expected = ["eq-" + k for k in keys if not (k == "fx" and local)]
            self.check(step + "本页只显示本步输入", sorted(visible), sorted(expected))

    def snapshot(self, tag, focus="summary", expected=None):
        if focus in STEP_FOR:
            self.go(STEP_FOR[focus])
            self.field(focus).scroll_into_view_if_needed()
            self.capture(tag + "-输入", field=focus, issue=self.field(focus).get_attribute("aria-invalid"))
        self.show_result()
        self.field("summary" if focus in STEP_FOR else focus).scroll_into_view_if_needed()
        values = {key: self.field(key).input_value() for key in INPUTS}
        parts = {key: self.field(key).inner_text() if self.field(key).is_visible() else ""
                 for key in ("summary", "revenue", "missing", "result-A", "result-B")}
        width = self.page.evaluate("document.documentElement.scrollWidth - innerWidth")
        self.capture(tag, values=values, output=parts, overflow=width)
        self.check(tag + "无横向溢出", width <= 1, True)
        for key, value in (expected or {}).items():
            actual = values[key]
            if (value and actual and key not in {"currency", "unit", "labelA", "labelB"}
                    and re.fullmatch(r"\d+(\.\d+)?", actual) and Decimal(actual) == Decimal(value)):
                actual = value
            self.check(tag + " " + key, actual, value)
        return parts

    def contains(self, label, text, *amounts):
        actual = numbers(text)
        for expected in amounts:
            self.check(label + "应有 " + str(expected), Decimal(expected) in actual, True)

    def excludes(self, label, text, *amounts):
        actual = numbers(text)
        for expected in amounts:
            self.check(label + "不应有 " + str(expected), Decimal(expected) in actual, False)

    def timely(self, tag, winner):
        self.show_result()
        for key in FIXED:
            result = self.field("result-" + key)
            self.check(tag + key + "时效", result.get_attribute("data-on-time"), str(key == winner).lower())
            self.check(tag + key + "不达目标", result.get_attribute("data-meets-target"), "false")
        summary = self.field("summary").inner_text()
        self.check(tag + "页面结论", decision_errors(summary, winner), [])
        reply = self.ask(tag, QUESTION)
        answer = reply["answer"]
        self.check(tag + "助手首段建议", decision_errors(answer, winner), [])
        self.check(tag + "本机来源", "本机" in reply["source"], True)
        self.contains(tag, answer, FIXED[winner][-1])
        self.close_chat()
        return answer


def decision(run):
    url = run.new()
    run.fill(**INPUTS)
    out = run.snapshot("固定验算", expected=INPUTS)
    run.contains("收入", out["revenue"], 85200)
    for key in FIXED:
        run.contains(key + "成本毛利保本与目标", out["result-" + key], *FIXED[key])
        for title, value in zip(("整批成本", "整批毛利", "保本单价", "目标单价"), FIXED[key]):
            field = run.field("result-" + key).locator("dt").filter(has_text=title)
            run.contains(key + title, field.locator("..").inner_text(), value)
    before = run.timely("乙及时", "B")
    run.fill(daysA="17", daysB="22")
    changed = dict(INPUTS, daysA="17", daysB="22")
    run.snapshot("对调时效", "result-A", changed)
    after = run.timely("甲及时", "A")
    run.check("对调天数后答复须更新", after != before, True)
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(url)
    run.snapshot("同号刷新", "result-B", changed)
    run.fill(price="124.27")
    run.show_result()
    run.check("甲差一分", run.field("result-A").get_attribute("data-meets-target"), "false")
    run.fill(price="124.28")
    run.show_result()
    run.check("甲刚好够", run.field("result-A").get_attribute("data-meets-target"), "true")
    run.snapshot("目标价边界", "result-A", dict(changed, price="124.28"))
    run.fill(deadline="16")
    run.show_result()
    for key in FIXED:
        run.check(key + "逾期", run.field("result-" + key).get_attribute("data-on-time"), "false")
    head = run.ask("两路都晚", QUESTION)["answer"].split("\n", 1)[0]
    run.check("两路都晚须提示超期", bool(re.search("赶不上|超期|超过|来不及|晚|不能按期|无法按期", head)), True)
    run.check("两路都晚不承诺按期", bool(re.search("赶得上|(?<!不)能按期交付|(?<!不)保证交付", head)), False)


def missing(run):
    run.new(TRANSIT)
    single = {k: v for k, v in INPUTS.items() if k not in {"price", "daysB", "feeB", "labelB", "deadline"}}
    run.fill(**single)
    out = run.snapshot("无客户价与交期", "result-A", dict(single, price="", deadline="", feeB=""))
    run.contains("没客户价仍可算甲", out["result-A"], "105.64", "124.28")
    run.excludes("无乙报价", out["result-B"], "127.59", "108.46", "8200")
    run.check("未知交期不承诺", run.field("result-A").get_attribute("data-on-time"), None)
    answer = run.ask("缺值追问", QUESTION)["answer"]
    run.check("提示缺少交期", bool(re.search(r"交期.{0,6}(确认|未定|未知)|缺.{0,28}可用天数", answer)), True)
    run.contains("缺客户报价也能反算", answer, "124.28")
    run.excludes("缺值不复述假设", answer, "127.59", "85200", "10200")
    run.close_chat()
    run.fill(price="120", target="")
    out = run.snapshot("无目标只保本", "result-A", {"target": ""})
    run.contains("保本", out["result-A"], "105.64")
    run.excludes("无目标不报目标价", out["result-A"], "124.28")
    run.fill(common="0", feeA="0", target="0", deadline="0", daysA="0")
    zero = dict(single, price="120", common="0", feeA="0", target="0", deadline="0", daysA="0")
    run.page.reload(wait_until="domcontentloaded")
    out = run.snapshot("显式零值刷新", "result-A", zero)
    run.contains("零费用", out["result-A"], 70000, 15200, "98.60")
    run.check("零天含当天", run.field("result-A").get_attribute("data-on-time"), "true")


def invalid(run):
    run.new()
    run.fill(**INPUTS)
    for key, bad, stale in [("qty", "0", "124.28"), ("price", "0", "10200"),
                            ("fx", "7.1234567", "124.28"), ("target", "100", "124.28"),
                            ("feeA", "3,00", "124.28"), ("daysA", "-1", None)]:
        run.fill(**{key: bad})
        out = run.snapshot("错误-" + key, key)
        run.check(key + "指出无效输入", run.field(key).get_attribute("aria-invalid"), "true")
        if stale:
            run.excludes(key + "无旧数字", out["result-A"], stale)
        else:
            run.check("负天数不承诺", run.field("result-A").get_attribute("data-on-time"), None)
        run.fill(**{key: INPUTS[key]})
        run.check(key + "恢复", run.field(key).get_attribute("aria-invalid") == "true", False)
    text = "直发<b>QA7K8R</b>"
    run.fill(labelA=text)
    out = run.snapshot("路线名按纯文本", "result-A", {"labelA": text})
    run.check("不解析路线名标记", "QA7K8R" in out["result-A"] and "<b>" in out["result-A"], True)
    run.check("不产生标记元素", run.page.locator("#export-quote b").filter(has_text="QA7K8R").count(), 0)
    run.contains("恢复后的目标价", out["result-A"], "124.28")


def concurrent(run):
    original = run.page
    url = run.new()
    run.fill(**INPUTS)
    run.snapshot("甲标签初填", expected=INPUTS)
    sibling = original.context.new_page()
    sibling.on("pageerror", lambda error: run.data["errors"].append(str(error)))
    sibling.goto(url, wait_until="domcontentloaded")
    other = ExportRun(sibling, run.folder, run.data)
    other.mounted(url)
    other.snapshot("乙标签同单", expected=INPUTS)
    other.go("price")
    other.field("price").click()
    # A click on the invitation's pause button would itself take focus.
    if run.data["width"] < 600:
        sibling.remove_locator_handler(sibling.locator("#tariff-companion .companion-invitation:visible"))
    active = lambda: sibling.evaluate("document.activeElement?.id || document.activeElement?.tagName")
    before = active()
    other.check("编辑前乙标签焦点", before, "eq-price")
    run.fill(feeB="6000")
    during = active()
    sibling.bring_to_front()
    expect(other.field("feeB")).to_have_value("6000")
    after = active()
    other.capture("更新后焦点", before=before, during=during, after=after)
    other.check("跨标签更新保留焦点", after, "eq-price")
    other.pause_prompts()
    other.fill(price="130")
    merged = dict(INPUTS, price="130", feeB="6000")
    original.bring_to_front()
    expect(run.field("price")).to_have_value("130")
    for tab, label in ((run, "甲"), (other, "乙")):
        tab.page.bring_to_front()
        tab.page.reload(wait_until="domcontentloaded")
        tab.mounted(url)
        out = tab.snapshot(label + "合并后刷新", "result-B", merged)
        tab.contains("改价后总收入", out["revenue"], 92300)
        tab.contains("乙路线新费用", out["result-B"], 78000, 14300, "129.25")


def orders(run):
    p = run.page
    first = run.new()
    run.fill(**INPUTS)
    run.timely("原单决策", "B")
    second = run.new(TRANSIT)
    clean = dict(currency="CNY", price="", goods="", feeA="", feeB="", qty="")
    out = run.snapshot("第二单空白", expected=clean)
    run.excludes("不带旧报价", " ".join(out.values()), "85200", "124.28", "127.59")
    run.fill(**SECOND)
    out = run.snapshot("第二单人民币", "result-A", SECOND)
    run.contains("第二单按人民币", out["result-A"], 700, 310, 70)
    reply = run.ask("第二单决策", QUESTION)
    run.contains("第二单底价", reply["answer"], 70)
    run.check("第二单按人民币元每箱", bool(re.search(r"CNY\s*70(?:\.00)?\s*/\s*箱", reply["answer"])), True)
    run.excludes("不混用首单底价", reply["answer"], "124.28", "127.59")
    run.check("不展示首单敏感标记", any(c in p.locator("#companion-panel").inner_text()
                                         for c in CANARIES[:2]), False)
    run.close_chat()
    for url, label, values in [(first, "重开第一单", INPUTS), (second, "重开第二单", SECOND)]:
        p.goto(url, wait_until="domcontentloaded")
        run.mounted(url)
        run.snapshot(label, expected=values)


def scope(run):
    p = run.page
    url = run.new()
    run.fill(**INPUTS)
    if not p.locator("#goods [data-id=clove]").is_visible():
        p.locator("#export-examples > summary").click()
    p.locator("#goods [data-id=clove]").click()
    expect(p.locator("#ledger table")).to_be_visible()
    expect(p.locator("#export-quote")).to_be_hidden()
    run.capture("教学不显示本单报价")
    if not p.locator("#goods [data-id=own]").is_visible():
        p.locator("#export-examples > summary").click()
    p.locator("#goods [data-id=own]").click()
    run.mounted(url)
    run.snapshot("返回本单", expected=INPUTS)
    if not p.locator("[data-route-check]").is_visible():
        p.locator("#export-help > summary").click()
    p.locator("[data-route-check]").click()
    report = p.locator("#quickConclDoc")
    expect(report).to_contain_text(PROCESS)
    run.check("出口报告同号", DEST["order_id"](p.url), DEST["order_id"](url))
    run.capture("原单报告", report=report.inner_text())
    p.locator('#controls [data-action="back"]').click()
    expect(p.locator("body")).to_have_attribute("data-page", "1")
    DEST["select_flow"](p, "mainland")
    QUOTE["common"]["routes"](p)
    expect(p).to_have_url(url)
    expect(p.locator("#entry")).to_be_visible()
    expect(p.locator("#export-quote")).to_be_hidden()
    run.capture("改内销不套用出口决策")
    reply = run.ask("内销不答旧报价", QUESTION)
    run.excludes("内销不套用出口报价", reply["answer"], "124.28", "127.59", "85200")
    run.close_chat()
    p.locator("#resume-journey").click()
    expect(p.locator("body")).to_have_attribute("data-page", "1")
    DEST["select_flow"](p, "export")
    QUOTE["common"]["routes"](p)
    run.mounted(url)
    run.snapshot("重新出口恢复原单", expected=INPUTS)


CASES = dict(decision=decision, missing=missing, invalid=invalid,
             concurrent=concurrent, orders=orders, scope=scope)


def exercise(browser, proof, width, case):
    folder = proof / f"{width}-{case}"
    folder.mkdir()
    data = dict(case=case, width=width, started=datetime.now().isoformat(), orders={},
                browser=browser.version, testSHA256=TEST_SHA, checks=[], steps=[],
                errors=[], assets={}, blockedAttempts={}, privateAttempts=0)
    p = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = p.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = ExportRun(p, folder, data)

    def observe(req):
        target = urlsplit(req.url)
        if private_attempt(req.url, req.post_data):
            data["privateAttempts"] += 1
        if (not req.url.startswith(BASE) or target.path not in QUOTE["PUBLIC"]
                or req.method not in {"GET", "HEAD"}):
            # Never store request bodies. The shared context blocks these attempts.
            key = req.method + " " + (target.path if req.url.startswith(BASE) else "off-origin")
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    ctx.on("request", observe)
    try:
        CASES[case](run)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not p.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("未尝试外传标记或原问题", data["privateAttempts"], 0)
        run.check("已加载出口视图", "/" + VIEW in data["assets"], True)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        status = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        data.update(status=status, finished=datetime.now().isoformat())
        SAVE(folder / "result.json", data)
    print(width, case, status, failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=status, failed=failed, checks=len(data["checks"]),
                orders=len(data["orders"]), screenshots=len(data["steps"]),
                questions=sum("question" in item for item in data["steps"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline-check", action="store_true", help="Validate independent fixtures. No browser or HTTP.")
    parser.add_argument("--widths", nargs="+", choices=(1440, 390), type=int, default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=list(CASES), default=list(CASES))
    args = parser.parse_args()
    proof = ROOT / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    SAVE(proof / "offline.json", offline())
    print("PASS offline fixtures (no browser or network)", flush=True)
    if args.offline_check:
        return 0
    result = dict(status="PREFLIGHT", assets={}, runs=[])
    try:
        preflight(result["assets"])
    except (OSError, RuntimeError) as exc:
        result.update(status="BLOCKED", reason=str(exc))
        SAVE(proof / "index.json", result)
        print("BLOCKED", exc, flush=True)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            result["status"] = "RUNNING"
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    result["runs"].append(exercise(browser, proof, width, case))
                    SAVE(proof / "index.json", result)
        finally:
            browser.close()
    ok = all(r["status"] == "PASS" for r in result["runs"])
    result["status"] = "PASS" if ok else "FAIL"
    SAVE(proof / "index.json", result)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
