"""只用本机隔离的虚构订单，核对成交价、口径以及价格的来源。"""
import argparse
from contextlib import contextmanager
from decimal import Decimal
from functools import partial
import json
from pathlib import Path

from playwright.sync_api import expect

from document_step_ui import show_document_field, show_in_details
from quote_step_ui import reveal_quote_field

import intake_browser as ui
from example_picker_ui import choose_case
from film import skip_opening


def facts(page, oid):
    return page.evaluate("""id=>{
        const o=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders.find(o=>o.id===id);
        if(!o || !o.voyage)throw Error('未找到本场景的虚构编号');
        const v=o.voyage, modes=JSON.parse(v.quoteModes||'{}');
        return {id, sale:v.sale,deskSale:String(o.sale??''),basis:v.saleBasis??'',cost:v.quoteCommonCost,
          mode:modes.sale??'',beforeUnknown:modes.saleBeforeUnknown??'',rows:JSON.parse(v.lineDrafts||'{}').sale??[],
          alternatives:JSON.parse(v.saleAlternatives||'{}'),sample:(v.exampleKeys||'').split(',').includes('sale')};
    }""", oid)


def fill(locator, value):
    locator.fill(value)
    locator.press("Tab")


def price(page):
    field = ui.quote["field"](page, "sale")
    if not field.is_visible():
        # 同一字段也在销售单据页使用，按当前页的原生折叠层级展开。
        show_in_details(field)
    expect(field).to_be_visible()
    return field


def shot(page, prefix, name, locator):
    locator.scroll_into_view_if_needed()
    ui.shot(page, prefix, name)


@contextmanager
def other(page, data, oid, desk=False):
    with page.context.new_page() as second:
        second.on("pageerror", lambda error: data["errors"].append(str(error)))
        path = "desk.html?order=" + oid + "#calc" if desk else "?order=" + oid
        second.goto(ui.BASE + path, wait_until="domcontentloaded")
        (second.locator("#f-sale") if desk else ui.quote["field"](second, "quoteCommonCost")).wait_for(state="attached")
        yield second


def money(a, b):
    assert a == b == "" or a != "" and b != "" and Decimal(a) == Decimal(b), (a, b)


def start(page, data):
    ui.quote["prepare_order"](page, ui.BASE)
    oid = data["order"] = ui.dest["order_id"](page.url)
    before = data["initial"] = facts(page, oid)
    assert before["basis"] == "agreed" and before["cost"] == "400000"
    money(before["sale"], "500000")
    money(before["deskSale"], "500000")
    return oid


def after_cost(page, oid, prior, data, prefix, expected, basis):
    fill(reveal_quote_field(page, "quoteCommonCost"), "410000")
    latest = data["afterCost"] = facts(page, oid)
    shot(page, prefix, "乙改成本后", page.locator("[data-quote-summary]"))
    assert latest == {**prior, "cost": "410000"}, (prior, latest)
    ui.quote["fee"]["next_step"](page, 8)
    report = page.locator("#quickConclDoc")
    row = report.locator("tr").filter(has_text=basis + "（整批不含税）")
    for stage in ("report", "refreshReport"):
        if stage == "refreshReport":
            page.reload(wait_until="domcontentloaded")
        expect(row).to_have_count(1)
        data[stage] = row.inner_text()
        expect(row.locator("td")).to_contain_text(expected)
        assert facts(page, oid) == latest
    shot(page, prefix, "刷新报告", row)


