"""只读本机虚构单，核对整批税率更新与已手填报价、已完税监管方式的组合。"""
import argparse
from functools import partial
import json
from pathlib import Path
import re
import runpy

from playwright.sync_api import expect

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field
from route_step_ui import reveal_route_field

import intake_browser as intake

OPS = Path(__file__).resolve().parent
edges = runpy.run_path(str(OPS / "test-open-route-rate-boundaries-browser.py"))
base = runpy.run_path(str(OPS / "test-open-route-rate-browser.py"))
regime = runpy.run_path(str(OPS / "test-route-regime-browser.py"))
DUTY, FEE, COST = "quoteOrdinaryDuty", "quoteReliefCost", "quoteCommonCost"


def facts(page, oid):
    return page.evaluate("""id=>{
      const rows=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders;
      if(rows.length!==1||rows[0].id!==id) throw Error('仅核对此场景新建的虚构单');
      const o=rows[0],s=o.voyage, fields=['regime','rate','extra','baseline','sale','imported','dutyMode',
        'quoteOrdinaryDuty','quoteReliefCost','quoteCommonCost','quotePrefilled','quoteAutoDone'];
      return {...Object.fromEntries(fields.map(k=>[k,s[k]])),id,deskRegime:o.checks.importRegime};
    }""", oid)


def set_value(page, key, value):
    node = reveal_quote_field(page, key)
    node.fill(value)
    node.press("Tab")


def paid_route(route, data, prefix, label, rate):
    expect(route.locator("#tariffRate")).to_have_value(rate)
    r = data[label] = base["reading"](route, prefix, label)
    assert r["资金年利率"] == "10" and r["批数"] == "24" and route.locator("#days").input_value() == "90", r
    assert re.search(r"每批(?:预计)?多花\s*1,000 元",r["标题"]) and re.search(r"24 批，合计(?:预计)?多花 24,000 元",r["说明"]), r
    assert "进口税款已全部缴清" in r["说明"] and "不计晚缴节息" in r["说明"], r
    r["关税列表"] = regime["row"](route,"进口关税").all_inner_texts()
    r["节息列表"] = regime["row"](route,"晚缴税少占用的资金").all_inner_texts()
    assert r["关税列表"][0] == ("36,000" if rate=="12" else "0"), r
    assert r["关税列表"][-1].startswith(r["关税列表"][0]) and "已缴清" in r["关税列表"][-1], r
    assert r["节息列表"][-1] == "0" and r["节息列表"][0] == "0", r
    reveal_route_field(route, "regime-note")
    expect(route.locator("#regime-note")).to_contain_text("已全部缴清")


def report(page, data, prefix, label, paid):
    doc = page.locator("#quickConclDoc")
    verdict = data[label] = base["shot"](page, prefix, label, "#quickConclDoc .concl-verdict")
    assert "少赚 1,000 元" in verdict, verdict
    if not paid:
        rows = doc.locator("tr")
        for tag, text in (("这批货的共同直接成本","410,000 元"),("普通纳税的基础进口关税","27,000 元"),("申请本项优惠另需的费用","1,000 元")):
            expect(rows.filter(has_text=tag).locator("td")).to_have_text(text)
        outcome = doc.locator("[data-quote-outcome]").last
        expect(outcome.locator("dd")).to_have_text(["63,000 元","89,000 元"])
        data[label+"报价"] = outcome.inner_text()


