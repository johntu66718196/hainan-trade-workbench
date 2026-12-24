"""在本机隔离 Chrome 核对同单备案、共同成本及返回后的实际报告。"""
import argparse
from contextlib import nullcontext
from functools import partial
from pathlib import Path

from playwright.sync_api import expect

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field
from route_step_ui import reveal_route_field
import intake_browser as intake


def read_filing(page, oid, known):
    return page.evaluate("""([id, ids]) => {
      const rows=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders;
      if(rows.length!==ids.length || rows.some(o=>!ids.includes(o.id)))throw Error('只核对本场景新建的虚构订单');
      const o=rows.find(x=>x.id===id);
      const f=o.orderDraft?.fields.find(f=>f.path==='checks.filing' && f.status==='confirmed');
      return {id:o.id,story:o.voyage.story,filing:o.voyage.filingStatus,deskFiling:o.checks.filing,
        cost:o.voyage.quoteCommonCost, confirmation:f?.confirmation??null};
    }""", [oid, known])


def capture(page, prefix, selector, label):
    node = page.locator(selector)
    expect(node).to_be_visible()
    node.scroll_into_view_if_needed()
    intake.shot(page, prefix, label)
    return node.inner_text()


def step(page, n):
    if page.locator("body").get_attribute("data-page") != str(n):
        page.locator("#progress button").nth(n).click()
    expect(page.locator("body")).to_have_attribute("data-page", str(n))


def answer(page, value):
    step(page, 6)
    return page.locator(f'[data-condition="filing"][data-answer="{value}"]')


def set_answer(page, value):
    choice = answer(page, value)
    if choice.get_attribute("aria-pressed") != "true":
        reveal_condition(page, "filing")
        choice.click()
    expect(choice).to_have_attribute("aria-pressed", "true")


def start(page, story=None):
    quote = intake.quote
    quote["prepare_order"](page, intake.BASE, story)
    quote["fee"]["cost_on_main"](page)
    quote["field"](page, "baseline").fill("400000")
    quote["field"](page, "baseline").press("Tab")
    return intake.dest["order_id"](page.url)


def confirm_current(page, oid):
    # 仅为这个新建虚构单准备已有专业台确认。继续用真实页面测试另一个标签如何保存和返回。
    return page.evaluate("""id=>{
        const key='hainan_trade_desk_v16',b=JSON.parse(localStorage.getItem(key)),o=b.orders[0];
        if(b.orders.length!==1 || o.id!==id || o.voyage.filingStatus!=='no' || o.checks.filing!=='no')
            throw Error('仅能为本场景刚建立的未备案虚构单添加确认');
        o.orderDraft=HainanOrderDraft.create(o,{},{});
        const r=HainanOrderDraft.decide(o,'checks.filing',{action:'confirm',value:'no',verified:true,
            replaceExisting:true,proof:'虚构验收批次17的备案复核'});
        if(!r.ok)throw Error(r.message);
        b.orders[0]=r.order;localStorage.setItem(key,JSON.stringify(b));
        return r.order.orderDraft.fields.find(f=>f.path==='checks.filing').confirmation;
    }""", oid)


def change_cost(page):
    field = reveal_quote_field(page, "quoteCommonCost")
    expect(field).to_have_value("400000")
    field.fill("410000")
    field.press("Tab")
    expect(field).to_have_value("410000")


