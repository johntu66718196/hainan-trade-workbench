"""在隔离虚构订单中验证境内采购来源、明确更正和专业台料件。"""
import argparse
from decimal import Decimal
from functools import partial
import json
from pathlib import Path
import runpy

from playwright.sync_api import expect

from document_step_ui import show_document_field, show_in_details

import intake_browser as ui

edge = runpy.run_path(str(Path(__file__).with_name("test-sale-source-boundaries-browser.py")))
fill, other, shot = edge["fill"], edge["other"], edge["shot"]
amount = lambda p: ui.quote["field"](p, "domestic")


def facts(page, oid):
    return page.evaluate("""id => {
        const o=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders.find(x=>x.id===id);
        if(!o?.voyage)throw Error('虚构编号无对应记录');
        const v=o.voyage,m=JSON.parse(v.quoteModes||'{}'),d=JSON.parse(v.lineDrafts||'{}');
        return {id,domestic:v.domestic,mode:m.domestic??'',before:m.domesticBeforeUnknown??'',
          docs:d.domestic??[],sample:(v.exampleKeys||'').split(',').includes('domestic'),
          rows:o.materials.filter(x=>x.kind==='domestic'),common:v.quoteCommonCost,
          imported:v.imported,sale:v.sale,rate:v.rate};
    }""", oid)


def start(page, data):
    ui.quote["prepare_order"](page, ui.BASE)
    oid = data["order"] = ui.dest["order_id"](page.url)
    before = data["原报价"] = facts(page, oid)
    assert before["domestic"] == "0" and before["common"] == "400000"
    assert [row["amount"] for row in before["rows"]] == ["0"]
    return oid


def domestic_page(page):
    ui.common["main_value"](page, 3, "domestic")
    expect(page.locator("body")).to_have_attribute("data-page", "3")


def cost_then_report(page, oid, old, data, prefix):
    fill(ui.quote["field"](page, "quoteCommonCost"), "410000")
    after = data["乙改成本后"] = facts(page, oid)
    shot(page, prefix, "旧报价改成本", page.locator("[data-quote-summary]"))
    assert after == {**old, "common":"410000"}, (old, after)
    ui.quote["fee"]["next_step"](page, 8)
    expect(page.locator("#quickConclDoc")).to_be_visible()
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#quickConclDoc")).to_be_visible()
    assert facts(page, oid) == after


def document(page):
    show_in_details(page.locator("[data-document-mode=total]")).click()
    row = page.locator('[data-line-key=domestic][data-line-num="0"]')
    field = lambda k: show_document_field(row.and_(page.locator('[data-line-field="'+k+'"]')))
    fill(field("documentTotal"), "113000")
    field("taxBasis").select_option("gross")
    fill(field("taxRate"), "13")
    field("freightStatus").select_option("included")
    field("insuranceStatus").select_option("included")
    show_in_details(page.locator("[data-action=use-lines]")).click()
    expect(amount(page)).to_have_value("100000.00")


def sources(page, data, prefix, *, mode):
    oid = start(page, data)
    with other(page, data, oid) as stale:
        domestic_page(page)
        fill(amount(page), "80000")
        if mode == "clear":
            fill(amount(page), "")
        else:
            document(page)
            if mode == "unknown":
                show_in_details(page.locator("[data-document-mode=unknown]")).click()
                expect(amount(page)).to_have_value("")
            elif mode == "total":
                show_in_details(page.locator("[data-action=use-independent]")).click()
                expect(amount(page)).to_have_value("80000")
        current = data["甲的采购依据"] = facts(page, oid)
        if mode == "clear":
            assert current["domestic"] == "" and not current["rows"] and not current["sample"], current
        else:
            assert current["docs"][0]["documentTotal"] == "113000" and current["docs"][0]["taxRate"] == "13"
            assert current["docs"][0]["independentTotal"] == "80000"
            assert current["mode"] == mode, current
            if mode == "unknown":
                assert current["before"] == "lines" and [r["amount"] for r in current["rows"]] == [""]
            else:
                target = "80000" if mode == "total" else "100000"
                assert Decimal(current["domestic"]) == Decimal(current["rows"][0]["amount"]) == Decimal(target)
        shot(page, prefix, "采购来源", amount(page))
        cost_then_report(stale, oid, current, data, prefix)
        domestic_page(stale)
        if mode == "unknown":
            expect(stale.locator("[data-document-mode=unknown]")).to_have_attribute("aria-pressed","true")
            stale.locator("[data-action=resume-quote]").click()
        if mode in ("unknown", "lines"):
            expect(amount(stale)).to_have_value("100000.00")
            expect(stale.locator("[data-line-field=documentTotal]")).to_have_value("113000")
            expect(stale.locator("[data-line-field=taxRate]")).to_have_value("13")
            show_in_details(stale.locator("[data-action=use-independent]")).click()
            expect(amount(stale)).to_have_value("80000")
            assert facts(stale, oid)["rows"][0]["amount"] == "80000"
        else:
            expect(amount(stale)).to_have_value("80000" if mode == "total" else "")
        data["返看原单"] = facts(stale, oid)
        shot(stale, prefix, "返回采购依据", amount(stale))


def explicit(page, data, prefix):
    oid = start(page, data)
    with other(page, data, oid) as second:
        domestic_page(second)
        domestic_page(page)
        fill(amount(page), "100000")
        data["甲已填"] = facts(page, oid)
        # Explicitly re-enter zero on the old view, even if zero was already on screen.
        amount(second).fill("")
        fill(amount(second), "0")
        expect(amount(second)).to_have_value("0")
        current = data["乙明确改零"] = facts(second, oid)
        assert current["mode"] == "total" and current["domestic"] == current["rows"][0]["amount"] == "0", current
        fill(amount(second), "91000")
        second.reload(wait_until="domcontentloaded")
        expect(amount(second)).to_have_value("91000")
        current = data["乙明确重填"] = facts(second, oid)
        assert current["domestic"] == current["rows"][0]["amount"] == "91000" and current["common"] == "400000"
        shot(second, prefix, "明确重填采购额", amount(second))