def direct(page, data, prefix, case):
    oid = start(page, data)
    if case == "legacy":
        # Only reconstruct the missing basis field on this new order and its local page progress.
        page.evaluate("""id=>{
          const k='hainan_trade_desk_v16',p='hainan-trade-voyage-v20';
          const b=JSON.parse(localStorage.getItem(k)),s=JSON.parse(localStorage.getItem(p));
          if(b.orders.length!==1 || b.orders[0].id!==id || s.orderId!==id)throw Error('非当前虚构单');
          delete b.orders[0].voyage.saleBasis;delete s.saleBasis;
          localStorage.setItem(k,JSON.stringify(b));localStorage.setItem(p,JSON.stringify(s));
        }""", oid)
        page.reload(wait_until="domcontentloaded")
    with other(page, data, oid) as stale:
        field = price(page)
        basis = page.locator("[data-sale-basis]")
        label = "已成交价"
        if case == "clear":
            fill(field, "")
            expected = "待填"
        elif case == "target":
            basis.select_option("target")
            fill(price(page), "365000")
            label, expected = "客户目标价", "365,000 元"
        elif case == "legacy":
            expect(basis).to_have_value("")
            expect(basis.locator("option:checked")).to_have_text("已有售价，口径待确认")
            label, expected = "已有售价（口径待确认）", "500,000 元"
        elif case == "lines":
            ui.common["main_value"](page, 4, "sale")
            show_in_details(page.locator("[data-document-mode=total]")).click()
            row = page.locator('[data-line-key=sale][data-line-num="0"]')
            fill(show_document_field(row.and_(page.locator("[data-line-field=documentTotal]"))), "406800")
            show_document_field(row.and_(page.locator("[data-line-field=taxBasis]"))).select_option("gross")
            fill(show_document_field(row.and_(page.locator("[data-line-field=taxRate]"))), "13")
            show_in_details(page.locator("[data-action=use-lines]")).click()
            expect(price(page)).to_have_value("360000.00")
            expected = "360,000 元"
        elif case == "unknown":
            ui.common["main_value"](page, 4, "sale")
            show_in_details(page.locator("[data-document-mode=unknown]")).click()
            expect(price(page)).to_have_value("")
            expected = "待填"
        current = data["byFirst"] = facts(page, oid)
        shot(page, prefix, "甲的价格记录", page.locator("[data-sale-basis]"))
        if case == "clear":
            assert current["sale"] == current["deskSale"] == "" and current["basis"] == "agreed", current
        elif case == "target":
            assert (current["sale"],current["deskSale"],current["basis"]) == ("365000","500000","target"), current
        elif case == "legacy":
            assert current["basis"] == "" and current["sale"] == "500000" and current["deskSale"] == "500000", current
        elif case == "lines":
            assert current["mode"] == "lines" and current["rows"][0]["documentTotal"] == "406800", current
            money(current["deskSale"], "360000")
        elif case == "unknown":
            assert current["mode"] == "unknown" and current["deskSale"] == "", current
        after_cost(stale, oid, current, data, prefix, expected, label)
        if case in ("target", "legacy", "lines", "unknown"):
            ui.common["main_value"](stale, 4, "sale")
            if case == "target":
                basis = stale.locator("[data-sale-basis]")
                basis.select_option("agreed")
                expect(price(stale)).to_have_value("500000")
                fill(price(stale), "360000")
                basis.select_option("target")
                expect(price(stale)).to_have_value("365000")
                assert facts(stale, oid)["deskSale"] == "360000"
            elif case == "legacy":
                stale.locator("[data-sale-basis]").select_option("agreed")
                assert facts(stale, oid)["basis"] == "agreed"
                money(facts(stale, oid)["deskSale"], "500000")
            elif case == "lines":
                expect(stale.locator('[data-line-field=documentTotal]')).to_have_value("406800")
                show_in_details(stale.locator("[data-action=use-independent]")).click()
                assert facts(stale, oid)["mode"] == "total"
                money(facts(stale, oid)["deskSale"], "500000")
            else:
                stale.locator("[data-action=resume-quote]").click()
                money(price(stale).input_value(), "500000")
                money(facts(stale, oid)["deskSale"], "500000")
            data["afterExplicitChoice"] = facts(stale, oid)
            shot(stale, prefix, "明确选择来源", price(stale))


def desk(page, data, prefix):
    oid = start(page, data)
    with other(page, data, oid, desk=True) as pro:
        editor = pro.locator("#f-sale")
        if not editor.is_visible():
            pro.locator("[data-dview=form]:visible").click()
        fill(editor, "375000")
        assert facts(pro, oid)["deskSale"] == "375000"
        shot(pro, prefix, "专业台成交价", editor)
        fill(reveal_quote_field(page, "quoteCommonCost"), "410000")
        after = data["afterCost"] = facts(page, oid)
        assert after["deskSale"] == "375000" and after["basis"] == "agreed" and after["cost"] == "410000", after
        ui.quote["fee"]["next_step"](page, 8)
        row = page.locator("#quickConclDoc tr").filter(has_text="已成交价（整批不含税）")
        for key in ("directReport", "refreshedReport"):
            if key == "refreshedReport":
                page.reload(wait_until="domcontentloaded")
            data[key] = row.inner_text()
            expect(row.locator("td")).to_contain_text("375,000 元")
        shot(page, prefix, "报价的刷新报告", row)


