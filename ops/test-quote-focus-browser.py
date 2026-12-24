"""用同一批虚构进口料件检查售价、三笔费用和生成报告在首屏是否真的能操作。"""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import runpy

from playwright.sync_api import expect, sync_playwright

import intake_browser as ui
from condition_step_ui import reveal_condition

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
UX = runpy.run_path(str(OPS / "test-companion-ux-browser.py"))
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。进口料件6.96万元，境内采购2万元"
STORIES = {"agreed": STORY + "，内销成交价12万元。", "missing": STORY + "。"}
FEES = {"quoteCommonCost": "96000", "quoteOrdinaryDuty": "6960", "quoteReliefCost": "1000"}
SALE = {"basis": "agreed", "sale": "120000"}
FILES = ("index.html", "voyage.js", "voyage-data.js", "voyage-report.js", "story-intake.js", "spatial.css",
         "tariff-companion.css", "tariff-companion.js", "companion-interaction.js", "question-help.css")
QUESTIONS = {
    "sale": "整批内销价格", "rate": "进口料件适用税率", "paid": "现行实缴基础进口关税",
    "extra": "享惠方案新增费用", "baseline": "现行整批含税成本",
    "quoteCommonCost": "材料、生产和交付等直接成本", "quoteOrdinaryDuty": "普通纳税的基础进口关税",
    "quoteReliefCost": "享惠另需的费用",
}


def signatures():
    return {f: sha256((ROOT / f).read_bytes()).hexdigest() for f in FILES}


def measure(page):
    # 不用可视区过滤栏数。屏外多出一栏也算实际要求用户填写。
    return page.evaluate("""async () => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const one = s => document.querySelector(s);
      const seen = el => el?.checkVisibility({visibilityProperty:true, opacityProperty:true}) &&
                         el.getClientRects().length && !el.closest('[hidden]');
      const dock = one('#tariff-companion').getBoundingClientRect();
      const rect = r => [r.left,r.top,r.right,r.bottom];
      const target = el => {
        const r = el.getBoundingClientRect();
        let hits = 0;
        for (const x of [.12,.5,.88]) for (const y of [.15,.5,.85])
          if (el.contains(document.elementFromPoint(r.x+x*r.width,r.y+y*r.height))) hits++;
        return {box:rect(r), hits, view:r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight,
                overlap:r.left<dock.right && dock.left<r.right && r.top<dock.bottom && dock.top<r.bottom,
                text:(el.matches('input,select,textarea') ? el.value : el.innerText).trim(),
                disabled:!!el.disabled};
      };
      const edits = [...document.querySelectorAll('#work input:not([readonly]),#work textarea,#work select')]
        .filter(seen);
      const fields = edits.map(e => e.hasAttribute('data-sale-basis') ? 'basis' :
        e.hasAttribute('data-compare-mode') ? 'compareMode' : e.hasAttribute('data-duty-mode') ? 'dutyMode' :
        e.dataset.dutyField ? e.dataset.dutyIndex + '.' + e.dataset.dutyField : e.dataset.value || e.id);
      const controls = Object.fromEntries(edits.map((e,i)=>[fields[i],target(e)]));
      for (const [k,s] of Object.entries({adjust:'details.quote-sale > summary',cost:'[data-quote-cost]',
            report:'#controls [data-action=next]',back:'#controls [data-action=back]',progress:'#progress'}))
        if (seen(one(s))) controls[k]=target(one(s));
      const tip = one('.companion-invitation p');
      return {scrollY, viewport:[innerWidth,innerHeight], width:document.documentElement.scrollWidth,
        dock:rect(dock), assistant:seen(tip)?tip.innerText:'', open:!!one('details.quote-sale[open]'),
        compare:!!one('details.quote-compare[open]'),
        tipHeight:seen(tip)?[tip.clientHeight,tip.scrollHeight]:null,
        fields, controls, focus:document.activeElement.dataset.value || document.activeElement.tagName,
        amounts:[...document.querySelectorAll('[data-quote-outcome] dd')].filter(seen).map(target),
        summary:one('[data-quote-summary]').innerText};
    }""")


