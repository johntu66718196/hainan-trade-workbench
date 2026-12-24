"""TASK-027. Black-box export delivery calendar on the 8875 static Chrome preview."""
import argparse
from datetime import date, datetime, timedelta
from decimal import Decimal
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
TEST = runpy.run_path(str(OPS / "test-export-decision-browser.py"))
QA, QUOTE, SAVE, BASE = (TEST[k] for k in ("QA", "QUOTE", "SAVE", "BASE"))
INPUTS, SECOND = dict(TEST["INPUTS"]), dict(TEST["SECOND"])
FILES = ("export-schedule.js", "export-schedule-questions.js", "export-schedule-view.js",
         "export-schedule.css", "export-steps.js", "export-quote-assistant.js")
TEST_SHA = sha256(Path(__file__).read_bytes()).hexdigest()
READY, DUE = "2027-03-05", "2027-03-21"
QUESTIONS = ("图纸晚了四天，交期还赶得上吗？", "截止日不变，验收再用两天", "如果按装运算呢？")
ENGLISH = dict(item="Roasted coffee beans", place="Jurong warehouse", offer="128", until="2033-01-02",
               basis="Delivered to the named warehouse", start="receipt of advance and confirmed drawings",
               payment="20% advance, balance after receipt")
POINTS = {"receipt": "预计签收", "acceptance": "预计验收", "included": "预计验收", "shipment": "确认装运"}
DATES = ["ready", "due"]
FIELDS = {"receipt": ["point"], "acceptance": ["point", "acceptDays"], "included": ["point"],
          "shipment": ["point", "shipA", "shipB"]}
# A date pair, A/B spans, then (date, slack) for each route. These are fixed business answers.
BOUNDARIES = [
    ("闰年", "2028-02-28", "2028-03-01", (2, 1), [("2028-03-01", 0), ("2028-02-29", 1)]),
    ("世纪平年", "1900-02-28", "1900-03-01", (1, 0), [("1900-03-01", 0), ("1900-02-28", 1)]),
    ("跨年", "2027-12-31", "2028-01-01", (1, 2), [("2028-01-01", 0), ("2028-01-02", -1)]),
    ("当天", READY, READY, (0, 1), [(READY, 0), ("2027-03-06", -1)]),
    ("已逾期", READY, "2027-03-03", (0, 1), [(READY, -2), ("2027-03-06", -3)]),
    ("日期上限", "9999-12-30", "9999-12-31", (1, 2), [("9999-12-31", 0), None]),
]


def oracle(ready, due, spans, extra=0):
    start = date.fromisoformat(ready)
    available = (date.fromisoformat(due) - start).days
    rows = []
    for span in spans:
        try:
            days = span + extra
            rows.append(((start + timedelta(days=days)).isoformat(), available - days))
        except OverflowError:
            rows.append(None)
    return available, rows


def private_attempt(url, body):
    packet = unquote(url + "\n" + (body or ""))
    return TEST["private_attempt"](url, body) or any(
        s in packet or json.dumps(s)[1:-1] in packet
        for s in (*QUESTIONS, TEST["PROCESS"], TEST["TRANSIT"], ENGLISH["payment"], ENGLISH["start"]))


def compact(text):
    return re.sub(r"\s+", "", text)


def offline():
    base = TEST["offline"]()
    if BASE != "http://127.0.0.1:8875/" or [INPUTS[k] for k in ("deadline", "daysA", "daysB")] != ["20", "22", "17"]:
        raise AssertionError("本机预览或交期基准已变")
    receipt = oracle(READY, DUE, (22, 17))
    inspection = oracle(READY, DUE, (22, 17), 2)
    shipment = oracle(READY, DUE, (12,))
    if receipt != (16, [("2027-03-27", -6), ("2027-03-22", -1)]):
        raise AssertionError(receipt)
    if inspection != (16, [("2027-03-29", -8), ("2027-03-24", -3)]):
        raise AssertionError(inspection)
    if shipment != (16, [("2027-03-17", 4)]) or int(INPUTS["deadline"])-4 != receipt[0]:
        raise AssertionError(shipment)
    for name, start, due, spans, expected in BOUNDARIES:
        if oracle(start, due, spans)[1] != expected:
            raise AssertionError(name)
    if max(map(len, FIELDS.values())) != 3 or len(DATES) != 2:
        raise AssertionError("日历问题数量不符")
    if Decimal(ENGLISH["offer"]) * Decimal(INPUTS["qty"]) != 12800 or INPUTS["price"] != "120":
        raise AssertionError("报价与客户还价须分开")
    for question in QUESTIONS:
        if not private_attempt(BASE, json.dumps({"question": question})):
            raise AssertionError("缺少原话外发检测")
    return dict(status="PASS", browserRun=False, network=False, script=TEST_SHA, cases=list(CASES), boundaries=BOUNDARIES,
                questions=QUESTIONS, receipt=receipt, inspection=inspection, shipmentB=shipment,
                input=INPUTS, english=ENGLISH, quantity=100, offeredUSD=128, totalUSD=12800, base=base)


