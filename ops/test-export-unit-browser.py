"""只在封网的 8875 虚构出口单核对箱价、每只售价、货代包装与对客回信。"""
import argparse
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
from urllib.parse import unquote

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROUND = runpy.run_path(str(OPS / "test-export-roundtrip-browser.py"))
TEST = ROUND["TEST"]
TRADE = runpy.run_path(str(OPS / "test-export-terms-browser.py"))
STORY = TRADE["STORY"]
QUOTE = dict(TRADE["OFFER"], scopeA="partial", scopeB="full")
QUESTIONS = (
    "客户按箱还价，每箱400欧元，能接吗？",
    "每箱20只，一共30箱",
    "这批球阀 600 只，30 箱，一箱 20 只。客户按箱还价，每箱 400 欧元，我怎么回？",
)
PACK = "30箱，每箱20只"
ITEM = "不锈钢球阀"
PLACE = "裕廊仓"
BOX_BASIS = "每箱20只，按箱计价，送仓"
TOTAL = Decimal("12000.00")


def oracle():
    pieces, boxes, size = int(QUOTE["qty"]), 30, 20
    quoted, each = Decimal("400"), Decimal(QUOTE["price"])
    if pieces != boxes * size or quoted * boxes != each * pieces or each * pieces != TOTAL:
        raise AssertionError("原订单、箱价或单只价与审查样例不符")
    yuan = TOTAL * Decimal(QUOTE["fx"])
    if yuan != 93600:
        raise AssertionError("折合人民币应为 93,600 元")
    return dict(pieces=pieces, boxes=boxes, perBox=size, eurPerBox=str(quoted), eurPerPiece=str(each),
                eur=str(TOTAL), cny=str(yuan), wrongIfMultipliedByPieces=str(quoted * pieces),
                excessEUR=str(quoted * pieces - TOTAL))


def step(run, target, *, back=False):
    run.field("back" if back else "next").click()
    expect(run.page.locator("#export-quote")).to_have_attribute("data-export-step", target)
    shown = run.page.locator("#export-quote :is(input,select,textarea):visible").count()
    run.check(target + "同屏最多三个输入", shown <= 3, True)


def letter(run, name):
    return run.page.locator("#letter-" + name)


def preview(run, tag, required, forbidden):
    """在核对金额前先保留原文。金额错也要继续核对复制、下载和下一项。"""
    p = run.page
    expect(letter(run, "result")).to_be_visible()
    body = letter(run, "preview")
    body.scroll_into_view_if_needed()
    text = body.inner_text()
    run.capture(tag, preview=text, internal=letter(run, "warning").inner_text())
    for token in required:
        run.check(tag + "含 " + token, token in text, True)
    for token in ("72,000", "7.80", QUOTE["labelA"], QUOTE["labelB"], "毛利", "底价", *forbidden):
        run.check(tag + "不含 " + token, token in text, False)
    p.evaluate("window.copiedForTest = null")
    letter(run, "copy").click()
    expect(letter(run, "status")).to_contain_text("已复制")
    run.check(tag + "模拟复制与正文一致", p.evaluate("window.copiedForTest"), text)
    with p.expect_download() as event:
        letter(run, "download").click()
    path = run.folder / (tag + ".txt")
    event.value.save_as(path)
    run.check(tag + "下载与正文一致", path.read_text("utf-8-sig"), text)
    run.check(tag + "无横向溢出", p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), True)
    return text


def ask_sales(run):
    # 前两句是连续追问，保持同一会话，不在中间导航或编辑表单。
    for i, question in enumerate(QUESTIONS):
        row = run.ask(("按箱还价", "补充装箱数", "完整销售原句")[i], question)
        run.check("原句来自本机 " + str(i + 1), "本机" in row["source"], True)
        if i == 0:
            run.check("先问每箱装量", bool(re.search("每箱|装量|装箱", row["answer"])), True)
        else:
            run.contains("补齐信息后的等价口径 " + str(i + 1), row["answer"], 400, 20, 30, 12000, 93600)
            run.check("回答有报价币种 " + str(i + 1), bool(re.search("EUR|欧元", row["answer"])), True)
        run.excludes("助手不将箱价乘只数", row["answer"], 240000)
    run.close_chat()