def tap(page, width, item):
    # 只点刚才测到的坐标。让 Playwright 自动滚动到按钮会掩盖首屏失败。
    left, top, right, bottom = item["box"]
    if not item["view"] or item["hits"] != 9 or item["overlap"] or item["disabled"]:
        raise AssertionError(f"无法直接操作 {item}")
    pointer = page.touchscreen.tap if width < 600 else page.mouse.click
    pointer((left + right) / 2, (top + bottom) / 2)


def next_page(page, step):
    page.locator(UX["NEXT"]).click()
    expect(page.locator("body")).to_have_attribute("data-page", str(step))


def enter_quote(page, case):
    ui.home(page, STORIES[case])
    for step in range(1, 5):
        next_page(page, step)
    if case == "agreed":
        expect(page.locator("[data-sale-basis]")).to_have_value("agreed")
        expect(page.locator('[data-value="sale"]')).to_have_value("120000")
    order_id = ui.dest["order_id"](page.url)
    next_page(page, 5)
    if case == "agreed":
        expect(page.locator("#work")).to_contain_text("33.93%")
    next_page(page, 6)
    answers = {"legal": "yes", "industry": "yes", "filing": "unknown"}
    if case == "agreed":
        answers.update(filing="yes", process="make", exceptions="clear", regime="bonded")
    for key, value in answers.items():
        reveal_condition(page, key).locator(f'[data-answer="{value}"]').click()
    next_page(page, 7)
    expect(page.locator("#tariff-companion")).to_have_count(1)
    expect(page.locator("#tariff-companion")).to_be_visible()
    expect(page.locator("details.quote-sale > summary")).to_be_visible()
    return order_id


def check_hint(tag, frame, errors):
    # 只核对实际追问。解释里提到另一种价格或费用并不代表要求用户填它。
    hint = frame["assistant"]
    if tag in ("missing", "adjust", "single", "method", "row-0", "returned") and not hint:
        errors.append(f"{tag} 未看到当前步骤的助手提示")
    for field, label in QUESTIONS.items():
        if label + "是多少" in hint and field not in frame["fields"]:
            errors.append(f"{tag} 助手追问隐藏的 {field}，{hint}")
    if "准备把生产移到海南" in hint and "compareMode" not in frame["fields"]:
        errors.append(f"{tag} 助手追问已收起的生产方案")
    if "核对品名、计税金额和税率" in hint and not any(k.endswith(".amount") for k in frame["fields"]):
        errors.append(f"{tag} 助手仍在要求核对已收起的料件")
    if "税率依据可以写明" in hint and not any(k.endswith(".basis") for k in frame["fields"]):
        errors.append(f"{tag} 助手仍提示已收起的依据")