def preflight(evidence):
    routes = (ROOT / "routes.html").read_text("utf-8-sig")
    for name in FILES:
        if name not in routes or "/" + name not in QUOTE["PUBLIC"] or not (ROOT / name).is_file():
            raise RuntimeError(f"{name} 尚未接入 routes.html 或静态白名单。未启动浏览器")
    TEST["preflight"](evidence)
    for name in FILES:
        conn = HTTPConnection("127.0.0.1", 8875, timeout=8)
        try:
            conn.request("GET", "/" + name)
            reply = conn.getresponse()
            digest = sha256(reply.read()).hexdigest()
            evidence[name] = dict(status=reply.status, sha256=digest)
            if reply.status != 200 or digest != sha256((ROOT / name).read_bytes()).hexdigest():
                raise RuntimeError(f"{name} 与 8875 静态内容不一致")
        finally:
            conn.close()


HIT = """e=>{
  const r=e.getBoundingClientRect(),blocked=[];
  for(const u of [.12,.5,.88]) for(const v of [.15,.5,.85]){
    const x=r.left+u*r.width,y=r.top+v*r.height,t=document.elementFromPoint(x,y);
    if(!e.contains(t))blocked.push({x,y,top:t?.id||t?.className||t?.tagName||"outside"});
  }
  return {hits:9-blocked.length,blocked,rect:r.toJSON(),disabled:!!e.disabled,
    inside:r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight};
}"""