def separate(page, data, prefix):
    oid = start(page, data)
    with other(page, data, oid) as second:
        ui.quote["prepare_order"](second, ui.BASE, "虚构业务：从越南进口可可豆，在海南加工可可粉，成品卖到上海。")
        oid2 = data["otherOrder"] = ui.dest["order_id"](second.url)
        assert oid != oid2
        domestic_page(page)
        fill(amount(page), "100000")
        a = facts(page, oid)
        fill(ui.quote["field"](second, "quoteCommonCost"), "419000")
        b = facts(second, oid2)
        assert a == facts(second, oid) and a["domestic"] == a["rows"][0]["amount"] == "100000"
        assert a["common"] == "400000" and b["common"] == "419000" and b["domestic"] == b["rows"][0]["amount"] == "0"
        data["两个编号"] = [a, b]
        shot(page, prefix, "甲采购", amount(page))
        shot(second, prefix, "乙报价", second.locator("[data-quote-summary]"))


def desk(page, data, prefix, *, aggregate):
    oid = start(page, data)
    if not aggregate:
        domestic_page(page)
        fill(amount(page), "")
        assert not facts(page, oid)["rows"]
        for step in (4,5,6,7):
            ui.quote["fee"]["next_step"](page, step)
    with other(page, data, oid, desk=True) as pro:
        if not pro.locator("#f-sale").is_visible():
            pro.locator("[data-dview=form]:visible").click()
        if aggregate:
            row = pro.locator(".matrow").filter(has=pro.locator('option[value=domestic]:checked'))
            fill(row.locator('[data-bind$=".amount"]'), "98000")
            fill(row.locator('[data-bind$=".batch"]'), "LOCAL-025-A")
        else:
            for name, batch, price in (("虚构筒体", "LOCAL-025-B", "65000"), ("虚构托架", "LOCAL-025-C", "35000")):
                pro.locator('[data-act=addMat]').click()
                row = pro.locator(".matrow").last
                row.locator('[data-bind$=".kind"]').select_option("domestic")
                basis = row.locator('[data-bind$=".taxBasis"]')
                expect(basis).to_have_value("unknown")
                basis.select_option("net")
                expect(basis).to_have_value("net")
                fill(row.locator('[data-bind$=".name"]'), name)
                fill(row.locator('[data-bind$=".amount"]'), price)
                fill(row.locator('[data-bind$=".batch"]'), batch)
                fill(row.locator('[data-bind$=".proof"]'), "本机虚构登记-"+batch)
        prior = data["专业台原始料件"] = facts(pro, oid)
        rows = prior["rows"]
        if aggregate:
            assert len(rows)==1 and rows[0]["amount"]=="98000" and rows[0]["batch"]=="LOCAL-025-A"
        else:
            assert [r["amount"] for r in rows]==["65000","35000"] and all(not r.get("voyageAggregate") for r in rows)
        shot(pro, prefix, "专业台的境内料件", row.locator('[data-bind$=".batch"]'))
        fill(ui.quote["field"](page, "quoteCommonCost"), "410000")
        after = data["乙报价保存后"] = facts(page, oid)
        assert after["rows"] == rows and after["common"] == "410000", (prior,after)
        ui.quote["fee"]["next_step"](page,8)
        expect(page.locator("#quickConclDoc")).to_be_visible()
        page.reload(wait_until="domcontentloaded")
        domestic_page(page)
        if aggregate:
            expect(amount(page)).to_have_value("98000")
            target = amount(page)
        else:
            target = page.locator("#work")
            expect(target).to_contain_text("已有 2 行料件明细")
            expect(target).to_contain_text("100,000 元")
            expect(amount(page)).to_have_count(0)
        assert facts(page, oid)["rows"] == rows
        shot(page, prefix, "问卷核对专业台料件", target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    cases = {"采购主动清空":partial(sources, mode="clear"), "采用采购单据":partial(sources, mode="lines"),
             "采购原填合计":partial(sources, mode="total"), "采购未定再恢复明细":partial(sources, mode="unknown"),
             "明确改零与重填":explicit, "采购不同编号":separate, "专业台改采购合计":partial(desk, aggregate=True),
             "专业台两行采购明细":partial(desk, aggregate=False)}
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440,390), default=[1440,390])
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    if args.proof_dir.exists():
        parser.error("须使用新证据目录")
    ui.CASES.update(cases)
    try:
        ui.run_suite(ui.quote["isolated_page"], args.widths, args.cases, args.proof_dir, ui.BASE)
    finally:
        src = args.proof_dir / "源码和结果.json"
        if src.is_file():
            source = json.loads(src.read_text("utf-8"))
            rows = []
            for width in args.widths:
                for case in args.cases:
                    name = f"{width}-{case}"
                    result = json.loads((args.proof_dir/(name+".json")).read_text("utf-8"))
                    rows.append({"宽度":width, "场景":case, "编号":result.get("order"), "其他编号":result.get("otherOrder"),
                                 "结果":result.get("result","未通过"), "明细":name+".json",
                                 "截图":sorted(f.name for f in args.proof_dir.glob(name+"-*.png"))})
            with (args.proof_dir/"逐单索引.json").open("x", encoding="utf-8") as out:
                json.dump({"源码指纹一致":source["before"]==source["after"], "逐单结果":rows,
                           "错误":source["errors"]},out,ensure_ascii=False,indent=2)
