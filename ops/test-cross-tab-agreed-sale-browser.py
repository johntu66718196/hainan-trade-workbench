"""在两种屏宽核对同一虚构单的实际成交价、共同成本和按同一售价给出的结论。"""
import argparse
from contextlib import nullcontext
from functools import partial
import json
from pathlib import Path
import re

from playwright.sync_api import expect

from quote_step_ui import reveal_quote_field
from route_step_ui import reveal_route_field
import intake_browser as intake


def snapshot(page, oid):
    return page.evaluate("""id=>{
      const b=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book;
      if(b.orders.length!==1 || b.orders[0].id!==id)throw Error('只能读取本场景刚新建的虚构单');
      const o=b.orders[0],v=o.voyage;
      return {sale:v.sale,deskSale:o.sale,saleBasis:v.saleBasis,commonCost:v.quoteCommonCost,
        imported:v.imported,domestic:v.domestic,regime:v.regime,extra:v.extra,
        saleMode:JSON.parse(v.quoteModes||'{}').sale,flow:v.flow};
    }""", oid)


def capture(page, prefix, label, selector):
    target = page.locator(selector)
    expect(target).to_be_visible()
    target.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    intake.shot(page, prefix, label)
    return target.inner_text()


def show_sale(page):
    price = reveal_quote_field(page, "sale")
    expect(price).to_be_editable()
    return price


