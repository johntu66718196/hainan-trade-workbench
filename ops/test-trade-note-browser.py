"""TASK-027. Check on-demand internal comparisons, quotes and clipboard isolation. --offline-check needs no server."""
import argparse
import json
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from hashlib import sha256
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
FX = runpy.run_path(str(OPS / "test-export-exchange-browser.py"))
CAL, QA, QUOTE, BASE, SAVE, HINTS, UNIT, EX = (FX[k] for k in ("CAL", "QA", "QUOTE", "BASE", "SAVE", "HINTS", "UNIT", "EX"))
ACTION = HINTS["ACTIONS"]
TRIAL = ACTION["TRIAL"]
SUPPLY = TRIAL["SUPPLY"]
I = dict(ACTION["OFFER"])
T = dict(FX["ORDERS"]["T"], labelA="QA-T-港", labelB="QA-T-仓")
F = dict(CAL["INPUTS"])
CASES = {"I": I, "T": T, "F": F}
STORIES = dict(FX["STORIES"], I=SUPPLY["STORY"])
DATES = dict(ready=CAL["READY"], due=CAL["DUE"], point="acceptance", acceptDays="2")
EXCHANGE = dict(zip(FX["FIELDS"], FX["TRIALS"]["T-fee"]))
PRIVATE = (*STORIES.values(), *(row[k] for row in CASES.values() for k in ("labelA", "labelB")),
           I["item"], I["place"], "密封轴承", "6205-2RS", "裕廊仓", "球阀", "压力表", "图纸晚了",
           "Pressure gauges", "Jurong warehouse", "同图号", "账号", "联系人")
COMMON = ("trade-note.js", "trade-note-view.js", "trade-note.css")
PURCHASE = ("import-offers.js", "import-offers-view.js", "import-offers-trial.js")
SALE = ("export-quote.js", "export-steps.js", "export-schedule-view.js", "export-exchange-view.js")
ASSETS = {k: COMMON + (PURCHASE if k == "I" else SALE) for k in CASES}


def compact(text):
    return re.sub(r"[\s,，]", "", text)


def markers(packet):
    hits = FX["markers"](packet)
    decoded = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    plain = compact(decoded).casefold()
    if any(compact(v).casefold() in plain for v in PRIVATE):
        hits.append("原话、货物或自定义名称")
    if re.search(r"仅供内部核对|请采购核实|本次假设|49548元|21300元|13880元|127\.59|内部核对单", plain):
        hits.append("核对单或内部金额")
    return hits


def calculations():
    def amount(side, field):
        return Decimal(I[field + side])

    totals, advances = [], []
    for side in "AB":
        goods = Decimal(I["qty"]) * amount(side, "price") * amount(side, "fx")
        delivery = sum(amount(side, key) for key in ("freight", "insurance", "port", "truck", "tax"))
        totals.append(goods + delivery + Decimal(I["common"]))
        advances.append(goods * amount(side, "advance") / 100)
    revenues, profits, margins = [], [], []
    for raw, price, trial in ((T, T["price"], False), (T, T["price"], True), (F, F["price"], False), (F, "128", False)):
        total = Decimal(raw["qty"]) * Decimal(price)
        cost = sum(Decimal(raw[k]) for k in ("goods", "common", "feeB"))
        revenue = total * Decimal(raw["fx"])
        if trial:
            revenue = Decimal(EXCHANGE["cny"]) + (total - Decimal(EXCHANGE["fixed"])) * Decimal(EXCHANGE["rate"])
            cost += Decimal(EXCHANGE["fee"])
        profit = revenue - cost
        revenues.append(revenue)
        profits.append(profit)
        margins.append(str((profit * 100 / revenue).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)))
    gap = revenues[0] - profits[0] - Decimal(T["funds"])
    floor = (sum(Decimal(F[k]) for k in ("goods", "common", "feeB")) / (1 - Decimal(F["target"]) / 100)
             / Decimal(F["qty"]) / Decimal(F["fx"])).quantize(Decimal(".01"), rounding=ROUND_CEILING)
    receipt = date.fromisoformat(DATES["ready"]) + timedelta(days=int(F["daysB"]))
    accepted = receipt + timedelta(days=int(DATES["acceptDays"]))
    rush = [totals[1] + fee for fee in (1000, 1500)]
    facts = dict(totals=totals, advances=advances, firstDelta=advances[1]-advances[0], tie=totals[0]-totals[1],
                 rush=rush, delta=[v-totals[0] for v in rush], revenues=revenues, profits=profits, margins=margins,
                 gaps=[gap-revenues[0]*Decimal(T["deposit"])/100, gap], fxLoss=profits[0]-profits[1], floor=str(floor),
                 receipt=str(receipt), accepted=str(accepted), late=(accepted-date.fromisoformat(DATES["due"])).days)
    if facts != dict(totals=[75000, 73860], advances=[18612, 68160], firstDelta=49548, tie=1140,
                     rush=[74860, 75360], delta=[-140, 360], revenues=[93600, 92448, 85200, 90880],
                     profits=[12300, 11048, 8200, 13880], margins=["13.14", "11.95", "9.62", "15.27"],
                     gaps=[2580, 21300], fxLoss=1252, floor="127.59", receipt="2027-03-22", accepted="2027-03-24", late=3):
        raise AssertionError(facts)
    return json.loads(json.dumps(facts, default=int))