def compare_production(page, width, states, shot, errors):
    # 独立记录可选比较，避免把长表允许的滚动用于原有 28 个首屏断言。
    def check(tag, fields, *, sale=False, compare=True):
        frame = states[tag] = measure(page)
        shot("compare-" + tag)
        check_hint(tag, frame, errors)
        if frame["fields"] != list(fields) or len(frame["fields"]) > 3:
            errors.append(f"{tag} 应显示 {fields}，实际 {frame['fields']}")
        if frame["open"] != sale or frame["compare"] != compare or frame["width"] > width:
            errors.append(f"{tag} 展开状态或页面宽度异常")
        if "report" not in frame["controls"] or len(frame["amounts"]) != 2:
            errors.append(f"{tag} 报价结果或生成报告入口丢失")
        return frame

    def click(selector):
        page.locator(selector).click()

    compare = "details.quote-compare > summary"
    method = "details.quote-method"
    click("details.quote-sale > summary")
    check("adjust", SALE, sale=True, compare=False)
    click(compare)
    single = {"rate": "10", "extra": "1200", "baseline": "101000"}
    check("single", single)
    for key, value in single.items():
        field = page.locator(f'[data-value="{key}"]')
        field.fill(value)
        expect(field).to_have_value(value)
    check("single-filled", single)
    click(method + " > summary")
    modes = ("compareMode", "dutyMode")
    check("method", modes)
    expect(page.locator("[data-compare-mode]")).to_have_value("mainland")
    duty = page.locator("[data-duty-mode]")
    expect(duty).to_have_value("single")
    duty.select_option("lines")
    expect(duty).to_have_value("lines")
    check("lines", modes)
    click(method + " [data-compare-return]")
    expenses = ("extra", "baseline")
    check("line-expenses", expenses)
    for i, (name, amount) in enumerate((("轴承一", "40000"), ("轴承二", "29600"))):
        row = f'details[data-duty-row="{i}"]'
        click('[data-action="add-duty"]' if i else row + " > summary")
        item = {"name": name, "amount": amount, "rate": "10"}
        fields = [f"{i}.{k}" for k in item]
        check(f"row-{i}", fields)
        for key, value in item.items():
            field = page.locator(row + f' [data-duty-field="{key}"]')
            field.fill(value)
            expect(field).to_have_value(value)
        check(f"filled-{i}", fields)
        if i == 0:
            basis = row + " .quote-basis > summary"
            click(basis)
            check("basis", ["0.basis"])
            click(basis)
            check("basis-back", fields)
    click(row + " [data-compare-return]")
    status = page.locator("[data-duty-status]")
    expect(status).to_be_visible()
    expect(status).to_contain_text("6,960")
    check("totals", expenses)["duty"] = status.inner_text()
    for key in expenses:
        expect(page.locator(f'[data-value="{key}"]')).to_have_value(single[key])
    click("[data-compare-close]")
    expect(page.locator('[data-value="quoteCommonCost"]')).to_be_focused()
    check("returned", FEES, compare=False)
    click(compare)
    check("reopen", expenses)
    click(compare)
    check("closed", FEES, compare=False)
    for key, value in FEES.items():
        expect(page.locator(f'[data-value="{key}"]')).to_have_value(value)
    expect(page.locator("details.quote-sale > summary")).to_contain_text("已成交价 120,000")