def exercise(main, data, prefix, *, paid):
    q = intake.quote
    oid, url = edges["start"](main)
    data["订单"] = oid
    if paid:
        main.locator("#progress button").nth(6).click()
        choice = main.locator('[data-condition="regime"][data-answer="paid"]')
        if not choice.is_visible():
            reveal_condition(main, "regime")
        choice.click()
        expect(choice).to_have_attribute("aria-pressed","true")
        q["fee"]["next_step"](main,7)
        q["fee"]["cost_on_main"](main)
    else:
        set_value(main,COST,"410000")
        set_value(main,DUTY,"27000")
        intake.check_quote_screen(main,data,"手填后报价","27000","1000","410000",{FEE})
    initial = data["改税率前原单"] = facts(main,oid)
    assert initial["rate"]=="12" and initial["regime"]==initial["deskRegime"]==("paid" if paid else "bonded"), initial
    assert initial[DUTY] == ("36000" if paid else "27000") and initial["dutyMode"]=="single", initial
    assert (DUTY in initial["quotePrefilled"].split(","))==paid and DUTY in initial["quoteAutoDone"].split(","), initial
    with main.context.new_page() as route:
        route.on("pageerror",lambda e:data["errors"].append(str(e)))
        route.goto(url,wait_until="domcontentloaded")
        base["trial"](route)
        expect(route.locator("#tariffRate")).to_have_value("12")
        if paid:
            reveal_route_field(route, "fundRate").fill("10")
            reveal_route_field(route, "days").fill("90")
            paid_route(route,data,prefix,"已完税改前","12")
        else:
            old = data["路线改前"] = base["reading"](route,prefix,"路线改前")
            assert "少花 35,000 元" in old["标题"], old
        reveal_quote_field(main, "rate")
        edges["changed"](main,route,"0")
        expect(route.locator("#tariffRate")).to_have_value("0")
        after = data["改税率后原单"] = facts(main,oid)
        assert after=={**initial,"rate":"0",DUTY:"0" if paid else "27000"}, after
        if not paid:
            intake.check_quote_screen(main,data,"改税率后报价","27000","1000","410000",{FEE})
            base["shot"](main,prefix,"改税率后报价","[data-quote-summary]")
        q["fee"]["next_step"](main,8)
        report(main,data,prefix,"原单报告",paid)
        for label in ("更新后路线","刷新路线"):
            if label=="刷新路线":
                route.reload(wait_until="domcontentloaded")
            if paid:
                paid_route(route,data,prefix,label,"0")
            else:
                view = data[label] = base["reading"](route,prefix,label)
                assert view["税率"]=="0" and "多花 1,000 元" in view["说明"], view
            assert facts(route,oid)==after
            edges["ask"](route,data,prefix,label+"助手","多花 1,000 元")
            reply = data[label+"助手"]["text"]
            if paid:
                assert "已全部缴清" in reply and "24,000 元" in reply and "不计晚缴节息" in reply, reply
        route.locator("#resume-journey").click()
        for label in ("返回报告","刷新返回报告"):
            if label=="刷新返回报告":
                route.reload(wait_until="domcontentloaded")
            assert intake.dest["order_id"](route.url)==oid
            report(route,data,prefix,label,paid)
            check = data[label+"原单"] = facts(route,oid)
            assert check==after, check
        q["common"]["main_value"](route,7,DUTY)
        route.reload(wait_until="domcontentloaded")
        last = data["返回报价再刷新原单"] = facts(route,oid)
        assert last==after, last
        if not paid:
            intake.check_quote_screen(route,data,"最终报价","27000","1000","410000",{FEE})
            base["shot"](route,prefix,"返回报价再刷新","[data-quote-summary]")
        else:
            expect(q["field"](route,DUTY)).to_have_value("0")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths",nargs="+",type=int,choices=(1440,390),default=[1440,390])
    parser.add_argument("--proof-dir",type=Path,required=True)
    args = parser.parse_args()
    cases = {"手填关税后原单改零税率":partial(exercise,paid=False),"已完税原单改零税率":partial(exercise,paid=True)}
    if args.proof_dir.exists():
        parser.error("使用全新证据目录")
    intake.CASES.update(cases)
    try:
        intake.run_suite(intake.quote["isolated_page"],args.widths,list(cases),args.proof_dir,intake.BASE)
    finally:
        summary = args.proof_dir / "源码和结果.json"
        if summary.exists():
            source = json.loads(summary.read_text("utf-8"))
            rows = []
            for width in args.widths:
                for case in cases:
                    name = f"{width}-{case}"
                    data = json.loads((args.proof_dir/(name+".json")).read_text("utf-8"))
                    rows.append({"宽度":width,"场景":case,"订单":data.get("订单"),"结果":data.get("result","未通过"),
                                 "读数":name+".json","截图":[p.name for p in sorted(args.proof_dir.glob(name+"-*.png"))]})
            with (args.proof_dir/"逐单索引.json").open("x",encoding="utf-8") as f:
                json.dump({"逐单结果":rows,"源码指纹稳定":source["before"]==source["after"],
                           "断言错误":source["errors"]},f,ensure_ascii=False,indent=2)