def expected(key):
    if key in ("I", "I1", "I2"):
        need = ["只有甲能按期验收", "1200套", "最迟第20天验收", "甲75000元第18天验收余2天",
                "乙73860元第22天验收晚2天", "乙少1140元", "乙首笔多付49548元", "请采购核实"]
        if key == "I":
            return need + ["甲首付18612元", "乙首付68160元"], ["本次假设", "74860元", "75360元"]
        need += ["本次假设", "第20天验收当天到期", "加急费到1140元时两家持平", "原报价未改"]
        if key == "I1":
            return need + ["乙另付1000元到厂合计74860元", "乙比甲便宜140元"], ["75360元", "贵360元"]
        return need + ["乙另付1500元到厂合计75360元", "乙比甲贵360元"], ["74860元", "便宜140元"]
    if key in ("T", "FX"):
        need = ["600只", "客户价EUR20/只", "A只到港", "B16天刚好到限", "请财务"]
        deny = ["14天", "78600元", "已到账", "已收", "交期宽裕"]
        if key == "T":
            return (need + ["93600元", "B成本81300元毛利12300元毛利率13.14%达到12%", "预付20%手头60000元",
                            "首款先到可另用时差2580元", "未到或手头已含首款时差21300元"],
                    deny + ["本次假设", "11048元", "11.95%", "7.68"])
        return (need + ["本次假设", "EUR2400合18720元", "余款EUR9600按7.68", "手续费100元", "92448元",
                        "B成本81400元毛利11048元毛利率11.95%未达12%", "比原报价少1252元"],
                deny + ["2580元", "21300元", "13.14%", "12300元"])
    if key not in ("F", "D", "U"):
        raise ValueError(key)
    need = ["100件", "请销售"]
    deny = ["EUR", "换汇后"]
    if key == "U":
        need += ["客户价USD128/件", "90880元", "B成本77000元毛利13880元毛利率15.27%达到15%"]
        deny += ["USD120", "127.59", "9.62%", "85200元"]
    else:
        need += ["客户价USD120/件", "85200元", "B成本77000元毛利8200元毛利率9.62%未达15%", "至少USD127.59"]
        deny += ["USD128", "15.27%"]
    if key == "F":
        return need + ["A22天晚2天", "B17天期限内可达"], deny + ["本次假设", "2027-03-24"]
    return (need + ["暂不承诺原交期", "本次假设", "2027-03-05起算最迟2027-03-21验收", "签收后验收2天",
                    "A2027-03-29验收晚8天", "B2027-03-24验收晚3天"],
            deny + ["按期", "余3天", "提前3天", "期限内可达"])


