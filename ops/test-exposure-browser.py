"""TASK-027. Isolated T orders for cash timing and customer billing. --offline-check starts no browser."""
import argparse
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
HINTS = runpy.run_path(str(OPS / "test-trade-hints-browser.py"))
ACTIONS = HINTS["ACTIONS"]  # test-trade-actions-browser.py -> test-reply-commitment-browser.py
CAL, UNIT, PAY = (ACTIONS[k] for k in ("CAL", "UNIT", "PAY"))
QA, QUOTE, BASE, SAVE = (ACTIONS[k] for k in ("QA", "QUOTE", "BASE", "SAVE"))
step, field = PAY["step"], PAY["field"]
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
T = dict(ACTIONS["SALE"])
QUESTIONS = {
    "before": ("客户预付25%，首款到之前我得把所有成本付清，我手上有6万元周转，这单能接吗？",),
    "included": ("我手上有6万元，其中已包含客户预付款，这单资金够吗？",),
    "waiting": ("客户预付25%，还没到账，我手上有6万元周转，资金够吗？", "先付3.6万元。"),
}
ZH = dict(lang="zh", item="不锈钢球阀", place="新加坡裕廊仓", payment="预付25%，签收后45天付清", start="收妥预付款")
EN = dict(lang="en", item="Stainless steel ball valves", place="Jurong warehouse", unitStyle="en",
          payment="25% advance, balance within 45 days of receipt", start="advance payment")
PACK = dict(perBox="20", boxes="30")


def letter(billing, offer, basis, language=ZH):
    return dict(language, kind="customer", via="B", until="2027-03-03", billing=billing,
                offer=offer, basis=basis, **(PACK if billing == "box" else {}))


VALID = {
    "unit": letter("unit", "20", "按只计价，国内运费按箱计价"),
    "box": letter("box", "400", "按箱计价，每箱20只，含送仓"),
    "lot": letter("lot", "12000", "按整批计价，含送仓"),
    "freight": letter("unit", "20", "国内运费按箱计价"),
}
CONFLICT = {
    "guard-high": letter("unit", "400", "按箱计价，每箱20只，含送仓"),
    "same-high": letter("unit", "400", "单价按箱计价，每箱20只，含送仓"),
    "guard-low": letter("box", "20", "货物按只计价，每箱20只，含送仓"),
    "same-low": letter("box", "20", "单价按只计价，每箱20只，含送仓"),
    "guard-English": letter("unit", "400", "Price per carton, 20 pcs per carton, shipping included.", EN),
    "same-English": letter("unit", "400", "Unit price per carton, 20 pcs per carton, shipping included.", EN),
}
LETTERS = VALID | CONFLICT
CASES = (*QUESTIONS, *LETTERS)
MONEY = CAL["TEST"]["numbers"]
ASSETS = ("export-quote-assistant.js", "trade-reply-check.js", "export-correspondence.js",
          "trade-correspondence.js", "export-steps.js")


def funding_checks(case, index, text):
    value = CAL["compact"](text)
    amounts = MONEY(text)
    checks = {
        "不重复计预付": not amounts.intersection({57900, 23400, 2100, 62580, 2580}),
        "不把未核的到港路线计入": not amounts.intersection({78600, 15000}) and "14天" not in value,
        "不按预付立即可用承诺接单": not re.search("预付立即可用|可以(?:直接)?接单", value),
    }
    if case == "waiting" and index == 0:
        checks.update({
            "只追问先付金额": bool(re.search(r"到账前.*付.*多少", value)) and len(re.findall("[？?]", text)) == 1,
            "未确认时不判断缺口或余量": not amounts.intersection({21300, 24000, 36000})
                              and not re.search(r"(?:还差|缺口|资金余|剩余|足够|不够)", value),
        })
    elif case == "waiting":
        checks.update({
            "先付36000元": "36,000.00" in value and 36000 in amounts,
            "只算本次余24000元": bool(re.search(r"方案B[^。]{0,38}(?:余|剩)24,000\.00", value)) and 24000 in amounts,
            "六万元可用": "60,000.00" in value and 60000 in amounts,
            "不沿用整批缺口": 21300 not in amounts,
            "继续核后续时间": bool(re.search("下一笔|后续", value)),
        })
    else:
        checks.update({
            "B缺21300元": bool(re.search(r"方案B[^。]{0,38}(?:差|缺|缺口)21,300\.00", value)) and 21300 in amounts,
            "全款先付没有结余": not re.search(r"(?:资金余|剩余|结余|还剩)\d", value),
            "B全成本和可用现金": "81,300.00" in value and "60,000.00" in value and {81300, 60000} <= amounts,
            "依据付款先后或已含首款": bool(re.search("到账前|首款到前" if case == "before" else "已含|已包|重复", value)),
            "提示不能直接承诺": bool(re.search("协商|延后|推迟|补足", value)),
        })
    return checks