def different(page, data, prefix):
    oid = start(page, data)
    with other(page, data, oid) as two:
        ui.quote["prepare_order"](two, ui.BASE, "虚构业务：从越南进口可可豆，在海南加工可可粉，成品卖到上海。")
        oid2 = data["otherOrder"] = ui.dest["order_id"](two.url)
        assert oid != oid2
        fill(price(page), "360000")
        before = facts(page, oid)
        fill(reveal_quote_field(two, "quoteCommonCost"), "419000")
        records = data["separateOrders"] = [facts(two, x) for x in (oid, oid2)]
        assert records[0] == before and (before["sale"],before["deskSale"],before["cost"]) == ("360000","360000","400000")
        assert (records[1]["sale"],records[1]["deskSale"],records[1]["cost"]) == ("500000","500000","419000")
        for target, value, key in ((page,"360000","甲"),(two,"500000","乙")):
            target.reload(wait_until="domcontentloaded")
            expect(price(target)).to_have_value(value)
            shot(target, prefix, key + "的报价", price(target))


def stale_basis(page, data, prefix):
    oid = start(page, data)
    with other(page, data, oid) as stale:
        expect(price(stale)).to_have_value("500000")
        fill(price(page), "360000")
        stale.locator("[data-sale-basis]").select_option("target")
        fill(price(stale), "365000")
        current = data["target"] = facts(stale, oid)
        assert (current["basis"],current["sale"],current["deskSale"]) == ("target","365000","360000"), current
        stale.locator("[data-sale-basis]").select_option("agreed")
        expect(price(stale)).to_have_value("360000")
        fill(price(stale), "375000")
        current = data["actual"] = facts(stale, oid)
        assert (current["basis"],current["sale"],current["deskSale"]) == ("agreed","375000","375000"), current
        shot(stale, prefix, "乙明确改回成交价", price(stale))
        stale.reload(wait_until="domcontentloaded")
        expect(price(stale)).to_have_value("375000")
        stale.locator("[data-sale-basis]").select_option("target")
        expect(price(stale)).to_have_value("365000")
        shot(stale, prefix, "客户目标价独立保留", price(stale))


def two_prices(page, data, prefix):
    oid = start(page, data)
    with other(page, data, oid) as second:
        price(second)
        expect(second.locator("[data-sale-basis]")).to_have_value("agreed")
        price(page)
        page.locator("[data-sale-basis]").select_option("target")
        fill(price(page), "365000")
        entered = data["targetFromA"] = facts(page, oid)
        assert (entered["basis"],entered["sale"],entered["deskSale"]) == ("target","365000","500000"), entered
        shot(page, prefix, "甲的客户目标价", price(page))
        # Check the displayed basis before entering a factual sale. A live UI may have already switched.
        if second.locator("[data-sale-basis]").input_value() != "agreed":
            second.locator("[data-sale-basis]").select_option("agreed")
        fill(price(second), "375000")
        entered = data["saleFromB"] = facts(second, oid)
        assert (entered["basis"],entered["sale"],entered["deskSale"]) == ("agreed","375000","375000"), entered
        shot(second, prefix, "乙的实际成交价", price(second))
        second.reload(wait_until="domcontentloaded")
        expect(price(second)).to_have_value("375000")
        second.locator("[data-sale-basis]").select_option("target")
        restored = data["restoreTarget"] = facts(second, oid)
        shot(second, prefix, "刷新后重看甲的目标价", price(second))
        assert (restored["basis"],restored["sale"],restored["deskSale"]) == ("target","365000","375000"), restored


def reverse_prices(page, data, prefix):
    oid = start(page, data)
    price(page)
    page.locator("[data-sale-basis]").select_option("target")
    fill(price(page), "365000")
    with other(page, data, oid) as second:
        price(second)
        expect(second.locator("[data-sale-basis]")).to_have_value("target")
        ui.common["main_value"](page, 4, "sale")
        page.locator("[data-sale-basis]").select_option("agreed")
        show_in_details(page.locator("[data-document-mode=total]")).click()
        fields = page.locator('[data-line-key=sale][data-line-num="0"]')
        fill(show_document_field(fields.and_(page.locator("[data-line-field=documentTotal]"))), "423750")
        show_document_field(fields.and_(page.locator("[data-line-field=taxBasis]"))).select_option("gross")
        fill(show_document_field(fields.and_(page.locator("[data-line-field=taxRate]"))), "13")
        show_in_details(page.locator("[data-action=use-lines]")).click()
        a = data["saleFromA"] = facts(page, oid)
        money(a["deskSale"], "375000")
        assert a["mode"] == "lines" and a["rows"][0]["documentTotal"] == "423750", a
        shot(page, prefix, "甲采用已成交的销售明细", price(page))
        if second.locator("[data-sale-basis]").input_value() != "target":
            show_in_details(second.locator("[data-sale-basis]")).select_option("target")
        fill(price(second), "368000")
        b = data["targetFromB"] = facts(second, oid)
        assert b["basis"] == "target" and b["sale"] == "368000", b
        money(b["deskSale"], "375000")
        shot(second, prefix, "乙修改客户目标价", price(second))
        second.reload(wait_until="domcontentloaded")
        ui.common["main_value"](second, 4, "sale")
        show_in_details(second.locator("[data-sale-basis]")).select_option("agreed")
        saved = data["restoredAgreed"] = facts(second, oid)
        money(saved["sale"], "375000")
        money(saved["deskSale"], "375000")
        assert (saved["basis"],saved["mode"],saved["rows"]) == ("agreed","lines",a["rows"]), saved
        expect(second.locator("[data-line-field=documentTotal]")).to_have_value("423750")
        show_document_field(second.locator("[data-line-field=documentTotal]"))
        shot(second, prefix, "重看已成交的销售明细", second.locator("[data-line-field=documentTotal]"))
        show_in_details(second.locator("[data-sale-basis]")).select_option("target")
        assert facts(second, oid)["sale"] == "368000"