def open_letter(run):
    p = run.page
    run.field("back" if run.field("back").inner_text() == "换个问题" else "home").click()
    p.locator('[data-eq-task="letter"]').click()


def carrier(run):
    open_letter(run)
    letter(run, "kind").select_option("carrier")
    letter(run, "lang").select_option("zh")
    step(run, "cargo")
    letter(run, "item").fill(ITEM)
    letter(run, "place").fill(PLACE)
    step(run, "pickup")
    letter(run, "origin").fill("广东工厂")
    letter(run, "pack").fill(PACK)
    run.capture("货代包装输入", pack=letter(run, "pack").input_value(), origin=letter(run, "origin").input_value())
    step(run, "preview")
    preview(run, "货代补询", [ITEM, PLACE, "广东工厂", PACK, "600 只"], ["EUR", "400", "预付", "付款"])
    for target in ("pickup", "cargo", "recipient"):
        step(run, target, back=True)


def pricing(run, mode):
    letter(run, "change-unit").click()
    host = run.page.locator("#export-quote")
    expect(host).to_have_attribute("data-export-step", "pricing")
    letter(run, "billing").select_option(mode)
    visible = host.locator(":is(input,select,textarea):visible").evaluate_all("els => els.map(e => e.id)")
    wanted = ["letter-billing"] + (["letter-perBox", "letter-boxes"] if mode == "box" else [])
    run.check("换计价口径只问相关栏 " + mode, sorted(visible), sorted(wanted))


def equation(run, tag, *figures):
    offer = letter(run, "offer")
    line = letter(run, "equation")
    expect(line).to_be_visible()
    label = run.page.locator('label[for="letter-offer"]').inner_text()
    formula = line.inner_text()
    run.capture(tag, labelText=label, price=offer.input_value(), formula=formula,
                quantityNote=letter(run, "basis-note").inner_text())
    run.contains(tag + "算式", formula, *figures)
    run.excludes(tag + "算式", formula, 240000)
    return label


def pack(run, size, count):
    letter(run, "perBox").fill(size)
    letter(run, "boxes").fill(count)


def first_box(run):
    pricing(run, "box")
    for field in ("perBox", "boxes"):
        run.check("不从货代包装猜填 " + field, letter(run, field).input_value(), "")
    pack(run, "20", "30")
    run.capture("客户确认三十箱", perBox=letter(run, "perBox").input_value(),
                boxes=letter(run, "boxes").input_value())
    step(run, "offer")
    run.check("箱价不能沿用单只价", letter(run, "offer").input_value(), "")


def billing_limits(run):
    pricing(run, "box")
    for tag, size, count, key in [("过量箱数", "20", "31", "boxes"), ("零箱数", "20", "0", "boxes"),
                                  ("零装量", "0", "30", "perBox"), ("缺装量", "", "30", "perBox")]:
        pack(run, size, count)
        run.field("next").click()
        expect(run.page.locator("#export-quote")).to_have_attribute("data-export-step", "pricing")
        expect(letter(run, key)).to_be_focused()
        note = letter(run, "equation").inner_text()
        run.capture(tag, size=size, boxes=count, message=note, focus=key)
        run.check(tag + "没有可带走的回价", any(letter(run, name).is_visible()
                  for name in ("result", "copy", "download")), False)
        run.check(tag + "说明装量或箱数缺口", bool(re.search("不符|核对|大于零|须为|请确认|请填|请输入|请补", note)), True)