def inspect_text(key, text, oid, stamps):
    parts = [v.strip() for v in re.split(r"\n\s*\n", text) if v.strip()]
    header = parts[0] if parts else ""
    first = header.partition("\n")[0]
    business = "采购比价" if key.startswith("I") else "出口接单"

    def linked(line):
        return ("仅供内部核对" in line and business in line and re.search(
            r"(?<![A-Za-z0-9_-])" + re.escape(oid) + r"(?![A-Za-z0-9_-])", line) is not None
            and any(t in line for t in stamps))

    need, deny = expected(key)
    body = compact("\n".join(parts[1:]))
    return {"首行同时含内部标识、业务、单号和本地时间": linked(first),
            "单头与本单及本机时钟一致": linked(header),
            "正文四段": len(parts) == 5 and all("\n" not in p for p in parts[1:]),
            "缺少业务事实": [v for v in need if v not in body],
            "混入旧结果或错误口径": [v for v in deny if v in body],
            "夹带原话、品名或自定义名称": [v for v in PRIVATE if compact(v).casefold() in compact(text).casefold()],
            "无审批承诺或无效值": not re.search(r"同意下单|已批准|undefined|NaN|null", text)}


def offline():
    if BASE != "http://127.0.0.1:8875/" or not all(markers(v) for v in (*PRIVATE, "仅供内部核对", "本次假设")):
        raise AssertionError("隔离或敏感字段探针失效")
    for key in ("I", "I1", "I2", "T", "FX", "F", "D", "U"):
        need, _ = expected(key)
        kind = "采购比价" if key.startswith("I") else "出口接单"
        header = f"仅供内部核对 {kind} 本单 TEST-01 生成于 2027/3/22 09:30:00"
        text = "\n\n".join([header, *need[:3], "。".join(need[3:])])
        good = inspect_text(key, text, "TEST-01", ["2027/3/22 09:30:00"])
        if not all(v is True or v == [] for v in good.values()):
            raise AssertionError((key, good))
        for broken in (text.replace("TEST-01", "TEST-012"), text.replace(" 本单", "\n本单"),
                       text.replace("09:30", "10:30"), text.replace(need[-1], ""), text + I["labelB"]):
            result = inspect_text(key, broken, "TEST-01", ["2027/3/22 09:30:00"])
            if all(v is True or v == [] for v in result.values()):
                raise AssertionError((key, broken))
    return dict(mode="offline", scriptSHA256=SHA, orders=CASES, calendar=DATES, exchange=EXCHANGE,
                expected=calculations(), positive=8, negative=40)


# Install before navigation on every document in the temporary context. Never call the OS clipboard.
CLIP = """(() => {
 const writes=[];
 const sink=Object.freeze({writeText:async v=>{writes.push(String(v))}});
 Object.defineProperty(navigator,'clipboard',{value:sink});
 Object.defineProperty(window,'__qaNoteWrites',{value:()=>{
   if(navigator.clipboard!==sink)throw Error('clipboard guard unavailable');
   return writes.slice();
 }});
 document.addEventListener('copy',ev=>{ev.preventDefault();writes.push('unexpected copy event')},true);
})()"""
VISIBLE = "[data-note-view]:visible"
TEXT = "[data-note-text]:visible"
COPY = "[data-note-copy]:visible"


def clipboard(run, tag):
    actual = run.page.evaluate("() => window.__qaNoteWrites()")
    expected = run.data["writes"]
    run.check(tag + "仅响应主动复制", actual == expected, True)
    if actual != expected:
        run.data.setdefault("clipboardErrors", []).append(dict(tag=tag, actual=actual, expected=list(expected)))
    return actual


def press(run, target, tag):
    expect(target).to_have_count(1)
    expect(target).to_be_visible()
    target.scroll_into_view_if_needed()
    run.page.wait_for_timeout(220)
    hit = target.evaluate(CAL["HIT"])
    run.data["hits"].append(dict(tag=tag, **hit))
    run.check(tag + "九点可用", hit["inside"] and hit["hits"] == 9 and not hit["disabled"], True)
    if hit["hits"] != 9 or not hit["inside"]:
        run.capture(tag + "点击位置", hit=hit)
    target.click()