def sample(page, data, prefix):
    role = next(c for c in json.loads((ui.ROOT / "industry-cases.json").read_text("utf-8"))["cases"] if c["id"] == "chocolate")
    page.goto(ui.BASE + "?journey=new", wait_until="domcontentloaded")
    skip_opening(page)
    choose_case(page, role)
    page.locator("#story").press("Enter")
    for step in range(1,7):
        expect(page.locator("body")).to_have_attribute("data-page", str(step))
        ui.quote["fee"]["next_step"](page, step + 1)
    oid = data["order"] = ui.dest["order_id"](page.url)
    initial = data["example"] = facts(page, oid)
    assert initial["sample"] and initial["deskSale"] == "" and initial["sale"] == str(role["quotes"]["sale"]["value"]), initial
    with other(page, data, oid) as stale:
        fill(reveal_quote_field(stale, "quoteCommonCost"), "143000")
        assert facts(stale, oid) == {**initial,"cost":"143000"}
        ui.quote["fee"]["next_step"](stale,8)
        row = stale.locator("#quickConclDoc tr").filter(has_text="（整批不含税）").first
        expect(row).to_contain_text("（模拟）")
        data["report"] = row.inner_text()
        shot(stale, prefix, "示例报告", row)
        stale.reload(wait_until="domcontentloaded")
        assert facts(stale, oid) == {**initial, "cost":"143000"}
        ui.common["main_value"](stale, 7, "quoteCommonCost")
        fill(price(page), "170000")
        typed = data["typedPrice"] = facts(page, oid)
        assert not typed["sample"] and typed["sale"] == typed["deskSale"] == "170000", typed
        after_cost(stale, oid, typed, data, prefix, "170,000 元", "已成交价")
        assert "模拟" not in data["refreshReport"]


if __name__ == "__main__":
    all_cases = {**{k: partial(direct, case=k) for k in ("clear","target","legacy","lines","unknown")},
                 "professional":desk,"different":different,"sample":sample,"stale-basis":stale_basis,
                 "two-prices":two_prices,"reverse-prices":reverse_prices}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths",type=int,choices=(390,1440),nargs="+",default=[1440,390])
    parser.add_argument("--cases",choices=all_cases,nargs="+",default=list(all_cases))
    parser.add_argument("--proof-dir",type=Path,required=True)
    opts = parser.parse_args()
    ui.CASES.update(all_cases)
    if opts.proof_dir.exists():
        parser.error("证据目录须全新")
    try:
        ui.run_suite(ui.quote["isolated_page"], opts.widths, opts.cases, opts.proof_dir, ui.BASE)
    finally:
        summary = opts.proof_dir / "源码和结果.json"
        if summary.is_file():
            src = json.loads(summary.read_text("utf-8"))
            results = []
            for width in opts.widths:
                for case in opts.cases:
                    stem = f"{width}-{case}"
                    case_file = opts.proof_dir / (stem + ".json")
                    d = json.loads(case_file.read_text("utf-8"))
                    results.append({"宽度":width,"场景":case,"编号":d.get("order"),"对照编号":d.get("otherOrder"),
                        "结果":d.get("result","未通过"),"读数":case_file.name,
                        "截图":sorted(p.name for p in opts.proof_dir.glob(stem + "-*.png"))})
            index = {"静态文件数":len(src["before"]),"源码指纹稳定":src["before"]==src["after"],
                     "逐单结果":results,"错误":src["errors"]}
            with (opts.proof_dir / "逐单索引.json").open("x",encoding="utf-8") as out:
                json.dump(index,out,ensure_ascii=False,indent=2)