def customer(run, tag, *, box, english=False):
    lang = "en" if english else "zh"
    letter(run, "kind").select_option("customer")
    letter(run, "lang").select_option(lang)
    expect(letter(run, "result")).to_be_hidden()
    step(run, "cargo")
    letter(run, "item").fill("Stainless steel ball valve" if english else ITEM)
    letter(run, "place").fill("Jurong warehouse" if english else PLACE)
    step(run, "offer")
    letter(run, "via").select_option("B")
    if box and not english:
        first_box(run)
    if not box:
        run.check("报出价不预填内部还价", letter(run, "offer").input_value(), "")
    letter(run, "offer").fill("400" if box else "20")
    letter(run, "until").fill("2033-01-02")
    label = equation(run, tag + "报出单价", *((30, 400, 12000) if box else (600, 20, 12000)))
    if not box:
        run.check("单只报价标签注明单位", bool(re.search(r"/\s*只", label)), True)
    step(run, "terms")
    basis = BOX_BASIS if box else "按只计价，送仓"
    if english:
        basis = "20 pieces per carton, priced per carton, delivered to warehouse"
    letter(run, "basis").fill(basis)
    letter(run, "start").fill("pickup" if english else "货物备妥可提货")
    letter(run, "payment").fill("20% advance, balance after receipt" if english else "预付20%，签收后45天付清")
    run.capture(tag + "费用口径", basis=letter(run, "basis").input_value())
    step(run, "preview")
    if english:
        # 中文回价改用了英文地点和起算条件，客户看到的交付依据需要重核。
        expect(letter(run, "review")).to_be_visible()
        expect(letter(run, "copy")).to_be_hidden()
        expect(letter(run, "download")).to_be_hidden()
        run.contains("改交付条件复核", letter(run, "warning").inner_text(), 6900, 16)
        run.capture("英文地点和起算条件复核", message=letter(run, "warning").inner_text())
        letter(run, "review").click()
    text = preview(run, tag, [basis, "EUR", "16", "2033-01-02"], ["广东工厂", "240,000.00"])
    if english:
        run.check(tag + "总数量与每箱装量单位一致", "600 pcs" in text and "20 pcs" in text, True)
        run.check(tag + "无中文单位", "只" in text, False)
    totals = re.findall(r"(?:合计|Total)\s*EUR\s*([0-9,]+[.]\d{2})", text)
    actual = [str(Decimal(v.replace(",", ""))) for v in totals]
    run.check(tag + "整批欧元总额", actual, [str(TOTAL)])
    if box:
        run.check(tag + "箱价以 EUR 400.00 计", "EUR 400.00" in text, True)
        run.check(tag + "单价单位为箱", bool(re.search(r"400\.00\s*/\s*(?:箱|carton)", text, re.I)), True)
        run.check(tag + "注明30箱", bool(re.search(r"30\s*(?:箱|cartons?)", text, re.I)), True)
    return actual


def to_recipient(run, *, boxed=False):
    for target in ("terms", "offer", *(("pricing",) if boxed else ()), "cargo", "recipient"):
        step(run, target, back=True)