def copy_text(run, button, text, tag):
    clipboard(run, tag + "前")
    press(run, button, tag + "复制")
    run.data["writes"].append(text)
    writes = clipboard(run, tag + "后")
    run.check(tag + "剪贴板与预览逐字相同", bool(writes and writes[-1] == text), True)
    run.data["copies"].append(dict(tag=tag, text=text, match=bool(writes and writes[-1] == text),
                                   digest=sha256(text.encode()).hexdigest()))
    run.capture(tag + "复制后")


def closed(run, tag, no_entry=True):
    page = run.page
    if no_entry:
        run.check(tag + "无可见核对入口", page.locator(VISIBLE).count(), 0)
    run.check(tag + "无旧预览", page.locator(TEXT).count(), 0)
    run.check(tag + "无旧复制", page.locator(COPY).count(), 0)
    clipboard(run, tag)


def stale(run, tag):
    run.capture(tag + "改动后")
    closed(run, tag, no_entry=False)
    # A still-enabled old control is itself a failure. Probe its revalidation with the mock only.
    old = run.page.locator(COPY + ":enabled")
    if old.count() == 1:
        press(run, old, tag + "旧复制保护")
        clipboard(run, tag + "旧版本拒绝写入")
        run.capture(tag + "旧复制后")


def note(run, scope, key, tag, collapse=True):
    page = run.page
    view = scope.locator(VISIBLE)
    closed(run, tag + "展开前", no_entry=False)
    expect(page.locator(VISIBLE)).to_have_count(1)
    expect(view).to_have_count(1)
    run.capture(tag + "入口")
    start = page.evaluate("Date.now()")
    press(run, view, tag + "展开")
    expect(page.locator(TEXT)).to_have_count(1)
    expect(page.locator(COPY)).to_have_count(1)
    stamps = page.evaluate("""start=>{
      const end=Date.now(), a=[];
      for(let t=start;t<=end+999;t+=1000)
        a.push(new Date(Math.min(t,end)).toLocaleString('zh-CN',{hour12:false}));
      return a;
    }""", start)
    preview = scope.locator(TEXT)
    text = preview.text_content()
    oid = SUPPLY["order_id"](page)
    run.check(tag + "仅本单", list(run.data["orders"]), [oid])
    run.check(tag + "可见内容等于待复制文本", preview.inner_text(), text)
    for label, value in inspect_text(key, text, oid, stamps).items():
        run.check(tag + label, value, [] if isinstance(value, list) else True)
    preview.scroll_into_view_if_needed()
    run.check(tag + "核对单无横向溢出", preview.evaluate(
        "e=>Math.max(e.scrollWidth-e.clientWidth,document.documentElement.scrollWidth-innerWidth)") <= 1, True)
    run.capture(tag + "正文", text=text, order=oid, timestamps=stamps)
    copy_text(run, scope.locator(COPY), text, tag)
    run.check(tag + "复制后正文不变", preview.text_content(), text)
    if collapse:
        press(run, view, tag + "收起")
        closed(run, tag + "收起", no_entry=False)
        run.check(tag + "可再次展开", view.count(), 1)
    return text.partition("\n\n")[2]


def original(run, key, tag, collapse=True, initial=True):
    details = run.page.locator("[data-offer-docs]:visible" if key == "I" else "#eq-breakdown:visible")
    summary = details.locator(":scope > summary")
    if initial:
        run.check(tag + "默认折叠", details.get_attribute("open") is None, True)
    if details.get_attribute("open") is not None:
        press(run, summary, tag + "复位明细")
    closed(run, tag + "明细外")
    run.capture(tag + "默认")
    press(run, summary, tag + "打开明细")
    body = note(run, details, key, tag, collapse)
    if collapse:
        press(run, summary, tag + "关闭明细")
        closed(run, tag + "关闭明细后")
    return body