def exercise(page, data, prefix, *, parallel):
    q, common, dest = intake.quote, intake.common, intake.dest
    q["prepare_order"](page, intake.BASE)
    q["fee"]["cost_on_main"](page)
    baseline = q["field"](page, "baseline")
    baseline.fill("400000")
    baseline.press("Tab")
    oid = data["order"] = dest["order_id"](page.url)
    initial = data["initial"] = snapshot(page, oid)
    assert initial["sale"] == str(initial["deskSale"]) == "500000", initial
    assert [initial[k] for k in ("saleBasis","commonCost","imported","domestic","regime","extra","flow")] == [
        "agreed","400000","300000","0","bonded","1000","mainland"], initial
    with (page.context.new_page() if parallel else nullcontext(page)) as editor:
        if parallel:
            editor.on("pageerror", lambda e: data["errors"].append(str(e)))
            editor.goto(intake.BASE + "?order=" + oid, wait_until="domcontentloaded")
            expect(q["field"](editor,"quoteCommonCost")).to_have_value("400000")
        updated = show_sale(page)
        expect(page.locator("[data-sale-basis]")).to_have_value("agreed")
        updated.fill("360000")
        updated.press("Tab")
        a = data["afterSaleEdit"] = snapshot(page, oid)
        assert a["sale"] == str(a["deskSale"]) == "360000" and a["commonCost"] == "400000", a
        capture(page, prefix, "甲修改实际成交价", "[data-sale-basis]")
        # 乙始终只改共同成本。保留页面编辑和数据读回，不能靠补抄最新售价修正结果。
        cost = reveal_quote_field(editor, "quoteCommonCost")
        cost.fill("410000")
        cost.press("Tab")
        b = data["afterCostEdit"] = snapshot(editor, oid)
        data["quote"] = capture(editor, prefix, "只改共同成本", "[data-quote-summary]")
        data["priceInputAfterCost"] = q["field"](editor, "sale").input_value()
        data["priceBasisAfterCost"] = editor.locator("[data-sale-basis]").input_value()
        data["priceSummaryAfterCost"] = editor.locator("details.quote-sale > summary").inner_text()
        q["fee"]["next_step"](editor, 8)
        verdict = "#quickConclDoc .concl-verdict"
        data["report"] = capture(editor, prefix, "同号直接报告", verdict)
        data["batchAnswer"] = editor.locator("[data-routes-answer]").inner_text()
        data["reportQuote"] = editor.locator("#quickConclDoc [data-quote-outcome]").last.inner_text()
        editor.reload(wait_until="domcontentloaded")
        data["refreshReport"] = capture(editor, prefix, "刷新报告", verdict)
        data["refreshFacts"] = snapshot(editor, oid)
        common["routes"](editor)
        assert dest["order_id"](editor.url) == oid
        expect(common["cost_field"](editor)).to_have_value("1000")
        for key, val in (("fundRate","0"),("batches","24"),("oneOff","0")):
            reveal_route_field(editor, key).fill(val)
        data["route"] = {"sale":editor.locator("#sale").input_value(),
            "headline":capture(editor, prefix, "同单路线", "#headline"),
            "follow":editor.locator("#follow").inner_text(),
            "ledger":editor.locator("#ledger").inner_text(),
            "fallback":editor.locator("#ledger tr.total td").last.inner_text()}
        capture(editor, prefix, "同单路线未享惠金额", "#ledger tr.total")
        link = editor.locator("#resume-journey")
        data["beforeReturn"] = {"url": editor.url, "target": link.get_attribute("href")}
        try:
            editor.locator("#resume-journey").click()
            assert dest["order_id"](editor.url) == oid
            data["returnedReport"] = capture(editor, prefix, "从路线返回报告", verdict)
        except Exception:
            data["returnFailure"] = editor.evaluate("""()=>({
                url:location.href, state:document.readyState, page:document.body?.dataset.page,
                title:document.querySelector('#title')?.innerText, notice:document.querySelector('#notice')?.innerText,
                report:!!document.querySelector('#quickConclDoc'), top:document.body?.innerText.slice(0,280)
            })""")
            intake.shot(editor, prefix, "返回报告未到达")
            raise
        data["returnURL"] = editor.url
        data["returnedFacts"] = snapshot(editor, oid)
        expected = {**a, "commonCost":"410000"}
        assert b == data["refreshFacts"] == data["returnedFacts"] == expected, (
            f"甲保存实际成交价 {a['sale']}，只改共同成本后问卷/专业台为 {b['sale']}/{b['deskSale']}；"
            f"同号主报告 {data['report']}，同号路线 {data['route']['headline']}。")
        assert data["report"] == data["refreshReport"] == data["returnedReport"]
        assert (data["priceInputAfterCost"], data["priceBasisAfterCost"]) == ("360000", "agreed"), (
            "报价页保存后显示的售价或口径与同号记录不符", data["priceInputAfterCost"], data["priceBasisAfterCost"])
        assert "360,000 元" in data["priceSummaryAfterCost"], data["priceSummaryAfterCost"]
        for place in ("quote", "reportQuote"):
            assert re.search(r"正常纳税后可留\s*[-−]86,000\s*元", data[place]), (place, data[place])
        assert re.search(r'少赚\s*1,000\s*元', data["batchAnswer"]), data["batchAnswer"]
        assert data["route"]["sale"] == "360000", data["route"]
        assert re.search(r"20(?:\.0+)?\s*%", data["route"]["follow"]), data["route"]
        assert data["route"]["fallback"] in ("-1,000","−1,000"), data["route"]


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--widths", nargs="+", type=int, choices=(1440,390), default=[1440,390])
    p.add_argument("--proof-dir", type=Path, required=True)
    args = p.parse_args()
    cases = {"同号双标签更改成交价和成本":True, "单标签先改价再改成本":False}
    for label, parallel in cases.items():
        intake.CASES[label] = partial(exercise, parallel=parallel)
    proof = args.proof_dir
    if proof.exists():
        p.error("证据目录须全新")
    try:
        intake.run_suite(intake.quote["isolated_page"], args.widths, list(cases), proof, intake.BASE)
    finally:
        if (proof / "源码和结果.json").is_file():
            source = json.loads((proof / "源码和结果.json").read_text("utf-8"))
            results = []
            for width in args.widths:
                for label in cases:
                    name = f"{width}-{label}"
                    d = json.loads((proof / (name + ".json")).read_text("utf-8"))
                    results.append({"场景":label, "宽度":width, "编号":d.get("order"),
                        "修改售价后":d.get("afterSaleEdit"), "只改成本后":d.get("afterCostEdit"),
                        "报价页售价":d.get("priceInputAfterCost"), "报价页口径":d.get("priceBasisAfterCost"),
                        "报价":d.get("quote"), "报告报价":d.get("reportQuote"),
                        "报告":d.get("report"),"同号路线":d.get("route"),"读数文件":name + ".json",
                        "截图":sorted(f.name for f in proof.glob(name + "-*.png")),
                        "结果":d.get("result","未通过"),"脚本错误":d["errors"]})
            index = {"静态文件数":len(source["before"]),"源码指纹稳定":source["before"]==source["after"],
                     "逐单结果":results,"断言错误":source["errors"]}
            with (proof / "逐单索引.json").open("x", encoding="utf-8") as f:
                json.dump(index, f, ensure_ascii=False, indent=2)