def preview_checks(text, draft):
    en = draft["lang"] == "en"
    mode = draft["billing"]
    unit = {"unit": "pcs" if en else "只", "box": "carton" if en else "箱", "lot": "lot" if en else "批"}[mode]
    price = format(Decimal(draft["offer"]), ",.2f")
    totals = re.findall(r"(?:合计|Total)\s*EUR\s*([\d,]+\.\d+)", text)
    return {
        "仅有正确整批总额": totals == ["12,000.00"],
        "价格分母正确": bool(re.search(r"EUR\s*" + re.escape(price) + r"\s*/\s*" + unit + r"(?=\s|$|[·，。])", text)),
        "数量和计量单位正确": ("600 pcs" if en else "600 只") in text,
        "装箱数量一致": mode != "box" or all(x in text for x in (("30 cartons", "20 pcs") if en else ("30 箱", "20 只"))),
        "保留原条件": all(draft[k] in text for k in ("basis", "item", "place", "payment", "start", "until")),
        "全程交期正确": ("16 calendar days" if en else "16 个自然日") in text,
        "无内部金额和错误总额": not MONEY(text).intersection({81300, 93600, 57900, 2100, 21300, 72000, 6900, 240000})
                           and not re.search(r"资金|成本|毛利|差价|垫资|7\.80|margin|cost|profit", text, re.I),
    }


def offline():
    if BASE != "http://127.0.0.1:8875/" or len(CASES) != len(set(CASES)):
        raise AssertionError("隔离地址或场景不符")
    cent = Decimal("0.01")
    qty, fx = Decimal(T["qty"]), Decimal(T["fx"])
    eur = qty * Decimal(T["price"])
    income = (eur * fx).quantize(cent, rounding=ROUND_HALF_UP)
    cost = sum(Decimal(T[k]) for k in ("goods", "common", "feeB"))
    advance = (income * Decimal(T["deposit"]) / 100).quantize(cent, rounding=ROUND_HALF_UP)
    cash = Decimal(T["funds"])
    first = Decimal("3.6") * 10000
    amounts = [eur, income, cost, advance, cost-cash, cash-first, cash+advance-cost]
    if amounts != [12000, 93600, 81300, 23400, 21300, 24000, 2100] or first != Decimal(T["goods"]) / 2:
        raise AssertionError(amounts)
    if qty != Decimal(PACK["perBox"]) * Decimal(PACK["boxes"]) or (T["scopeA"], T["scopeB"]) != ("partial", "full"):
        raise AssertionError(T)
    for name, draft in LETTERS.items():
        count = {"unit": qty, "box": Decimal(PACK["boxes"]), "lot": Decimal(1)}[draft["billing"]]
        total = (Decimal(draft["offer"]) * count).quantize(cent, rounding=ROUND_HALF_UP)
        if total != (eur if name in VALID else 600 if draft["billing"] == "box" else 240000):
            raise AssertionError((name, total))
    for case in CASES:
        probes = QUESTIONS[case] if case in QUESTIONS else (LETTERS[case]["basis"],)
        for probe in probes:
            for value in (probe, quote(probe), json.dumps(probe)):
                if not markers(BASE + "api/draft\n" + value, case):
                    raise AssertionError("缺少外发检测 " + case)
        if any(markers(BASE + name + "?v=1.18.38", case) or "/" + name not in QUOTE["PUBLIC"] for name in ASSETS):
            raise AssertionError("静态资源白名单或请求检测异常 " + case)
    return dict(testSHA256=SHA, story=UNIT["STORY"], quote=T, questions=QUESTIONS, fundingQuote=dict(T, funds=""),
                valid=VALID, conflict=CONFLICT, baseline=[str(v) for v in amounts],
                keys=["EUR", "收入", "B成本", "名义预付", "首款不能再加时缺", "仅付首笔后余", "错误复用预付时余"])


