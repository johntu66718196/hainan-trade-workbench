"""在本机 8875 的隔离页面核对助手答复、页面状态和虚构单据。"""
import argparse
import json
import runpy
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from document_step_ui import show_in_details

import intake_browser as ui


def confirm_export(page):
    # 使用与 intake_browser.confirmed_destination 相同的专业台确认流程，只处理新建的虚构单。
    order = ui.facts_at_first_step(page)["id"]
    page.evaluate("""id => {
      const key='hainan_trade_desk_v16', b=JSON.parse(localStorage.getItem(key)), o=b.orders[0];
      if(b.orders.length!==1||o.id!==id)throw Error('仅限本次虚构单');
      o.orderDraft=HainanOrderDraft.create(o,{},{});
      const result=HainanOrderDraft.decide(o,'flow',{action:'confirm',value:'export',
        verified:true,replaceExisting:true,proof:'虚构出口批次确认'});
      if(!result.ok)throw Error(result.message);
      b.orders[0]=result.order;
      localStorage.setItem(key,JSON.stringify(b));
    }""", order)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator('[data-flow="export"]')).to_have_attribute("aria-pressed", "true")
    return order


def ask(page, question):
    panel = page.locator("#companion-panel")
    if not panel.is_visible():
        page.locator("[data-companion-toggle]").click()
    turns = panel.locator(".companion-turn").filter(has=page.locator(".companion-question", has_text=question))
    count = turns.count()
    chat = panel.locator("#companion-question")
    chat.fill(question)
    chat.press("Enter")
    expect(turns).to_have_count(count + 1)
    expect(turns.last.locator(".companion-source")).to_contain_text("页面操作")
    return turns.last.locator(".companion-answer").text_content()


def close_panel(page):
    if page.locator("#companion-panel").is_visible():
        page.locator("[data-companion-toggle]").click()


def locked(page, check):
    ui.home(page, "")
    reply = ask(page, "打开逐项填写本单")
    hint = page.locator("#story-feedback").text_content()
    check("缺少业务描述", reply, bool(hint) and hint in reply and "已操作" not in reply, "0", hint=hint)
    close_panel(page)
    page.locator("#story").fill(ui.IMPORT)
    ui.action(page, "next")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    order = confirm_export(page)
    reply = ask(page, "把销售去向选为卖到内地")
    notice = page.locator("#notice").text_content()
    selected = page.locator("[data-flow][aria-pressed=true]").get_attribute("data-flow")
    check("明细已确认出口", reply, selected == "export" and "明细" in notice and notice in reply
          and "已操作" not in reply, "1", selected=selected, notice=notice, order=order)
    reply = ask(page, "定位本批测算报告")
    status = page.locator("[data-site-status]")
    expect(status).to_contain_text("尚未解锁")
    # Only observe the existing public directory request. The action feedback must outlast it.
    page.wait_for_function("""()=>performance.getEntriesByType("resource").some(
        entry=>new URL(entry.name).pathname==="/assistant-site-index.json")""")
    page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
    expect(status).to_contain_text("尚未解锁")
    expect(status.get_by_role("button", name="按业务找说明")).to_have_count(0)
    check("定位未解锁报告", reply, "尚未解锁" in reply, "1", status=status.text_content())
    page.reload(wait_until="domcontentloaded")
    expect(page.locator('[data-flow="export"]')).to_have_attribute("aria-pressed", "true")
    facts = ui.facts_at_first_step(page)
    assert facts["id"] == order and facts["deskFlow"] == "export", facts