class CalendarRun(TEST["ExportRun"]):
    def pause_prompts(self):
        # Retain the actual assistant invitation while measuring the first visible step.
        pass

    def mounted(self, url):
        super().mounted(url)
        self.url = url
        self.host = self.page.locator("#export-quote")
        self.panel = self.host.locator("#eq-calendar")
        self.output = self.panel.locator("[data-calendar-result]")
        self.assistant = self.page.locator("#tariff-companion").element_handle()
        self.check("首页无常驻日历", self.panel.is_visible(), False)
        self.check("交期外不显示日期入口", self.field("check-dates").is_visible(), False)

    def control(self, key):
        return self.panel.locator(f'[data-calendar-field="{key}"]')

    def prices(self):
        return {k: self.field(k).input_value() for k in TEST["STEP_FOR"]}

    def identity(self, tag):
        self.check(tag + "原单号", self.page.url, self.url)
        self.check(tag + "单一助手", self.page.locator("#tariff-companion").count(), 1)
        self.check(tag + "同一个助手", self.assistant.evaluate(
            "e=>e===document.querySelector('#tariff-companion')"), True)
        self.check(tag + "助手仍可见", self.page.locator("#tariff-companion").is_visible(), True)
        self.check(tag + "原报价逐栏不变", self.prices(), self.before)

    def hit(self, tag, item, click=False):
        expect(item).to_be_visible()
        reading = item.evaluate(HIT)
        self.data.setdefault("samples", []).append(dict(label=tag, **reading))
        direct = reading["inside"] and reading["hits"] == 9 and not reading["disabled"]
        self.check(tag + "首屏九点命中", direct, True)
        if click:
            if direct:
                r = reading["rect"]
                tap = self.page.touchscreen.tap if self.data["width"] == 390 else self.page.mouse.click
                tap(r["left"] + r["width"]/2, r["top"] + r["height"]/2)
            else:
                self.capture(tag + "首屏失败", geometry=reading)
                item.click()  # Ordinary interaction only. The accessibility failure is retained.

    def frame(self, tag, fields):
        expect(self.panel).to_be_visible()
        self.page.wait_for_timeout(320)
        self.identity(tag)
        visible = self.host.locator("input:visible,select:visible,textarea:visible").evaluate_all(
            "els=>els.map(e=>({key:e.dataset.calendarField||e.id||e.name,value:e.value}))")
        self.check(tag + "只问本步", [x["key"] for x in visible], fields)
        self.check(tag + "最多三问", len(visible) <= 3, True)
        self.check(tag + "原导航已收起", self.host.locator(
            "#eq-next:visible,#eq-back:visible,#eq-jump:visible,#eq-check-dates:visible").count(), 0)
        self.check(tag + "无横溢", self.page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), True)
        raw = self.output.inner_text()
        self.capture(tag, fields=visible, output=raw, text=self.panel.inner_text(),
                     scroll=self.page.evaluate("scrollY"), invitation=self.page.locator(".companion-invitation").is_visible())
        for key in fields:
            self.hit(tag + key, self.control(key))
        for key in ("exit", "next" if fields == DATES else "back"):
            self.hit(tag + key, self.panel.locator(f"[data-calendar-{key}]"))
        return compact(raw)

    def action(self, key):
        self.hit(key, self.panel.locator(f"[data-calendar-{key}]"), True)

    def open(self, tag):
        self.go("time")
        self.page.wait_for_timeout(320)
        self.identity(tag)
        expect(self.field("check-dates")).to_be_visible()
        self.check(tag + "日期入口仍只有交期三问", self.host.locator(
            "input:visible,select:visible,textarea:visible").count(), 3)
        self.capture(tag + "交期页", text=self.host.inner_text())
        self.hit(tag + "打开", self.field("check-dates"), True)
        self.frame(tag + "日期页", DATES)
        self.check(tag + "第零天自然日", all(text in compact(self.panel.inner_text())
                   for text in ("自然日", "第0天")), True)
        self.check(tag + "未带入旧日期", [self.control(k).input_value() for k in DATES], ["", ""])
        self.check(tag + "无旧结论", self.output.inner_text().strip(), "")

    def submit(self, ready=READY, due=DUE):
        self.control("ready").fill(ready)
        self.control("due").fill(due)
        self.entered_dates = [ready, due]
        self.action("next")
        expect(self.control("point")).to_be_visible()

    def close(self, tag):
        self.action("exit")
        expect(self.panel).to_be_hidden()
        expect(self.host).to_have_attribute("data-export-step", "time")
        expect(self.field("check-dates")).to_be_visible()
        self.identity(tag)
        self.capture(tag + "返回原交期", values=self.prices())

    def results(self, tag, point, available, expected):
        self.frame(tag, FIELDS[point])
        self.check(tag + "交付节点", self.control("point").input_value(), point)
        heading = compact(self.output.locator(".calendar-window").inner_text())
        self.check(tag + "可用天数", (f"可用{available}天" if available >= 0 else
                   f"起算日晚于截止日{-available}天") in heading, True)
        for key, stamp in zip(DATES, self.entered_dates):
            self.check(tag + key + "日期回显", self.control(key).input_value() == stamp and stamp in heading, True)
        rows = self.output.locator("dl > div").evaluate_all(
            """els=>els.map(e=>[e.querySelector('dt').innerText,e.querySelector('dd').innerText])""")
        self.steps[-1]["rows"] = rows
        for side, wanted in zip("AB", expected):
            candidates = [compact(v) for title, v in rows if side in compact(title).split("·")[0]]
            self.check(tag + side + "唯一路线", len(candidates), 1)
            value = candidates[0] if candidates else ""
            if isinstance(wanted, str):
                self.check(tag + side + "待核原因", bool(re.search(wanted, value)), True)
                self.check(tag + side + "不承诺", bool(re.search(r"\d{4}-\d\d-\d\d|提前\d|晚\d|截止当天", value)), False)
            else:
                stamp, slack = wanted
                status = f"晚{-slack}天" if slack < 0 else f"提前{slack}天" if slack else "截止当天"
                self.check(tag + side + "日期与早晚", value, POINTS[point] + stamp + status)

    def start(self, values=None):
        self.new()
        self.fill(**(INPUTS if values is None else values))
        self.before = self.prices()
        self.check("基准报价已填写", all(self.before[k] == v or (
            re.fullmatch(r"\d+(\.\d+)?", v) and self.before[k] and Decimal(self.before[k]) == Decimal(v))
            for k, v in (INPUTS if values is None else values).items()), True)
        self.capture("本单原报价", prices=self.before)