def ask(run, case):
    questions = QUESTIONS[case]
    for i, question in enumerate(questions):
        tag = f"第{i+1}问"
        row = run.ask(tag, question)
        run.identity(tag)
        run.check(tag + "本机来源", "本机" in row["source"], True)
        run.check(tag + "原话连续", run.page.locator(
            "#companion-panel .companion-turn .companion-question").all_inner_texts(), list(questions[:i+1]))
        for key, valid in funding_checks(case, i, row["answer"]).items():
            run.check(tag + key, valid, True)
    run.close_chat()
    run.check("原报价仍为名义预付", run.field("advance").inner_text(), run.data["advance"])


def check_preview(run, draft, tag):
    for control in ("preview", "result", "copy", "download"):
        expect(field(run, control)).to_be_visible()
    text = field(run, "preview").inner_text()
    run.capture(tag, preview=text, note=field(run, "warning").inner_text())
    for key, valid in preview_checks(text, draft).items():
        run.check(tag + key, valid, True)
    run.check(tag + "不误拦计价", run.host.locator("[data-check-billing]:visible").count(), 0)
    run.identity(tag)


def check_equation(run, mode):
    count = {"unit": "600只×EUR20", "box": "30箱×EUR400", "lot": "整批600只"}[mode]
    line = field(run, "equation")
    expect(line).to_be_visible()
    raw = line.inner_text()
    run.capture("核对正确报出价", equation=raw)
    run.check("计价算式和总额", CAL["compact"](raw), count + "＝EUR12,000.00")


def blocked_checks(text, warning, visible):
    return {"不留错误正文": text == "", "明确说明计价冲突": bool(re.search("计价|单价|单位|装箱量|每箱数量", warning)),
            "无正文复制下载": not visible}


def check_blocked(run, tag):
    visible = [k for k in ("result", "preview", "copy", "download") if field(run, k).is_visible()]
    text = field(run, "preview").text_content()
    warning = field(run, "warning")
    expect(warning).to_be_visible()
    repair = run.host.locator("[data-check-billing]:visible")
    run.capture(tag, visible=visible, preview=text, warning=warning.inner_text(), buttons=repair.count())
    for key, valid in blocked_checks(text, warning.inner_text(), visible).items():
        run.check(tag + key, valid, True)
    run.check(tag + "仅一个返回计价入口", repair.count(), 1)
    run.identity(tag)
    return repair


def correct(run, draft):
    repair = check_blocked(run, "冲突现场")
    if repair.count() != 1:
        return
    repair.scroll_into_view_if_needed()
    hit = repair.evaluate(CAL["HIT"])
    run.capture("本页返回计价", geometry=hit)
    run.check("计价入口九点命中", hit["inside"] and hit["hits"] == 9 and not hit["disabled"], True)
    repair.click()
    expect(run.host).to_have_attribute("data-export-step", "pricing")
    expect(field(run, "billing")).to_be_visible()
    run.check("未替业务员改计价", field(run, "billing").input_value(), draft["billing"])
    run.check("未替业务员修改金额", field(run, "offer").input_value(), draft["offer"])
    run.check("返回计价同屏最多三个输入", run.host.locator(":is(input,select,textarea):visible").count() <= 3, True)
    run.capture("直达原单计价页", selected=field(run, "billing").input_value())
    run.identity("返回计价")
    mode = "box" if draft["billing"] == "unit" else "unit"
    field(run, "billing").select_option(mode)
    if mode == "box":
        UNIT["pack"](run, PACK["perBox"], PACK["boxes"])
    step(run, "offer")
    run.check("不同计价单位不沿用旧价", field(run, "offer").input_value(), "")
    # Re-enter the unchanged amount under the denominator explicitly stated by the salesperson.
    field(run, "offer").fill(draft["offer"])
    check_equation(run, mode)
    step(run, "terms")
    for k in ("basis", "start", "payment"):
        run.check("修正分母保留" + k, field(run, k).input_value(), draft[k])
    step(run, "preview")
    check_preview(run, dict(draft, billing=mode), "改正计价后")
    # A formerly valid preview must not survive a later contradictory edit.
    for target in ("terms", "offer", "pricing"):
        step(run, target, back=True)
    field(run, "billing").select_option(draft["billing"])
    if draft["billing"] == "box":
        UNIT["pack"](run, draft["perBox"], draft["boxes"])
    step(run, "offer")
    field(run, "offer").fill(draft["offer"])
    step(run, "terms")
    run.check("重现原矛盾仍为原始输入", {k: field(run, k).input_value() for k in draft}, draft)
    step(run, "preview")
    check_blocked(run, "再次冲突不留旧稿")