def editing(page, check):
    ui.home(page, ui.UNKNOWN)
    ui.action(page, "next")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    reply = ask(page, "把销售去向选为卖到内地")
    flow = page.locator("[data-flow][aria-pressed=true]").get_attribute("data-flow")
    check("切换为内销", reply, flow == "mainland" and "已选" in reply and "卖到内地" in reply, "1", flow=flow)
    close_panel(page)
    ui.action(page, "next")
    amount = page.locator('[data-value="imported"]')
    ask(page, "选择价格还没定")
    expect(amount).not_to_be_editable()
    name = amount.get_attribute("aria-label")
    reply = ask(page, "把" + name + "改成 30000")
    check("只读金额", reply, "不可更改" in reply and amount.input_value() == "", "2", amount=amount.input_value())
    close_panel(page)
    show_in_details(page.locator('[data-document-mode="total"]')).click()
    show_in_details(page.locator('[data-action="direct-cny"]')).click()
    expect(amount).to_be_editable()
    before = amount.input_value()
    reply = ask(page, "把" + name + "改成 -12")
    check("全名拒绝负数", reply, "负数" in reply and amount.input_value() == before, "2", amount=amount.input_value())
    reply = ask(page, "把" + name + "改成 1234.555")
    check("金额校验失败", reply, "金额" in reply and amount.input_value() == before, "2", amount=amount.input_value())
    # 手工输入时原页允许暂存有误的文字，跳转时须反馈原校验原因。
    close_panel(page)
    amount.fill("1234.555")
    hint = amount.evaluate("el => el.validationMessage")
    reply = ask(page, "打开下一步")
    check("金额不合格时阻止翻页", reply, bool(hint) and hint in reply and "已操作" not in reply, "2", hint=hint)
    reply = ask(page, "把" + name + "改成 12345")
    check("修正金额", reply, "12345" in reply and amount.input_value() == "12345"
          and amount.evaluate("el => el.validity.valid"), "2", amount=amount.input_value())
    reply = ask(page, "打开下一步")
    check("修正后正常翻页", reply, "境内采购" in reply, "3")
    close_panel(page)
    for step in ("4", "5", "6"):
        ui.action(page, "next")
        expect(page.locator("body")).to_have_attribute("data-page", step)
    for tag in ("首次选择", "重复选择"):
        close_panel(page)
        reveal_condition(page, "legal")
        reply = ask(page, "把海南登记与独立法人选为是")
        pressed = page.locator("[data-condition=legal][data-answer=yes]").get_attribute("aria-pressed")
        check(tag, reply, pressed == "true" and "已选" in reply, "6", pressed=pressed)
    close_panel(page)
    reveal_condition(page, "legal")
    reply = ask(page, "把海南登记与独立法人选为不是")
    selected = page.locator("[data-condition=legal][aria-pressed=true]").get_attribute("data-answer")
    check("明确更正原答", reply, selected == "no" and "不是" in reply and "已选" in reply, "6", selected=selected)
    reply = ask(page, "定位进口料件")
    check("定位已访问步骤", reply, "进口料件" in reply and amount.input_value() == "12345", "2")
    expect(page.locator("#companion-panel")).to_be_hidden()
    amount.fill("123.456")
    reply = ask(page, "定位境内采购")
    hint = amount.evaluate("el => el.validationMessage")
    check("已解锁步骤也要校验", reply, bool(hint) and hint in reply, "2", hint=hint)