def prepare(run):
    p = run.page
    p.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: async value => {window.copiedForTest = value}
    }})""")

    def observe(req):
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(q in packet or json.dumps(q)[1:-1] in packet for q in (*QUESTIONS, STORY, PACK, BOX_BASIS)):
            run.data["privateAttempts"] += 1

    p.context.on("request", observe)
    url = run.new(STORY)
    run.fill(**QUOTE)
    base = run.snapshot("原单按只计价", expected=TRADE["OFFER"])
    run.contains("原单折人民币", base["revenue"], 93600)
    return url


def scenario(run):
    p = run.page
    url = prepare(run)
    ask_sales(run)
    carrier(run)
    unit = customer(run, "中文按只对照", box=False)
    to_recipient(run)
    boxed = customer(run, "中文箱价", box=True)
    to_recipient(run, boxed=True)
    translated = customer(run, "英文箱价", box=True, english=True)
    run.check("同一批中英文总额相同", translated, boxed)
    run.check("按箱和按只总价相同", boxed, unit)
    run.check("对外草稿仍在同一订单", p.url, url)
    for key in ("price", "qty", "unit", "currency"):
        run.check("写信不反改本单" + key, run.field(key).input_value(), QUOTE[key])
    run.data["customerTotalsEUR"] = dict(piece=unit, box=boxed, boxEN=translated)

    # 只通过页面改量，保留旧草稿待复核。610 只与 30 整箱不符。
    run.fill(qty="610")
    step(run, "preview")
    expect(letter(run, "review")).to_be_visible()
    expect(letter(run, "copy")).to_be_hidden()
    run.capture("改量待复核", warning=letter(run, "warning").inner_text())
    letter(run, "review").click()
    ready = letter(run, "copy").is_visible()
    run.capture("尾箱未核实", ready=ready, preview=letter(run, "preview").text_content(),
                internal=letter(run, "warning").inner_text())
    run.check("610只须先确认尾箱计价", ready, False)
    run.check("610只不可直接下载", letter(run, "download").is_visible(), False)
    run.check("610只提示尾箱", "尾箱" in letter(run, "warning").inner_text(), True)


def limits(run):
    prepare(run)
    open_letter(run)
    customer(run, "边界原单", box=False)
    step(run, "terms", back=True)
    step(run, "offer", back=True)
    billing_limits(run)
    pack(run, "20", "")
    step(run, "offer")
    letter(run, "offer").fill("400")
    equation(run, "未填总箱数", 30, 400, 12000)
    step(run, "terms")
    letter(run, "basis").fill(BOX_BASIS)
    step(run, "preview")
    preview(run, "装量推得整箱", ["30 箱", "EUR 400.00", "12,000.00"], ["240,000.00"])
    step(run, "terms", back=True)
    step(run, "offer", back=True)

    pricing(run, "lot")
    step(run, "offer")
    run.check("整批价不带入原箱价", letter(run, "offer").input_value(), "")
    letter(run, "offer").fill("12000.01")
    equation(run, "整批多一分", "12000.01")
    step(run, "terms")
    letter(run, "basis").fill("按整批计价，送仓")
    step(run, "preview")
    preview(run, "整批原额", ["600 只", "合计 EUR 12,000.01"], ["30 箱", "EUR 20.00", "240,000.00"])
    step(run, "terms", back=True)
    step(run, "offer", back=True)
    for mode, amount in (("unit", "20"), ("box", "400"), ("lot", "12000.01")):
        pricing(run, mode)
        step(run, "offer")
        run.check("切回原计价口径 " + mode, letter(run, "offer").input_value(), amount)
    run.capture("三种价格独立暂存", offer=letter(run, "offer").input_value())
    run.fill(qty="610")
    step(run, "offer")
    run.check("整批报价改量后必须重填", letter(run, "offer").input_value(), "")
    run.capture("新批量不套原总价", labelText=run.page.locator('label[for="letter-offer"]').inner_text(),
                offer=letter(run, "offer").input_value(), note=letter(run, "basis-note").inner_text())
    letter(run, "offer").fill("12200")
    equation(run, "新批量重新定价", 610, 12200)
    step(run, "terms")
    step(run, "preview")
    if letter(run, "review").is_visible():
        letter(run, "review").click()
    preview(run, "改量后整批报价", ["610 只", "合计 EUR 12,200.00"], ["12,000.01", "244,000.00"])

    # 新单独立建档。用不同计量单位回到报价栏，不能沿用上一单任何对外文字或价格。
    run.new(TEST["TRANSIT"])
    run.fill(qty="10", unit="件", currency="USD", price="7", fx="7.10")
    run.show_result()
    open_letter(run)
    letter(run, "kind").select_option("customer")
    step(run, "cargo")
    for name in ("item", "place"):
        run.check("异号不带回信 " + name, letter(run, name).input_value(), "")
    letter(run, "item").fill("咖啡礼盒")
    letter(run, "place").fill("新加坡客户仓")
    step(run, "offer")
    run.check("异号不带原单报价", letter(run, "offer").input_value(), "")
    pricing(run, "box")
    for name in ("perBox", "boxes"):
        run.check("异号不带装箱信息 " + name, letter(run, name).input_value(), "")
    run.capture("异号未沿用装箱数")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(390, 1440), default=[390, 1440])
    cases = {"unit": scenario, "limits": limits}
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    data = dict(test=sha256(Path(__file__).read_bytes()).hexdigest(), expected=oracle(),
                story=STORY, questions=QUESTIONS, assets={}, runs=[])
    if args.offline_check:
        print(data["expected"])
        return 0
    proof = args.proof_dir or OPS.parent / "artifacts" / datetime.now().strftime("task027-product-%Y%m%d-%H%M%S%f")
    proof.mkdir(parents=True, exist_ok=False)
    print(proof, flush=True)
    try:
        TEST["preflight"](data["assets"])
    except (OSError, RuntimeError) as exc:
        data.update(status="BLOCKED", reason=str(exc))
        TEST["SAVE"](proof / "index.json", data)
        raise
    TEST["CASES"].update(cases)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    data["runs"].append(TEST["exercise"](browser, proof, width, case))
                    data["status"] = "PASS" if all(r["status"] == "PASS" for r in data["runs"]) else "FAIL"
                    TEST["SAVE"](proof / "index.json", data)
        finally:
            browser.close()
    return int(data["status"] != "PASS")


if __name__ == "__main__":
    raise SystemExit(main())