def write_letter(run, case):
    draft = LETTERS[case]
    UNIT["open_letter"](run)
    for k in ("kind", "lang"):
        field(run, k).select_option(draft[k])
    step(run, "cargo")
    for k in ("item", "place"):
        field(run, k).fill(draft[k])
    if "unitStyle" in draft:
        field(run, "unitStyle").select_option(draft["unitStyle"])
    step(run, "offer")
    field(run, "via").select_option(draft["via"])
    if draft["billing"] == "box":
        UNIT["first_box"](run)
    elif draft["billing"] == "lot":
        UNIT["pricing"](run, "lot")
        step(run, "offer")
    run.check("回价不自动照抄客户还价", field(run, "offer").input_value(), "")
    for k in ("offer", "until"):
        field(run, k).fill(draft[k])
    if case in VALID:
        check_equation(run, draft["billing"])
    else:
        run.capture("手填报出价", amount=field(run, "offer").input_value(), equation=field(run, "equation").inner_text())
    step(run, "terms")
    for k in ("basis", "start", "payment"):
        field(run, k).fill(draft[k])
    actual = {k: field(run, k).input_value() for k in draft}
    run.check("原计价原数和原说明", actual, draft)
    run.capture("本次回价条件", draft=actual)
    step(run, "preview")
    if case in CONFLICT:
        correct(run, draft)
    else:
        check_preview(run, draft, "正常回价")


def scenario(run, case):
    run.new(UNIT["STORY"])
    inputs = dict(T, funds="") if case in QUESTIONS else dict(T)
    run.fill(**inputs)
    run.before = run.prices()
    run.check("T原始十九栏", run.before, dict(inputs, labelA="", labelB=""))
    before = run.snapshot("原单试算")
    run.data["advance"] = run.field("advance").inner_text()
    run.contains("名义预付金额", run.data["advance"], 23400)
    run.contains("B原全程成本", before["result-B"], 81300)
    if case in QUESTIONS:
        ask(run, case)
    else:
        write_letter(run, case)
        run.field("home").click()
        expect(run.host).to_have_attribute("data-export-step", "home")
        run.check("可见入口返回原单", run.snapshot("返回本单试算"), before)
    run.identity("本轮操作结束")
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(run.url)
    run.identity("刷新原单")
    run.check("刷新试算未改变", run.snapshot("回读原报价"), before)
    run.check("名义预付未改变", run.field("advance").inner_text(), run.data["advance"])


def markers(packet, case):
    found = HINTS["request_markers"](packet)
    values = {"原单": UNIT["STORY"], "预付": "预付25%", "周转": "6万元", "首笔": "3.6万元"}
    if case in LETTERS:
        values.update({k: LETTERS[case][k] for k in ("item", "place", "basis", "payment", "start", "until")})
    else:
        values.update({f"原问{i}": q for i, q in enumerate(QUESTIONS[case], 1)})
    decoded = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    plain = CAL["compact"](decoded).casefold()
    found.extend(k for k, v in values.items() if CAL["compact"](v).casefold() in plain)
    if re.search(r"(?<!\d)(?:(?:36|60|24),?000|(?:21|81),?300|23,?400)(?!\d)", plain):
        found.append("资金数值")
    if re.search(r'(?:^|[?&,{"])(?:deposit"?[=:]"?25|offer"?[=:]"?(?:20|400|12000))(?:\.0+)?(?=$|[&,"}])', plain):
        found.append("报价字段")
    return found


def exercise(browser, root, width, case):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = CAL["CalendarRun"](page, folder, data)

    def observe(req):
        labels = markers(req.url + "\n" + (req.post_data or ""), case)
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
        run.check("逐场具备关键脚本指纹", [k for k in ASSETS if "/" + k not in data["assets"]], [])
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
                    index["runs"].append(exercise(browser, root, width, case))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(index["runs"]) == len(ids)
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
