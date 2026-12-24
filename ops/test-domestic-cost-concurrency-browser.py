"""用虚构内销单核对境内采购金额、增值率和整批成本结论，另设单标签对照。"""
import argparse
from contextlib import nullcontext
from functools import partial
import json
from pathlib import Path

from playwright.sync_api import expect

from route_step_ui import reveal_route_field
import intake_browser as intake


def facts(page, oid):
    return page.evaluate("""id => {
      const rows=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders;
      if(rows.length!==1 || rows[0].id!==id) throw Error('只读本场景刚建的虚构单');
      const o=rows[0], s=o.voyage;
      return {domestic:s.domestic, materials:o.materials.filter(m=>m.kind==='domestic').map(m=>m.amount),
        imported:s.imported, sale:s.sale, rate:s.rate, common:s.quoteCommonCost, extra:s.extra,
        quoteDuty:s.quoteOrdinaryDuty, basis:s.saleBasis, mode:s.compareMode, regime:s.regime,
        filing:s.filingStatus, domesticMode:JSON.parse(s.quoteModes||'{}').domestic||null};
    }""",oid)


def shot(page, prefix, title, selector):
    el=page.locator(selector)
    expect(el).to_be_visible()
    el.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
    intake.shot(page,prefix,title)
    return el.inner_text()


def report(page, prefix, label):
    return {"结论":shot(page,prefix,label,"#quickConclDoc .concl-verdict"),
            "整批":page.locator("[data-routes-answer]").inner_text(),
            "账表":page.locator(".concl-routes table").inner_text()}


def exercise(page, data, prefix, *, parallel):
    q, common, dest = intake.quote, intake.common, intake.dest
    q["prepare_order"](page,intake.BASE)
    q["fee"]["cost_on_main"](page)
    baseline=q["field"](page,"baseline")
    baseline.fill("450000")
    baseline.press("Tab")
    oid=data["订单"]=dest["order_id"](page.url)
    initial=data["初始"]=facts(page,oid)
    assert [initial[k] for k in ("domestic","materials","imported","sale","rate","common","extra","regime")] == [
        "0",["0"],"300000","500000","12","400000","1000","bonded"],initial
    with (page.context.new_page() if parallel else nullcontext(page)) as quote:
        if parallel:
            quote.on("pageerror",lambda e:data["errors"].append(str(e)))
            quote.goto(intake.BASE+"?order="+oid,wait_until="domcontentloaded")
            expect(q["field"](quote,"quoteCommonCost")).to_have_value("400000")
        domestic=common["main_value"](page,3,"domestic")
        expect(domestic).to_have_value("0")
        domestic.fill("100000")
        domestic.press("Tab")
        shot(page,prefix,"填入境内采购","[data-value=domestic]")
        changed=data["采购已保存"]=facts(page,oid)
        assert changed["domestic"]=="100000" and changed["materials"]==["100000"],changed
        if not parallel:
            for step in (4,5,6,7):
                q["fee"]["next_step"](quote,step)
        cost=q["field"](quote,"quoteCommonCost")
        cost.fill("410000")
        cost.press("Tab")
        after=data["只动共同成本后"]=facts(quote,oid)
        shot(quote,prefix,"只改成本","[data-quote-summary]")
        q["fee"]["next_step"](quote,8)
        data["直接报告"]=report(quote,prefix,"直接报告")
        quote.reload(wait_until="domcontentloaded")
        data["刷新报告"]=report(quote,prefix,"刷新报告")
        common["routes"](quote)
        assert dest["order_id"](quote.url)==oid
        expect(common["cost_field"](quote)).to_have_value("1000")
        for k,v in (("fundRate","0"),("batches","24"),("oneOff","0")):
            reveal_route_field(quote, k).fill(v)
        data["同号路线"]={"境内采购":quote.locator("#domestic").input_value(),
            "结论":shot(quote,prefix,"同号路线","#headline"),"说明":quote.locator("#follow").inner_text(),
            "未享惠每批差额":quote.locator("#ledger tr.total td").last.inner_text()}
        quote.locator("#resume-journey").click()
        assert dest["order_id"](quote.url)==oid
        data["返回报告"]=report(quote,prefix,"路线返回报告")
        data["返回原始资料"]=facts(quote,oid)
        expected={**changed,"common":"410000"}
        assert after==data["返回原始资料"]==expected,(
            f"甲保存境内采购 {changed['domestic']}，乙只改共同成本后问卷为 {after['domestic']}，"
            f"专业台境内采购合计行 {after['materials']}，报告 {data['直接报告']['整批']}")
        for label in ("直接报告","刷新报告","返回报告"):
            assert "少赚 1,000 元" in data[label]["整批"],data[label]
        r=data["同号路线"]
        assert r["境内采购"]=="100000" and "25%" in r["说明"] and r["未享惠每批差额"] in ("-1,000","−1,000"),r


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths",nargs="+",type=int,choices=(1440,390),default=[1440,390])
    parser.add_argument("--proof-dir",type=Path,required=True)
    args=parser.parse_args()
    cases={"同号旧报价只改成本":True,"单标签改采购和成本":False}
    for case,parallel in cases.items():
        intake.CASES[case]=partial(exercise,parallel=parallel)
    proof=args.proof_dir
    if proof.exists():
        parser.error("证据须使用全新目录")
    try:
        intake.run_suite(intake.quote["isolated_page"],args.widths,list(cases),proof,intake.BASE)
    finally:
        summary=proof/"源码和结果.json"
        if summary.is_file():
            source=json.loads(summary.read_text("utf-8"))
            rows=[]
            for width in args.widths:
                for case in cases:
                    name=f"{width}-{case}"
                    data=json.loads((proof/(name+".json")).read_text("utf-8"))
                    rows.append({"场景":case,"宽度":width,"读数文件":name+".json","订单":data.get("订单"),
                        **{k:data.get(k) for k in ("采购已保存","只动共同成本后","直接报告","同号路线","返回原始资料")},
                        "截图":sorted(f.name for f in proof.glob(name+"-*.png")),
                        "结果":data.get("result","未通过"),"脚本错误":data["errors"]})
            with (proof/"逐单索引.json").open("x",encoding="utf-8") as out:
                json.dump({"静态文件数":len(source["before"]),"源码指纹稳定":source["before"]==source["after"],
                    "逐单结果":rows,"断言错误":source["errors"]},out,ensure_ascii=False,indent=2)