def exercise(browser, folder, width, case):
    prefix = f"{width}-{case}"
    errors, states, comparisons = [], {}, {}
    page = UX["quote"]["isolated_page"](browser, width, UX["BASE"], errors)
    page.route("**/*", UX["serial_assets"])
    page.set_default_timeout(7000)

    def shot(tag):
        page.screenshot(path=folder / f"{prefix}-{tag}.png", animations="disabled")

    def inspect(tag, expected, price="120,000"):
        frame = states[tag] = measure(page)
        shot(tag)
        check_hint(tag, frame, errors)
        if frame["compare"]:
            errors.append(f"{tag} 比较表未收起")
        controls = frame["controls"]
        sale_open = "basis" in expected
        if frame["fields"] != list(expected) or len(frame["fields"]) > 3 or frame["open"] != sale_open:
            errors.append(f"{tag} 栏位或售价展开状态错误 {frame['fields']}")
        if frame["scrollY"] != 0 or frame["width"] > width or frame["viewport"] != [width, 844]:
            errors.append(f"{tag} 视口异常或发生滚动")
        required = ["adjust", "back", "report", "progress", *expected]
        if sale_open:
            required.append("cost")
        elif "cost" in controls:
            errors.append(f"{tag} 已收起售价仍显示费用切换按钮")
        for k in required:
            item = controls.get(k)
            if not item or item["disabled"] or not item["view"] or item["overlap"] or item["hits"] != 9:
                errors.append(f"{tag} {k} 未完整可点 {item}")
            elif k in expected and item["text"] != expected[k]:
                errors.append(f"{tag} {k} 显示 {item['text']!r} 应为 {expected[k]!r}")
        if "生成" not in controls["report"]["text"] or "报告" not in controls["report"]["text"]:
            errors.append(f"{tag} 生成报告按钮文案错误")
        for k in ("report", "cost"):
            if k in controls:
                box = controls[k]["box"]
                if box[3] - box[1] < 44:
                    errors.append(f"{tag} {k} 按钮高度不足 44 像素")
        if not sale_open and price not in controls["adjust"]["text"]:
            errors.append(f"{tag} 售价摘要有误")
        if not sale_open and price == "120,000" and "已成交价" not in controls["adjust"]["text"]:
            errors.append(f"{tag} 未标已成交价")
        if expected == FEES:
            if len(frame["amounts"]) != 2 or "5,960" not in frame["summary"]:
                errors.append(f"{tag} 缺两笔余款或差额")
            for amount, value in zip(frame["amounts"], ("17,040", "23,000")):
                if value not in amount["text"] or not amount["view"] or amount["overlap"]:
                    errors.append(f"{tag} 余款显示异常 {amount}")
        return controls

    try:
        order_id = enter_quote(page, case)
        empty = dict.fromkeys(FEES, "")
        basis = page.locator("[data-sale-basis]")
        sale = page.locator('[data-value="sale"]')
        if case == "missing":
            blank = {"basis": "target", "sale": ""}
            controls = inspect("missing", blank)
            tap(page, width, controls["cost"])
            expect(page.locator('[data-value="quoteCommonCost"]')).to_be_focused()
            controls = inspect("skipped", empty, "待填写")
            tap(page, width, controls["adjust"])
            inspect("reopen", blank)
            basis.select_option("agreed")
            sale.fill("120000")
            controls = inspect("entered", SALE)
            tap(page, width, controls["cost"])
            expect(page.locator('[data-value="quoteCommonCost"]')).to_be_focused()
        inspect("expenses", empty)
        for key, value in FEES.items():
            field = page.locator(f'[data-value="{key}"]')
            field.fill(value)
            expect(field).to_have_value(value)
        controls = inspect("priced", FEES)
        if case == "agreed":
            tap(page, width, controls["adjust"])
            inspect("adjust", SALE)
            basis.select_option("target")
            expect(sale).to_have_value("")
            sale.fill("118000")
            inspect("target", {"basis": "target", "sale": "118000"})
            basis.select_option("agreed")
            controls = inspect("restore", SALE)
            tap(page, width, controls["cost"])
            expect(page.locator('[data-value="quoteCommonCost"]')).to_be_focused()
            controls = inspect("restored", FEES)
        tap(page, width, controls["report"])
        expect(page.locator("body")).to_have_attribute("data-page", "8")
        report = page.locator("#quickConclDoc")
        expect(report).to_be_visible()
        shot("report")
        for value in ("17,040", "23,000", "5,960"):
            expect(report).to_contain_text(value)
        if not order_id or ui.dest["order_id"](page.url) != order_id:
            errors.append("生成报告时订单编号改变")
        page.locator('#controls [data-action="back"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "7")
        inspect("back", FEES)
        if ui.dest["order_id"](page.url) != order_id:
            errors.append("返回报价时订单编号改变")
        if case == "agreed":
            compare_production(page, width, comparisons, shot, errors)
            if ui.dest["order_id"](page.url) != order_id:
                errors.append("生产比较后订单编号改变")
    except Exception as exc:
        errors.append(repr(exc)[:700])
        if not page.is_closed():
            shot("failed")
    finally:
        page.context.close()
    print(prefix, errors or "通过", flush=True)
    return dict(case=prefix, story=STORIES[case], states=states, comparisons=comparisons, errors=errors)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(390, 1440), default=(390, 1440))
    args = parser.parse_args()
    if UX["BASE"] != ui.BASE or ui.BASE != "http://127.0.0.1:8875/":
        raise SystemExit("仅允许本机 8875 隔离预览")
    folder = ROOT / "artifacts" / ("task027-ux-" + datetime.now().strftime("%H%M%S%f"))
    folder.mkdir(parents=True)
    print(folder.relative_to(ROOT), flush=True)
    start, runs = signatures(), []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in dict.fromkeys(args.widths):
            for case in STORIES:
                runs.append(exercise(browser, folder, width, case))
                log = dict(start=start, end=signatures(), runs=runs)
                (folder / "index.json").write_text(json.dumps(log, ensure_ascii=False, indent=2), "utf-8")
        browser.close()
    if any(run["errors"] for run in runs) or start != log["end"]:
        raise SystemExit("有未通过场景或运行中资源变更，详见 index.json")


if __name__ == "__main__":
    main()