def check_outputs(page, data, prefix, oid, expected, known):
    quote, dest = intake.quote, intake.dest
    state = expected["deskFiling"]
    quote["fee"]["next_step"](page, 8)
    verdict = "#quickConclDoc .concl-verdict"
    report = data["report"] = capture(page, prefix, verdict, "同号主报告")
    cost_cell = page.locator("#quickConclDoc tr").filter(has_text="这批货的共同直接成本").locator("td")
    expect(cost_cell).to_have_text("410,000 元")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator(verdict)).to_be_visible()
    data["afterRefresh"] = read_filing(page, oid, known)
    data["refreshedVerdict"] = page.locator(verdict).inner_text()
    expect(cost_cell).to_have_text("410,000 元")
    intake.common["routes"](page)
    assert dest["order_id"](page.url) == oid
    dest["fill_trial"](page)
    headline = data["routeHeadline"] = capture(page, prefix, "#headline", "同号路线")
    follow = data["routeFollow"] = page.locator("#follow").inner_text()
    reveal_route_field(page, "checks")
    checks = data["routeChecks"] = page.locator("#checks").inner_text()
    data["routeReadback"] = read_filing(page, oid, known)

    question = "这两条路每批差多少？"
    # 已有专业台确认的订单可能展示其他推荐问题，直接输入同一业务问题来比较答复。
    data["routeAssistant"] = intake.export_checks["ask"](page, question, prefix, "同号路线助手")
    reply = data["routeAssistant"]["text"]

    page.locator("#resume-journey").click()
    expect(page.locator(verdict)).to_be_visible()
    assert dest["order_id"](page.url) == oid
    data["returnedReport"] = page.locator(verdict).inner_text()
    data["returned"] = read_filing(page, oid, known)
    step(page, 6)
    data["returnedChoices"] = page.locator('[data-condition="filing"][aria-pressed="true"]').evaluate_all(
        "buttons=>buttons.map(b=>b.dataset.answer)")
    reveal_condition(page, "filing")
    capture(page, prefix, '[data-condition-row="filing"]', "同号返回备案")
    assert all(data[k] == expected for k in ("editedCost", "afterRefresh", "routeReadback", "returned")), (
        f"只改成本后备案 {data['editedCost']['filing']}/{data['editedCost']['deskFiling']}，"
        f"报告 {report}，路线 {headline}，应为 {expected}"
    )
    questionnaire = expected["filing"]
    assert data["returnedChoices"] == ([questionnaire] if questionnaire else []), data["returnedChoices"]
    if expected["confirmation"]:
        for button in ("yes", "no", "unknown"):
            expect(answer(page, button)).to_be_disabled()
        page.locator('[data-condition-row="filing"] h3').click()
        locked_reply = data["confirmedAssistant"] = intake.export_checks["ask"](page, "已备案", prefix, "尝试改已确认备案")
        assert "复核记录" in locked_reply["text"], locked_reply
        assert read_filing(page, oid, known) == expected
        assert expected["confirmation"]["verified"] and expected["confirmation"]["proof"] == "虚构验收批次17的备案复核"
    assert data["returnedReport"] == data["refreshedVerdict"] == report
    if state == "no":
        assert "整批少赚 1,000 元" in report and "整批多赚 35,000 元" not in report, report
        assert "企业、产品与料件备案\n不符" in checks, checks
        assert all("多花 1,000 元" in s and "少花 35,000 元" not in s for s in (headline + follow, reply)), reply
    elif state == "unknown":
        assert "条件待核" in report and "备案" in report and "按其余享惠条件均满足试算" in report, report
        assert "企业、产品与料件备案\n待核" in checks, checks
        assert all("假设待核条件均满足" in s and "少花 35,000 元" in s for s in (headline, reply)), reply
    else:
        assert "两道门槛均已通过" in report and "整批多赚 35,000 元" in report, report
        assert "企业、产品与料件备案\n符合" in checks and "假设待核条件均满足" not in headline, checks
        assert all("少花 35,000 元" in s and "少花 840,000 元" in s for s in (headline + follow, reply)), reply


def exercise(page, data, prefix, prior="yes", state="no", parallel=True, confirmed=False):
    oid = data["order"] = start(page)
    if prior != "yes":
        set_answer(page, prior)
        step(page, 7)
    initial = data["initial"] = read_filing(page, oid, [oid])
    assert initial["filing"] == initial["deskFiling"] == prior and initial["cost"] == "400000", initial
    with (page.context.new_page() if parallel else nullcontext(page)) as editor:
        if parallel:
            editor.on("pageerror", lambda e: data["errors"].append(str(e)))
            editor.goto(intake.BASE + "?order=" + oid, wait_until="domcontentloaded")
            expect(intake.quote["field"](editor, "quoteCommonCost")).to_have_value("400000")
        if state:
            set_answer(page, state)
        else:
            active = answer(page, prior)
            expect(active).to_have_attribute("aria-pressed", "true")
            reveal_condition(page, "filing")
            active.click()
            expect(active).to_have_attribute("aria-pressed", "false")
        expected = {**initial, "filing": state, "deskFiling": state or "unknown"}
        assert read_filing(page, oid, [oid]) == expected
        if confirmed:
            expected["confirmation"] = confirm_current(page, oid)
        data["editedFiling"] = read_filing(page, oid, [oid])
        assert data["editedFiling"] == expected
        reveal_condition(page, "filing")
        capture(page, prefix, '[data-condition-row="filing"]', "甲保存备案")
        if not parallel:
            step(page, 7)
        change_cost(editor)
        data["editedCost"] = read_filing(editor, oid, [oid])
        capture(editor, prefix, '[data-quote-summary]', "只改直接成本")
        check_outputs(editor, data, prefix, oid, {**expected, "cost": "410000"}, [oid])


def assistant_reanswers(first, data, prefix):
    oid = data["order"] = start(first)
    step(first, 6)
    with first.context.new_page() as second:
        second.on("pageerror", lambda e: data["errors"].append(str(e)))
        second.goto(intake.BASE + "?order=" + oid, wait_until="domcontentloaded")
        expect(answer(second, "yes")).to_have_attribute("aria-pressed", "true")
        reveal_condition(second, "filing")
        second.locator('[data-condition-row="filing"] h3').click()
        set_answer(first, "no")
        saved_no = data["editedFiling"] = read_filing(first, oid, [oid])
        assert saved_no["filing"] == saved_no["deskFiling"] == "no"
        # 乙看到的仍是旧 yes。主动向助手重答 yes 应算一次实际编辑。
        expect(answer(second, "yes")).to_have_attribute("aria-pressed", "true")
        reply = data["questionnaireAssistant"] = intake.export_checks["ask"](second, "已备案", prefix, "旧标签向助手重答")
        assert "已记下" in reply["text"] or "自述记录" in reply["text"], reply
        expected = {**saved_no, "filing": "yes", "deskFiling": "yes"}
        assert read_filing(second, oid, [oid]) == expected
        step(second, 7)
        change_cost(second)
        data["editedCost"] = read_filing(second, oid, [oid])
        check_outputs(second, data, prefix, oid, {**expected, "cost": "410000"}, [oid])