def public_checks(case, text, oid):
    denied = ("仅供内部", "核对单", "原报价", "请财务", "本次假设", "采购核对", "接单核对",
              "毛利", "首付", "持平", "差价", "垫资", "资金缺口", "成本", "汇率", "晚3天",
              "margin", "internal", "profit", *STORIES.values(), oid,
              *(r[k] for r in CASES.values() for k in ("labelA", "labelB")))
    # An unexpected figure is a leak even when no sensitive keyword accompanies it.
    public_numbers = {"I": ["6205", "2", "1200", "20"],
                      "T": ["600", "20.00", "12000.00", "16", "20", "45", "2033", "01", "02"],
                      "F": ["100", "128.00", "12800.00", "17", "20", "2033", "01", "02"]}
    numbers = re.findall(r"\d+(?:\.\d+)?", text.replace(",", ""))
    return {"无内部标识或原话": not any(compact(v).lower() in compact(text).lower() for v in denied),
            "只含对外规格、报价、交期与付款数字": numbers == public_numbers[case]}


def outward(run, tag, preview, button, public, previous=None):
    closed(run, tag + "对外页")
    expect(preview).to_be_visible()
    text = preview.text_content()
    run.capture(tag + "对外正文", text=text)
    run.check(tag + "对外应有内容", [v for v in public if v not in text], [])
    for label, ok in public_checks(run.data["case"], text, SUPPLY["order_id"](run.page)).items():
        run.check(tag + label, ok, True)
    if previous is not None:
        run.check(tag + "对外原稿逐字未变", text, previous)
    copy_text(run, button, text, tag + "对外")
    return text


def supplier(run, tag, previous=None):
    dialog = run.dialog
    dialog.locator('[data-offer-letter="B"]:visible').click()
    run.step("letterB")
    text = outward(run, tag, dialog.locator("#offer-preview"), dialog.locator("[data-offer-copy]:visible"),
                   [I["item"], "1200 套", I["place"], "20 个自然日", "验收", "最早", "单列加急费"], previous)
    run.check(tag + "没有供应商标记或货币", re.findall("甲|乙|JPY|USD|CNY", text), [])
    dialog.get_by_role("button", name="返回比较", exact=True).click()
    run.step("result")
    return text


def purchase(run):
    run.enter()
    run.data["orders"][run.data["order"]] = STORIES["I"]
    run.assistant = run.page.locator("#tariff-companion").element_handle()
    closed(run, "进口未填")
    for step in SUPPLY["STEPS"]:
        if step == "result":
            break
        run.fill(step, I)
        run.dialog.locator("[data-offer-next]").click()
    run.step("result")
    run.same_order("进口结果")
    run.amounts("原表", "到厂合计", ("75000", "73860"))
    table = run.dialog.locator("table:visible")
    before = table.inner_text()
    public = supplier(run, "甲乙比较前")
    base = original(run, "I", "采购原单")
    for step in ("trial", "expedite"):
        run.dialog.locator(f'[data-offer-go="{step}"]:visible').click()
        run.step(step)
    run.input("side").select_option("B")
    run.input("fee").fill("1000")
    closed(run, "缺加急天数")
    run.input("days").fill("20")
    host = run.page.locator('#supply-compare[data-offer-step="expedite"]:visible')
    run.check("加急只询问三项", host.locator("[data-trial-field]:visible").count(), 3)
    note(run, host, "I1", "乙加急一千", collapse=False)
    run.input("fee").fill("1500")
    stale(run, "改为一千五")
    note(run, host, "I2", "乙加急一千五", collapse=False)
    run.dialog.locator('[data-offer-go="result"]:visible').click()
    run.step("result")
    run.same_order("加急返回")
    run.check("原表逐字不变", table.inner_text(), before)
    run.check("返回只取原报价", original(run, "I", "采购返回", collapse=False), base)
    supplier(run, "加急后补询", public)
    run.same_order("补询返回")
    for step, keys in SUPPLY["STEPS"].items():
        run.jump(step)
        for k in keys:
            run.check("比价原值 " + k, SUPPLY["same_value"](run.field(k).input_value(), I[k]), True)


