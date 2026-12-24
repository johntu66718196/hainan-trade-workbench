"""在同一虚构内销单上核对报价页改税率后，已经打开的路线及助手是否跟上。"""
import argparse
from functools import partial
import json
from pathlib import Path
from urllib.parse import urljoin
from urllib.parse import urlsplit

from playwright.sync_api import expect

from route_step_ui import reveal_route_field

import intake_browser as intake


def factual(page, oid):
    return page.evaluate("""id => {
      const rows=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders;
      if(rows.length!==1 || rows[0].id!==id) throw Error('只读本例新建的虚构单');
      const o=rows[0],s=o.voyage;
      return {rate:s.rate,ordinary:s.quoteOrdinaryDuty,source:s.dutyMode,regime:s.regime,
        imported:s.imported,domestic:s.domestic,sale:s.sale,basis:s.saleBasis,extra:s.extra,base:s.baseline};
    }""", oid)


def shot(page, prefix, label, selector):
    node = page.locator(selector)
    expect(node).to_be_visible()
    node.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    intake.shot(page, prefix, label)
    return node.inner_text()


def trial(page):
    expect(intake.common["cost_field"](page)).to_have_value("1000")
    for key, val in (("fundRate","0"), ("batches","24"), ("oneOff","0")):
        reveal_route_field(page, key).fill(val)


def reading(page, prefix, label):
    return {"税率":page.locator("#tariffRate").input_value(),
            "资金年利率":page.locator("#fundRate").input_value(),"批数":page.locator("#batches").input_value(),
            "标题":shot(page, prefix, label, "#headline"),"说明":page.locator("#follow").inner_text(),
            "差额":page.locator("#ledger tr.total td").all_inner_texts()}


def exercise(page, data, prefix, *, opened):
    q = intake.quote
    q["prepare_order"](page, intake.BASE)
    q["fee"]["cost_on_main"](page)
    q["field"](page, "baseline").fill("400000")
    q["field"](page, "baseline").press("Tab")
    oid = data["订单"] = intake.dest["order_id"](page.url)
    start = data["初始"] = factual(page, oid)
    assert start == {"rate":"12","ordinary":"36000","source":"single","regime":"bonded",
        "imported":"300000","domestic":"0","sale":"500000","basis":"agreed","extra":"1000","base":"400000"}, start
    url = urljoin(page.url, page.locator('nav.voyage-lines a[href^="routes.html"]').get_attribute("href"))
    assert intake.dest["order_id"](url) == oid
    with page.context.new_page() as route:
        route.on("pageerror", lambda e: data["errors"].append(str(e)))
        if opened:
            route.goto(url, wait_until="domcontentloaded")
            trial(route)
            data["改税率前路线"] = reading(route, prefix, "改前路线")
            assert data["改税率前路线"]["税率"] == "12" and "少花 35,000 元" in data["改税率前路线"]["标题"]
            origin = route.evaluate("""() => {
              window.addEventListener('storage',e=>{if(e.key==='hainan_trade_desk_v16')window.orderUpdated=true});
              return performance.timeOrigin;
            }""")
        main_rate = q["field"](page, "rate")
        main_rate.fill("0")
        main_rate.press("Tab")
        expect(q["field"](page, "quoteOrdinaryDuty")).to_have_value("0")
        data["改后订单"] = factual(page, oid)
        assert data["改后订单"] == {**start, "rate":"0", "ordinary":"0"}, data["改后订单"]
        shot(page, prefix, "改后税率", '[data-value="rate"]')
        q["fee"]["next_step"](page, 8)
        data["同号报告"] = shot(page, prefix, "同号报告", "#quickConclDoc .concl-verdict")
        if opened:
            # 等订单变动通知实际到达；如果页面响应通知而刷新，也可以继续核对。
            route.wait_for_function("origin=>window.orderUpdated || performance.timeOrigin!==origin", arg=origin)
        else:
            route.goto(url, wait_until="domcontentloaded")
            trial(route)
        data["当前路线"] = reading(route, prefix, "当前路线")
        data["当前路线读取订单"] = factual(route, oid)
        intercepted = []
        def observe(response):
            if urlsplit(response.url).path.startswith("/api/assistant/"):
                intercepted.append({"path":urlsplit(response.url).path,"status":response.status})
        route.on("response", observe)
        data["路线助手"] = intake.export_checks["ask"](route,"这两条路每批差多少？",prefix,"当前路线助手")
        route.remove_listener("response", observe)
        data["路线助手"]["隔离浏览器拦截"] = intercepted
        attempts = data["路线助手"]["assistantApiAttempts"]
        assert len(intercepted) == len(attempts) and all(r["status"] == 503 for r in intercepted), intercepted
        route.reload(wait_until="domcontentloaded")
        data["刷新路线"] = reading(route, prefix, "刷新路线")
        route.locator("#resume-journey").click()
        assert intake.dest["order_id"](route.url) == oid
        data["返回报告"] = shot(route, prefix, "返回本单", "#quickConclDoc .concl-verdict")
        assert data["当前路线读取订单"] == data["改后订单"] == factual(route, oid)
        assert data["同号报告"] == data["返回报告"] and "少赚 1,000 元" in data["同号报告"], data["同号报告"]
        for label in ("刷新路线","当前路线"):
            result = data[label]
            assert result["税率"] == "0" and result["资金年利率"] == "0" and result["批数"] == "24" and (
                "多花 1,000 元" in result["说明"] and "少花 35,000 元" not in result["标题"]), (
                f"同号已存税率 0%，主报告整批少赚 1,000 元。{label}仍见 {result}；助手 {data['路线助手']['text']}")
        assert "多花 1,000 元" in data["路线助手"]["text"], data["路线助手"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440,390), default=[1440,390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    cases = {"改税率前打开同号路线":True, "改税率后打开同号路线":False}
    for label, opened in cases.items():
        intake.CASES[label] = partial(exercise, opened=opened)
    proof = args.proof_dir
    if proof.exists():
        parser.error("使用全新的证据目录")
    try:
        intake.run_suite(intake.quote["isolated_page"],args.widths,list(cases),proof,intake.BASE)
    finally:
        if (proof / "源码和结果.json").is_file():
            source = json.loads((proof / "源码和结果.json").read_text("utf-8"))
            rows = []
            for width in args.widths:
                for label in cases:
                    name = f"{width}-{label}"
                    data = json.loads((proof / (name + ".json")).read_text("utf-8"))
                    rows.append({"场景":label,"宽度":width,"读数文件":name + ".json",
                        **{k:data.get(k) for k in ("订单","初始","改后订单","同号报告","当前路线","路线助手","刷新路线","返回报告")},
                        "截图":sorted(f.name for f in proof.glob(name + "-*.png")),
                        "结果":data.get("result","未通过"),"脚本错误":data["errors"]})
            with (proof / "逐单索引.json").open("x", encoding="utf-8") as f:
                json.dump({"静态文件数":len(source["before"]),"源码指纹稳定":source["before"]==source["after"],
                     "逐单结果":rows,"断言错误":source["errors"]},f,ensure_ascii=False,indent=2)