def unlocked_desk_edit(page, data, prefix):
    oid = data["order"] = start(page)
    set_answer(page, "yes")
    old = data["initial"] = read_filing(page, oid, [oid])
    assert old["filing"] == old["deskFiling"] == "yes" and old["confirmation"] is None
    # 从真正的专业台普通表单改值。这一选择不会建立带凭证的复核锁。
    with page.context.new_page() as desk:
        desk.on("pageerror", lambda e: data["errors"].append(str(e)))
        desk.goto(page.evaluate("id=>HainanOrderNavigation.deskUrl('calc',id)", oid), wait_until="domcontentloaded")
        assert intake.dest["order_id"](desk.url) == oid
        switch = desk.locator('[data-dview="form"]')
        if switch.is_visible():
            switch.click()
        field = desk.locator('[data-bind="checks.filing"]')
        expect(field).to_have_value("yes")
        field.select_option("no")
        expect(field).to_have_value("no")
        data["deskChanged"] = read_filing(desk, oid, [oid])
        assert data["deskChanged"] == {**old, "deskFiling": "no"}
        capture(desk, prefix, '[data-bind="checks.filing"]', "普通专业台改未备案")
    page.goto(intake.BASE + "?order=" + oid, wait_until="domcontentloaded")
    prior = answer(page, "no")
    expect(prior).to_have_attribute("aria-pressed", "true")
    expect(prior).to_be_enabled()
    data["beforeExplicitYes"] = read_filing(page, oid, [oid])
    reveal_condition(page, "filing")
    capture(page, prefix, '[data-condition-row="filing"]', "重开显示未备案")
    set_answer(page, "yes")
    data["afterExplicitYes"] = read_filing(page, oid, [oid])
    page.reload(wait_until="domcontentloaded")
    assert intake.dest["order_id"](page.url) == oid
    data["afterExplicitRefresh"] = read_filing(page, oid, [oid])
    reveal_condition(page, "filing")
    capture(page, prefix, '[data-condition-row="filing"]', "更正后刷新")
    assert data["afterExplicitYes"] == data["afterExplicitRefresh"] == old, data["afterExplicitYes"]
    expect(answer(page, "yes")).to_have_attribute("aria-pressed", "true")
    step(page, 7)
    change_cost(page)
    data["editedCost"] = read_filing(page, oid, [oid])
    check_outputs(page, data, prefix, oid, {**old, "cost": "410000"}, [oid])


def different_orders(first, data, prefix):
    oid = data["order"] = start(first)
    with first.context.new_page() as second:
        second.on("pageerror", lambda e: data["errors"].append(str(e)))
        other = data["otherOrder"] = start(second, "从越南进口咖啡生豆，在海南烘焙后卖到广东。")
        assert other != oid
        known = [oid, other]
        before = read_filing(first, oid, known)
        other_before = read_filing(second, other, known)
        assert before["story"] != other_before["story"]
        set_answer(first, "no")
        change_cost(second)
        expected = {**before, "filing": "no", "deskFiling": "no"}
        assert read_filing(second, oid, known) == expected
        data["editedCost"] = read_filing(second, other, known)
        check_outputs(second, data, prefix, other, {**other_before, "cost": "410000"}, known)
        first.reload(wait_until="domcontentloaded")
        assert intake.dest["order_id"](first.url) == oid
        expect(answer(first, "no")).to_have_attribute("aria-pressed", "true")
        data["otherOrderUnchanged"] = read_filing(first, oid, known)
        assert data["otherOrderUnchanged"] == expected
        reveal_condition(first, "filing")
        capture(first, prefix, '[data-condition-row="filing"]', "另一编号保持未备案")


if __name__ == "__main__":
    cases = {"跨标签核对备案": exercise, "单标签备案对照": partial(exercise, parallel=False),
             "反向改为已备案": partial(exercise, prior="no", state="yes"),
             "改为待核": partial(exercise, state="unknown"), "主动清空": partial(exercise, state=""),
             "助手主动重答旧值": assistant_reanswers,
             "已有专业台确认": partial(exercise, confirmed=True), "不同编号各自保存": different_orders,
             "更正专业台未锁定旧答复": unlocked_desk_edit}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", choices=[1440, 390], type=int, default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    parser.add_argument("--cases", choices=cases, nargs="+", default=list(cases))
    args = parser.parse_args()
    intake.CASES.update(cases)
    intake.run_suite(intake.quote["isolated_page"], args.widths, args.cases, args.proof_dir, intake.BASE)