def material(page, check):
    ui.home(page, ui.IMPORT)
    ui.action(page, "next")
    ui.action(page, "next")
    amount = page.locator("[data-value=imported]")
    name = page.locator("[data-public=material]")
    origin = page.locator("[data-public=origin]")
    details = page.locator("#work details summary").filter(has_text="补充料件与原产地")
    amount.fill("400000")
    details.click()
    name.fill("")
    origin.fill("越南")
    details.click()
    expect(name).to_be_hidden()

    def edit(tag, command, expected, goods, feedback):
        reply = ask(page, command)
        actual = [box.input_value() for box in (amount, name, origin)]
        check(tag, reply, actual == [expected, goods, "越南"] and feedback in reply,
              "2", command=command, amountNameOrigin=actual)

    edit("空品名拒绝负数", "请把进口料件改为 -380000 元", "400000", "", "负数")
    edit("填写品名", "把进口料件改成咖啡生豆", "400000", "咖啡生豆", "咖啡生豆")
    edit("已有品名拒绝负数", "请把进口料件改为 -380000 元", "400000", "咖啡生豆", "负数")
    page.reload(wait_until="domcontentloaded")
    actual = [box.input_value() for box in (amount, name, origin)]
    check("保留原单", "", actual == ["400000", "咖啡生豆", "越南"], "2", amountNameOrigin=actual)
    edit("负万元", "把进口料件改为负38万元", "400000", "咖啡生豆", "负数")
    edit("正数带单位", "把进口料件填写为 38 万元", "380000", "咖啡生豆", "380000")
    edit("人民币千分位", "请把进口料件改为人民币 360,000 元", "360000", "咖啡生豆", "360000")
    edit("正数无单位", "把进口料件设为 350000", "350000", "咖啡生豆", "350000")
    edit("中文金额", "把进口料件改为三十四万元", "340000", "咖啡生豆", "340000")
    edit("外币不换算", "把进口料件设为 38 美元", "340000", "咖啡生豆", "人民币")
    edit("单价不能代替总价", "把进口料件设为 38 元/件", "340000", "咖啡生豆", "整批")
    edit("千分位不合法", "把进口料件设为 34,00 元", "340000", "咖啡生豆", "金额")
    edit("科学记数法不写品名", "把进口料件设为 3.4e5", "340000", "咖啡生豆", "金额")
    edit("品名栏不能写入金额", "把进口料件品名改为 35 万元", "340000", "咖啡生豆", "品名")
    edit("型号开头的品名", "把进口料件改为 304 不锈钢", "340000", "304 不锈钢", "304 不锈钢")
    edit("同样数字的金额", "把进口料件填写为 304 元", "304", "304 不锈钢", "304")
    edit("明确指定品名", "把进口料件品名改为 316L 不锈钢", "304", "316L 不锈钢", "316L 不锈钢")
    edit("明确指定金额", "把进口料件金额设为 0 元", "0", "316L 不锈钢", "0")
    page.reload(wait_until="domcontentloaded")
    actual = [box.input_value() for box in (amount, name, origin)]
    check("正确修改刷新后", "", actual == ["0", "316L 不锈钢", "越南"], "2", amountNameOrigin=actual)
    ask(page, "选择价格还没定")
    expect(amount).not_to_be_editable()
    edit("只读时不能改写品名", "把进口料件设为 22 万元", "", "316L 不锈钢", "不可更改")


def run(browser, width, case, proof, serial_assets):
    errors, api, results = [], [], []
    page = ui.quote["isolated_page"](browser, width, ui.BASE, errors)
    assets = {}
    if serial_assets:
        serial_assets(page.context, {"assets": assets, "errors": errors})
    page.on("request", lambda req: api.append(req.method) if urlsplit(req.url).path.startswith("/api/assistant/") else None)

    def check(tag, reply, ok, expected, **detail):
        step = page.locator("body").get_attribute("data-page")
        passed = ok and step == expected
        results.append(dict(test=tag, passed=passed, page=step, reply=reply, **detail))
        print(width, tag, "PASS" if passed else "FAIL", reply, flush=True)
        page.screenshot(path=proof / f"{width}-{tag}.png", animations="disabled")

    try:
        case(page, check)
        page.wait_for_load_state("networkidle")
    finally:
        page.context.close()
        script = sha256((ui.ROOT / "companion-actions.js").read_bytes()).hexdigest()
        if serial_assets and assets.get("/companion-actions.js") != script:
            errors.append("实测脚本与工作树不同")
        (proof / f"{width}-{case.__name__}.json").write_text(json.dumps(dict(
            script=script, assets=assets,
            checks=results, pageErrors=errors, assistantApiAttempts=api), ensure_ascii=False, indent=2), "utf-8")
        if errors or api:
            print(width, case.__name__, "ERROR", errors, api, flush=True)
    return not errors and not api and all(row["passed"] for row in results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof-dir", type=Path, required=True)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    parser.add_argument("--serial-assets", action="store_true", help="复用测试岗同一静态白名单的串行加载")
    cases = {case.__name__: case for case in (locked, editing, material)}
    parser.add_argument("--cases", nargs="+", choices=list(cases), default=list(cases))
    args = parser.parse_args()
    serial = runpy.run_path(str(ui.OPS / "test-qa-assistant-browser.py"))["serial_assets"] if args.serial_assets else None
    args.proof_dir.mkdir(parents=True, exist_ok=False)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        passed = [run(browser, width, cases[key], args.proof_dir, serial) for width in args.widths for key in args.cases]
        browser.close()
    if not all(passed):
        raise SystemExit("有操作反馈与页面不一致，详见独立证据目录。")