def customer(run, key, tag, previous=None):
    if key == "T":
        draft = dict(EX["VALID"]["unit"], payment="预付20%，签收后45天付清", until="2033-01-02")
        public = ["EUR 20.00", "合计 EUR 12,000.00", "16 个自然日", draft["payment"]]
    else:
        draft = dict(CAL["ENGLISH"], item="Pressure gauges", lang="en", kind="customer", via="B", unitStyle="en")
        public = ["Indicative quotation", draft["item"], draft["place"], "100 pcs", "USD 128.00",
                  "/ pcs", "Total USD 12,800.00", "17 calendar days", draft["payment"]]
    field, step = EX["field"], EX["step"]
    UNIT["open_letter"](run)
    closed(run, tag + "切换到客户回信")
    for k in ("kind", "lang"):
        field(run, k).select_option(draft[k])
    for target, keys in (("cargo", ("item", "place")), ("offer", ("offer", "until")),
                         ("terms", ("basis", "start", "payment"))):
        step(run, target)
        if target == "cargo" and key == "F":
            run.check(tag + "英文数量与单价选择同计量单位", field(run, "unitStyle").input_value(), draft["unitStyle"])
        if target == "offer":
            field(run, "via").select_option("B")
        for k in keys:
            control = field(run, k)
            if previous is None:
                control.fill(draft[k])
            else:
                run.check(tag + "草稿原值 " + k, control.input_value(), draft[k])
    step(run, "preview")
    text = outward(run, tag, field(run, "preview"), field(run, "copy"), public, previous)
    if key == "T":
        for label, ok in EX["preview_checks"](text, draft).items():
            run.check(tag + label, ok, True)
    run.field("home").click()
    run.go("result")
    run.identity(tag)
    return text


def exchange(run):
    public = customer(run, "T", "换汇前")
    base = original(run, "T", "转运原单")
    run.open_manual()
    for group, keys in (("fixed", ["fixed", "cny"]), ("rate", ["rate", "fee"])):
        run.screen(group, keys)
        for k in keys:
            closed(run, "未确认" + k)
            run.input(k).fill(EXCHANGE[k])
        run.action("next").click()
    run.screen("result", [])
    note(run, run.fx, "FX", "本次换汇", collapse=False)
    run.action("exit").click()
    expect(run.host).to_have_attribute("data-export-step", "result")
    expect(run.fx).to_be_hidden()
    closed(run, "退出换汇", no_entry=False)
    run.unchanged("本次假设退出")
    run.check("换汇后核对单恢复原口径", original(run, "T", "转运返回", collapse=False, initial=False), base)
    customer(run, "T", "换汇后", public)
    run.unchanged("内部核对及对外草稿均未改原单")


def dates(run, key, tag):
    run.open(tag)
    closed(run, tag + "未填日期")
    run.submit()
    run.control("point").select_option(DATES["point"])
    closed(run, tag + "验收天数未知")
    run.control("acceptDays").fill(DATES["acceptDays"])
    run.results(tag + "验收", "acceptance", 16, [("2027-03-29", -8), ("2027-03-24", -3)])
    note(run, run.panel, key, tag + "核对", collapse=False)


