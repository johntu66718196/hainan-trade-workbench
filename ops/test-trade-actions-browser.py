"""TASK-027. Follow two real assistant action buttons on isolated 8875 inquiries."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
CAL = runpy.run_path(str(OPS / "test-export-calendar-browser.py"))
PAY = runpy.run_path(str(OPS / "test-reply-commitment-browser.py"))
TRIAL = runpy.run_path(str(OPS / "test-supply-trial-browser.py"))
QA, QUOTE, BASE, SAVE = (CAL[k] for k in ("QA", "QUOTE", "BASE", "SAVE"))
SUPPLY, HELP, UNIT = TRIAL["SUPPLY"], TRIAL["HELP"], PAY["UNIT"]
OFFER = dict(SUPPLY["OFFER"], item="6205-2RS 密封轴承，同图号验收", labelB="含运保至洋浦")
SALE = {k: v for k, v in (UNIT["QUOTE"] | PAY["FUNDS"]).items() if k not in ("labelA", "labelB")}
RECORD = dict(currency="EUR", total="12000", ref="TEST-T", basis="acceptance", date="2027-03-20",
              days="45", asOf="2027-05-10", advance="2400", later="3000")
CASES = {
    "letterB": ("乙加急得加1000元，能在第20天验收，和甲比还划算吗？", "那请给乙写一份补询草稿，确认加急费和验收日期。"),
    "receivable": ("尾款逾期了，还有多少钱没收？", "2027年5月12日，这笔新款还没计入累计实收，又到账6,600欧元，现在还欠多少？"),
}
PRIVATE = (SUPPLY["STORY"], UNIT["STORY"], OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"],
           RECORD["ref"], *(q for group in CASES.values() for q in group))
SHA = sha256(Path(__file__).read_bytes()).hexdigest()


def settled(text):
    # “约定 2027-05-04 结清” is a due date, never proof that a later trial reached zero.
    return bool(re.search(
        r"(?:已(?:经)?(?:全部)?|试算后|本单|本批)结清|(?:余额|尚欠|还欠|未收|剩余)(?:为|是|：|:)?(?:EUR)?(?:零|0(?:\.00)?(?![\d.]))",
        CAL["compact"](text)))


def oracle():
    if any(map(settled, ("约定 2027-05-04 结清。", "尚未结清。", "余额 EUR 0.01。"))):
        raise AssertionError("错误地把到期或欠款判断为结清")
    if not all(map(settled, ("本批已结清。", "试算后余额为 EUR 0.00。"))):
        raise AssertionError("遗漏明确的结清结论")
    rush = HELP["oracle"]()["scenarios"][0]
    prior = int(RECORD["total"]) - int(RECORD["advance"]) - int(RECORD["later"])
    cumulative = int(RECORD["later"]) + 6600
    if (rush["totalB"], rush["BminusA"], prior, cumulative, prior - 6600) != (74860, -140, 6600, 9600, 0):
        raise AssertionError("原题金额变化")
    return dict(rush=rush, outstanding=prior, laterTrial=cumulative, trialOutstanding=prior-6600)


def history(run, label):
    panel = run.page.locator("#companion-panel")
    for kind, texts in (("question", list(CASES[run.data["case"]])), ("answer", run.data["answers"])):
        actual = panel.locator(".companion-turn .companion-" + kind).all_text_contents()
        run.check(label + kind + "不掉话", [CAL["compact"](v) for v in actual], [CAL["compact"](v) for v in texts])


def ask_pair(run):
    case = run.data["case"]
    output = []
    for i, question in enumerate(CASES[case], 1):
        tag = "助手第" + str(i) + "问"
        row = run.ask(tag, question)
        run.check(tag + "本机", "本机" in row["source"], True)
        output.append(row["answer"])
        if case == "letterB":
            run.same_order(tag)
            run.check(tag + "原表不变", run.dialog.locator("table:visible").inner_text(), run.data["table"])
        else:
            run.identity(tag)
            run.check(tag + "退出后只问不自动重开", run.page.locator("#eq-receivable").is_visible(), False)
    run.data["answers"] = output
    history(run, "追问后")
    run.check("第二句未复读首答", output[1] == output[0], False)
    return output


def follow(run):
    """A manual readback never counts as a successful shortcut."""
    page, case = run.page, run.data["case"]
    controls = page.locator("#companion-panel [data-trade-next]:visible")
    actions = controls.evaluate_all("es=>es.map(e=>e.dataset.tradeNext)")
    run.data["offered"] = actions
    run.check("同一助手仅一个本轮按钮", actions, [case])
    run.data["clicked"] = False
    if actions != [case]:
        run.capture("未提供唯一本轮按钮", offered=actions)
        return False
    target = page.locator(f'#companion-panel button[data-trade-next="{case}"]:visible')
    expect(target).to_have_count(1)
    current = target.evaluate("""e=>{
      const turns=e.closest('#companion-panel').querySelectorAll('.companion-turn');
      return !e.closest('.companion-turn') || turns[turns.length-1].contains(e);
    }""")
    run.check("不点旧轮次按钮", current, True)
    if not current:
        return False
    target.scroll_into_view_if_needed()
    reading = target.evaluate(CAL["HIT"])
    run.capture("点击助手入口前", labelText=target.inner_text(), geometry=reading)
    run.check("按钮九点可点", reading["inside"] and reading["hits"] == 9 and not reading["disabled"], True)
    target.click()
    run.data["clicked"] = True
    return True


def inquiry(run):
    run.enter()
    run.data["orders"][run.data["order"]] = SUPPLY["STORY"]
    run.assistant = run.page.locator("#tariff-companion").element_handle()
    for step in SUPPLY["STEPS"]:
        if step == "result":
            break
        run.fill(step, OFFER)
        run.dialog.locator("[data-offer-next]").click()
    run.shot("原两家到厂报价", "result")
    run.amounts("原表", "到厂合计", ("75000", "73860"))
    table = run.dialog.locator("table:visible")
    run.data["table"] = table.inner_text()
    rush, request = ask_pair(run)
    for key, ok in HELP["evidence"](2, rush, HELP["oracle"]()).items():
        run.check("首问" + key, ok, True)
    run.check("次问指向乙补询", "乙" in request and bool(re.search("草稿|补询|询价|预览", request)), True)
    if follow(run):
        run.step("letterB")
        run.same_order("助手直达补询")
        history(run, "打开乙草稿后")
        run.close_chat()
        expect(run.dialog.locator("#offer-title")).to_contain_text("给乙")
        preview = run.dialog.locator("#offer-preview")
        expect(preview).to_be_visible()
        text = preview.inner_text()
        run.capture("乙补询正文", preview=text)
        for token in (OFFER["item"], "1200 套", OFFER["place"], "20 个自然日", "验收", "最早", "单列加急费"):
            run.check("正文含" + token, token in text, True)
        # Accept only the public drawing, quantity and deadline, including duplicate-number detection.
        run.check("没有试算或内部金额", re.findall(r"\d+", text), ["6205", "2", "1200", "20"])
        forbidden = ("甲", "乙", "JPY", "USD", "CNY", "汇率", "差价", "持平", "首付", "垫资", OFFER["labelA"], OFFER["labelB"])
        run.check("不泄露供应商和内部条件", [v for v in forbidden if v in text], [])
        run.dialog.get_by_role("button", name="返回比较", exact=True).click()
        run.step("result")
        history(run, "返回比较后")
    else:
        run.close_chat()
    run.same_order("返回原表")
    run.check("原表逐字不变", table.inner_text(), run.data["table"])
    for key in ("trial", "expedite"):
        run.dialog.locator(f'[data-offer-go="{key}"]:visible').click()
        run.step(key)
    assumption = {k: run.input(k).input_value() for k in ("side", "fee", "days")}
    assumed = run.dialog.locator("[data-trial-answer]").inner_text()
    run.capture("回读乙加急试算", values=assumption, text=assumed)
    for k, value in dict(side="B", fee="1000", days="20").items():
        run.check("原试算未改" + k, SUPPLY["same_value"](assumption[k], value), True)
    run.check("仍按乙加急比较", {74860, 140} <= SUPPLY["money"](assumed), True)
    run.dialog.locator('[data-offer-go="result"]:visible').click()
    for step, fields in SUPPLY["STEPS"].items():
        run.jump(step)
        for key in fields:
            run.check("原报价回读 " + key, SUPPLY["same_value"](run.field(key).input_value(), OFFER[key]), True)
    run.same_order("回读后仍未采用")
    run.shot("回读原报价", "result")


def receivable(run):
    run.new(UNIT["STORY"])
    run.fill(**SALE)
    run.before = run.prices()
    run.check("T原报价完整", run.before, dict(SALE, labelA="", labelB=""))
    run.snapshot("T原报价")
    UNIT["open_letter"](run)
    panel = run.page.locator("#eq-receivable")

    def field(key):
        return panel.locator(f'[data-ar-field="{key}"]')

    def action(key):
        return panel.locator(f'[data-ar-action="{key}"]')

    def open_original():
        UNIT["letter"](run, "kind").select_option("receivable")
        UNIT["step"](run, "receivable")
        expect(panel).to_be_visible()

    def read_original(label):
        expect(panel).to_be_visible()
        raw = {k: field(k).input_value() for k in RECORD}
        run.capture(label + "核对页", record=raw)
        run.check(label + "原实收逐栏未改", raw, RECORD)
        for _ in range(3):
            if not action("next").is_visible():
                break
            action("next").click()
        result = panel.locator("[data-ar-summary]")
        expect(result).to_be_visible()
        text = result.inner_text()
        run.capture(label + "仍欠6600", text=text)
        run.contains(label + "原实收与余额", text, 5400, 6600)
        run.check(label + "原核对日", "2027-05-10" in text, True)
        run.check(label + "无待保存改动", action("review").is_visible() or action("save").is_visible(), False)
        run.identity(label)

    open_original()
    for keys in (("currency", "total", "ref"), ("basis", "date", "days"), ("asOf", "advance", "later")):
        for k in keys:
            if k in {"currency", "basis"}:
                field(k).select_option(RECORD[k])
            else:
                field(k).fill(RECORD[k])
        action("next").click()
    # Only the original May 10 fixture is recorded through the visible form. No later edit or save.
    if {k: field(k).input_value() for k in RECORD} != RECORD:
        raise AssertionError("原始对账值不符，未执行保存")
    action("save").click()
    expect(action("save")).to_be_hidden()
    read_original("只记录5月10日")
    action("exit").click()
    expect(panel).to_be_hidden()
    run.capture("已退出对账")
    first, second = ask_pair(run)
    run.contains("首问原单未收及逾期", first, 6600, 6)
    answer = CAL["compact"](second).replace(",", "")
    run.check("新款试算余额为零或结清", settled(second), True)
    run.check("其余实收累计EUR9600", ("EUR" in answer or "欧元" in answer)
              and 9600 in SUPPLY["money"](second) and "累计" in answer, True)
    run.check("不反问是否已计入", not re.search(r"(?:是否|有没有|已经|已计入|计入过).{0,18}[吗？?]", answer), True)
    if follow(run):
        expect(run.host).to_have_attribute("data-export-step", "receivable")
        expect(panel).to_be_visible()
        run.identity("助手进入原单")
        history(run, "助手进入原单后")
        run.close_chat()
        read_original("助手入口")
        action("exit").click()
        expect(panel).to_be_hidden()
        history(run, "再次退出后")
    else:
        run.close_chat()
    # Reopen independently after reload so a saved trial cannot be hidden by a stale form.
    run.page.reload(wait_until="domcontentloaded")
    run.mounted(run.url)
    run.identity("刷新后")
    run.page.locator('[data-eq-task="letter"]').click()
    open_original()
    read_original("刷新手动回读")


def exercise(browser, root, width, case):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                panels=[], checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={})
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    runner = TRIAL["Trial"] if case == "letterB" else CAL["CalendarRun"]
    run = runner(page, folder, data)

    def observe(req):
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(s in packet or json.dumps(s)[1:-1] in packet for s in PRIVATE):
            data["privateAttempts"] += 1
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    ctx.on("request", observe)
    try:
        (inquiry if case == "letterB" else receivable)(run)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                orders=list(data["orders"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    SAVE(root / "offline.json", dict(I=OFFER, T=SALE, receivable=RECORD, questions=CASES,
                                     expected=oracle(), testSHA256=SHA))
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
                for case in CASES:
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