def nodes(run):
    run.start()
    run.snapshot("日历前", expected=INPUTS)
    run.open("初次")
    run.action("next")
    error = run.frame("空日期留在第一步", DATES)
    run.check("缺起算日提示", "起算" in error, True)
    run.control("ready").fill(READY)
    run.action("next")
    run.check("缺截止日提示", "截止" in run.frame("空截止日", DATES), True)
    run.submit()
    run.results("实际日期签收", "receipt", 16, [("2027-03-27", -6), ("2027-03-22", -1)])
    run.control("point").select_option("acceptance")
    error = run.frame("验收空白", FIELDS["acceptance"])
    run.check("验收天数未填不代入零", "验收" in error and "2027-" not in error, True)
    for value in ("-1", "2.5", "100000"):
        run.control("acceptDays").fill(value)
        text = run.frame("非法验收" + value, FIELDS["acceptance"])
        run.check("拒绝验收" + value, bool(text) and "2027-" not in text, True)
    for count in (0, 2):
        run.control("acceptDays").fill(str(count))
        available, expected = oracle(READY, DUE, (22, 17), count)
        run.results(f"另验收{count}天", "acceptance", available, expected)
    run.control("point").select_option("included")
    run.results("全程已含验收", "included", 16, [("2027-03-27", -6), ("2027-03-22", -1)])
    run.control("point").select_option("shipment")
    run.results("装运日期未知", "shipment", 16, ["核实装运日", "核实装运日"])
    run.control("shipB").fill("2027-03-17")
    run.results("只确认B装运", "shipment", 16, ["核实装运日", ("2027-03-17", 4)])
    run.control("shipA").fill("2027-03-04")
    run.results("装运早于起算", "shipment", 16, ["早于起算", ("2027-03-17", 4)])
    run.control("shipA").fill(DUE)
    run.results("截止当天装运", "shipment", 16, [(DUE, 0), ("2027-03-17", 4)])
    run.action("back")
    run.frame("回到日期", DATES)
    run.check("回退两日期", [run.control(k).input_value() for k in DATES], [READY, DUE])
    run.submit(READY, "2027-03-22")
    run.control("point").select_option("receipt")
    run.results("修改截止日", "receipt", 17, [("2027-03-27", -5), ("2027-03-22", 0)])
    run.close("返回后")
    run.snapshot("日历后", expected=INPUTS)


def limits(run):
    run.start()
    run.open("日期下界")
    run.control("ready").fill("1899-12-31")
    run.control("due").fill("1900-01-01")
    run.action("next")
    run.check("1900年前不计算", "起算" in run.frame("下界外", DATES), True)
    run.close("下界退出")
    for name, ready, due, spans, expected in BOUNDARIES:
        run.fill(daysA=str(spans[0]), daysB=str(spans[1]))
        run.before = run.prices()
        run.open(name)
        run.submit(ready, due)
        available = (date.fromisoformat(due) - date.fromisoformat(ready)).days
        run.results(name, "receipt", available, [row or "超出" for row in expected])
        run.close(name)


def scope(run):
    run.start()
    for state, label in (("partial", "只到港"), ("unknown", "范围未核"), ("full", "恢复全程")):
        run.fill(scopeB=state)
        run.before = run.prices()
        run.check(label + "范围已选", run.before["scopeB"], state)
        run.open(label)
        run.submit()
        for point, extra in (("receipt", 0), ("acceptance", 2), ("included", 0)):
            run.control("point").select_option(point)
            if point == "acceptance":
                run.control("acceptDays").fill("2")
            available, expected = oracle(READY, DUE, (22, 17), extra)
            if state != "full":
                expected[1] = "未确认.*全程"
            run.results(label + point, point, available, expected)
        run.close(label)
        run.snapshot(label + "不改费用和天数", expected=INPUTS)


def orders(run):
    run.start()
    first, raw = run.url, run.before
    run.open("原单")
    run.submit()
    run.control("point").select_option("acceptance")
    run.control("acceptDays").fill("2")
    run.results("刷新前", "acceptance", 16, [("2027-03-29", -8), ("2027-03-24", -3)])
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(first)
    run.identity("同号刷新")
    run.open("同号刷新")
    run.submit()
    run.control("point").select_option("shipment")
    run.control("shipB").fill("2027-03-17")
    run.results("切单前", "shipment", 16, ["核实装运日", ("2027-03-17", 4)])
    second = run.new(TEST["TRANSIT"])
    run.check("新单无旧价格和交期", [run.field(k).input_value() for k in ("price", "deadline", "daysB")], [""] * 3)
    run.fill(**SECOND)
    run.before = run.prices()
    run.open("第二单")
    run.submit("2028-05-02", "2028-05-02")
    run.results("第二单当天签收", "receipt", 0, [("2028-05-02", 0), "补全程天数"])
    run.control("point").select_option("shipment")
    run.results("第二单未确认装运", "shipment", 0, ["核实装运日", "核实装运日"])
    run.check("第二单未带旧装运日", run.control("shipB").input_value(), "")
    run.check("第二单无原路线", not any(c in run.panel.inner_text() for c in TEST["CANARIES"][:2]), True)
    run.close("第二单")
    run.snapshot("第二单保留零天", expected=SECOND)
    run.page.goto(first, wait_until="domcontentloaded")
    run.mounted(first)
    run.before = raw
    run.open("切回首单")
    run.close("重开首单")
    run.snapshot("首单仍在", expected=INPUTS)
    run.check("真实不同编号", second != first, True)