def reprice(run):
    original(run, "F", "工厂原单")
    dates(run, "D", "改价前")
    run.check("试算未写回", FX["saved"](run), run.original)
    peer = run.page.context.new_page()
    peer.on("pageerror", lambda err: run.data["errors"].append(str(err)))
    peer.on("download", lambda _: run.data["errors"].append("副标签意外下载"))
    peer.goto(run.url, wait_until="domcontentloaded")
    editor = CAL["CalendarRun"](peer, run.folder, run.data)
    editor.mounted(run.url)
    editor.check("同号标签读取原报价", editor.prices(), run.before)
    editor.fill(price="128")
    expected = dict(run.original, quote=dict(run.original["quote"], price="128"))
    editor.check("旁页只改客户价", FX["saved"](editor), expected)
    editor.capture("同号客户改报128", quote=editor.prices())
    editor.check("副标签无自动复制", peer.evaluate("window.__qaNoteWrites()"), [])
    run.page.bring_to_front()
    run.page.wait_for_timeout(400)
    run.check("原页存储同号已改价", FX["saved"](run), expected)
    run.check("原页报价框已同步", run.field("price").input_value(), "128")
    stale(run, "同号改价")
    peer.close()
    clipboard(run, "刷新前")
    run.page.reload(wait_until="domcontentloaded")
    run.data["writes"] = []
    run.mounted(run.url)
    run.before = dict(run.before, price="128")
    run.identity("刷新后")
    closed(run, "刷新不自动恢复核对单")
    dates(run, "U", "改价后")
    run.close("改价后退出日期")
    closed(run, "已返回交期")
    run.go("result")
    customer(run, "F", "改价后英文报价")
    run.check("交期和草稿未改新版报价或实收", FX["saved"](run), expected)


def scenario(run, case):
    if case == "I":
        purchase(run)
    else:
        run.new(STORIES[case])
        closed(run, case + "新单")
        run.fill(**CASES[case])
        run.before = run.prices()
        run.check("报价逐栏对应", run.before, dict(funds="", deposit="", scopeA="full", scopeB="full") | CASES[case])
        run.go("result")
        run.original = FX["saved"](run)
        run.check("本单原话保留", run.original["story"], STORIES[case])
        run.check("未生成收款", run.original["receipt"], None)
        run.check("本单报价已保存", bool(run.original.get("quote")), True)
        run.capture("原单录入", prices=run.before)
        (exchange if case == "T" else reprice)(run)
    clipboard(run, "结束")
    run.check("核对与对外复制次数", len(run.data["copies"]), {"I": 6, "T": 5, "F": 4}[case])



def exercise(browser, root, width, case, fingerprints):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], hits=[], panels=[], writes=[], copies=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    ctx.add_init_script(CLIP)
    runner = {"I": TRIAL["Trial"], "T": FX["ExchangeRun"], "F": CAL["CalendarRun"]}[case]
    run = runner(page, folder, data)

    def observe(req):
        labels = markers(req.url + "\n" + (req.post_data or ""))
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if labels:
            data["markers"].append(dict(path=path, labels=labels, afterScreens=len(data["steps"])))
            data["privateAttempts"] += 1
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    page.on("download", lambda _: data["errors"].append("非预期下载"))
    try:
        scenario(run, case)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("本场原单号数量", len(data["orders"]), 1)
        run.check("逐场关键脚本指纹与预检一致", {k:data["assets"].get("/"+k) for k in ASSETS[case]}, fingerprints[case])
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                screenshots=len(data["steps"]), markers=data["markers"], orders=list(data["orders"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--cases", nargs="+", choices=CASES, default=list(CASES))
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    SAVE(root / "offline.json", offline())
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", assets={}, runs=[])
    try:
        index["pinned"] = {}
        for case in args.cases:
            entry = "index.html" if case == "I" else "routes.html"
            html = (OPS.parent / entry).read_text("utf-8-sig")
            for name in ASSETS[case]:
                if name not in html or "/" + name not in QUOTE["PUBLIC"] or not (OPS.parent / name).is_file():
                    raise RuntimeError(name + " 尚未接入本机静态白名单或入口 " + entry)
            index["pinned"][case] = {k: sha256((OPS.parent / k).read_bytes()).hexdigest() for k in ASSETS[case]}
        CAL["preflight"](index["assets"])
    except (OSError, RuntimeError) as exc:
        SAVE(root / "index.json", dict(index, status="BLOCKED", reason=str(exc)))
        print("BLOCKED", exc)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, root, width, case, index["pinned"]))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(ids) == len(index["runs"])
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