def english(run):
    p = run.page
    run.field("back" if run.field("back").inner_text() == "换个问题" else "home").click()
    p.locator('[data-eq-task="letter"]').click()

    def letter(key):
        return p.locator("#letter-" + key)

    def section(step):
        expect(run.host).to_have_attribute("data-export-step", step)
        fields = run.host.locator("input:visible,select:visible,textarea:visible")
        run.check(step + "最多三问", fields.count() <= 3, True)
        run.check(step + "日历不干扰", run.field("check-dates").is_visible() or run.panel.is_visible(), False)
        run.identity(step)

    section("recipient")
    letter("kind").select_option("customer")
    letter("lang").select_option("en")
    for name, keys in (("cargo", ("item", "place")), ("offer", ("offer", "until")),
                       ("terms", ("basis", "start", "payment"))):
        run.field("next").click()
        section(name)
        if name == "offer":
            letter("via").select_option("B")
            run.check("报价不预填还价", letter("offer").input_value(), "")
        for key in keys:
            letter(key).fill(ENGLISH[key])
        run.capture("英文报价" + name, text=run.host.inner_text())
    run.field("next").click()
    section("preview")
    expect(letter("preview")).to_be_visible()
    text = letter("preview").inner_text()
    run.capture("英文客户报价", preview=text)
    run.check("单件数量和报价沿用同一英文单位", "100 pcs" in text and "/ pcs" in text and "件" not in text, True)
    for token in ("Indicative quotation", ENGLISH["item"], ENGLISH["place"], ENGLISH["until"],
                  "USD 128.00", "Total USD 12,800.00", "17 calendar days", ENGLISH["payment"]):
        run.check("英文草稿含" + token, token in text, True)
    for token in (*TEST["CANARIES"], "127.59", "124.28", "120.00", "2027-03-", "16 calendar days",
                  "19 calendar days", "70,000", "77,000", "毛利"):
        run.check("不混入假设及内部数据" + token, token in text, False)


def conversation(run):
    run.start()
    run.open("助手前")
    run.submit()
    run.control("point").select_option("acceptance")
    run.control("acceptDays").fill("2")
    run.results("助手前验收", "acceptance", 16, [("2027-03-29", -8), ("2027-03-24", -3)])
    run.close("对话前")
    for i, original in enumerate(QUESTIONS):
        tag = f"助手第{i+1}问"
        reply = run.ask(tag, original)
        run.identity(tag)
        run.check(tag + "本机来源", "本机" in reply["source"], True)
        run.check(tag + "连续原句", run.page.locator(
            "#companion-panel .companion-turn .companion-question").all_inner_texts(), list(QUESTIONS[:i+1]))
        answer = compact(reply["answer"])
        if i == 0:
            run.check("先问是否顺延", "截止" in answer and "顺延" in answer, True)
            run.check("不按原20天承诺", not re.search(r"提前3天|余3天|赶得上|能按期", answer), True)
        elif i == 1:
            run.check("延误不顺延剩16天", "可用16天" in answer, True)
            for route, days, late in (("A", 24, 8), ("B", 19, 3)):
                pattern = rf"方案{route}[^。]*第{days}天[^。]*验收[^。]*晚{late}天"
                run.check(route + "验收期限", bool(re.search(pattern, answer)), True)
        else:
            run.check("装运另核实", "装运" in answer and bool(re.search("确认|核实|哪天", answer)), True)
            run.check("不把签收或备妥当装运", not re.search(r"第\d+天|预计\d{4}-|提前4天", answer), True)
    run.close_chat()
    run.snapshot("助手未改报价", expected=INPUTS)
    english(run)
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(run.url)
    run.identity("英文预览后刷新")
    run.snapshot("报价原值", expected=INPUTS)


CASES = dict(nodes=nodes, limits=limits, scope=scope, orders=orders, conversation=conversation)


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
    run = CalendarRun(p, folder, data)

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
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        for name in FILES:
            run.check("本机已加载 " + name, "/" + name in data["assets"], True)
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
    proof = ROOT / "artifacts" / (datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f") + f"-{os.getpid()}")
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
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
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
