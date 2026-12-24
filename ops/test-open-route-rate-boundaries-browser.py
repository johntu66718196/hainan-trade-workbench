"""在本机虚构单上区分路线草稿、订单税率、教学示例和不同编号。"""
import argparse
from functools import partial
import json
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import expect

from route_step_ui import reveal_route_field, route_example

import intake_browser as intake


TRIAL = {"batches":"17", "fundRate":"2.25", "days":"0", "oneOff":"4321.09"}
OUTCOME = {"":"还没填好", "0":"多花 1,000 元", "5":"少花 14,000 元", "8":"少花 23,000 元",
           "12":"少花 35,000 元", "4":"少花 11,000 元"}


def start(main, story=None):
    q = intake.quote
    q["prepare_order"](main, intake.BASE, story)
    q["fee"]["cost_on_main"](main)
    q["field"](main, "baseline").fill("400000")
    q["field"](main, "baseline").press("Tab")
    link = main.locator('nav.voyage-lines a[href^="routes.html"]').get_attribute("href")
    oid = intake.dest["order_id"](main.url)
    assert oid and intake.dest["order_id"](link) == oid
    return oid, urljoin(main.url, link)


def record(page, oid, *other):
    return page.evaluate("""([id,...other]) => {
      const known = [id,...other], orders=HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders;
      if(orders.length!==known.length || orders.some(row=>!known.includes(row.id))) throw Error('仅核对本例虚构编号');
      const s=orders.find(o=>o.id===id).voyage;
      return {id,rate:s.rate, duty:s.quoteOrdinaryDuty, mode:s.dutyMode, extra:s.extra, cost:s.quoteCommonCost};
    }""", [oid,*other])


def open_route(route, url, data):
    route.on("pageerror", lambda e: data["errors"].append(str(e)))
    route.goto(url, wait_until="domcontentloaded")
    expect(route.locator("#tariffRate")).to_have_value("12")
    for key, value in TRIAL.items():
        reveal_route_field(route, key).fill(value)


def changed(main, route, new_rate):
    # 等同源订单保存事件或因该事件触发的页面跳转；金额输入本身只用真实控件。
    origin = route.evaluate("""() => {
        window.__routeBookEvent=false;
        window.addEventListener('storage',e=>{if(e.key==='hainan_trade_desk_v16')window.__routeBookEvent=true});
        return performance.timeOrigin;
    }""")
    node = intake.quote["field"](main, "rate")
    node.fill(new_rate)
    node.press("Tab")
    route.wait_for_function("origin=>window.__routeBookEvent || performance.timeOrigin!==origin", arg=origin)


def inspect(route, data, prefix, label, oid, rate, *, follow=None):
    node = route.locator("#headline")
    expect(node).to_be_visible()
    node.scroll_into_view_if_needed()
    intake.shot(route, prefix, label)
    item = data[label] = route.evaluate("""id=>({
      url:location.href, rate:document.querySelector('#tariffRate').value,
      draft:JSON.parse(sessionStorage.getItem('hainan-route-draft-v1.order:'+id)||'{}'),
      pending:JSON.parse(localStorage.getItem('hainan-route-pending-v1.'+id)||'null'),
      trial:Object.fromEntries(['batches','fundRate','days','oneOff'].map(k=>[k,document.getElementById(k).value])),
      headline:document.getElementById('headline').innerText, follow:document.getElementById('follow').innerText,
      hint:document.getElementById('rate-hint').innerText,
      ledger:document.getElementById('ledger').innerText
    })""", oid)
    assert intake.dest["order_id"](item["url"]) == oid and item["trial"] == TRIAL, item
    expected = follow if follow is not None else OUTCOME[rate]
    assert item["rate"] == rate and expected in item["headline"] + item["follow"], item
    if label in {"原单改后","刷新后"} and "改后原单" in data:
        assert all(t in item["hint"] for t in ("8%", "试算", "重新填写")), item
    else:
        assert "重新填写税率" not in item["hint"], item
    if rate in {"4","5","8","12"}:
        annual = {"4":"187,000", "5":"238,000", "8":"391,000", "12":"595,000"}[rate]
        assert "17 批" in item["follow"] and annual in item["follow"] and "4,321.09 元" in item["follow"], item
    if not rate:
        assert "内地进口税率" in item["follow"] and "结论" in item["ledger"], item


def ask(route, data, prefix, label, expected):
    responses = []
    def note(r):
        if urlsplit(r.url).path.startswith("/api/assistant/"):
            responses.append(r.status)
    route.on("response", note)
    reply = intake.export_checks["ask"](route, "这两条路每批差多少？", prefix, label)
    route.remove_listener("response", note)
    data[label] = {**reply, "拦截状态":responses}
    assert expected in reply["text"], reply
    assert len(responses) == len(reply["assistantApiAttempts"]) and all(x == 503 for x in responses), data[label]


def returned(route, data, prefix, oid, rate, extra):
    route.locator("[data-route-check]").click()
    route.wait_for_url("**/?*")
    assert intake.dest["order_id"](route.url) == oid
    expect(route.locator("#quickConclDoc")).to_be_visible()
    data["返回原单"] = record(route, oid)
    route.locator("#quickConclDoc .concl-verdict").scroll_into_view_if_needed()
    intake.shot(route, prefix, "返回原单")
    assert data["返回原单"]["rate"] == rate and data["返回原单"]["extra"] == extra, data["返回原单"]


def manual(main, data, prefix, *, rate, action):
    oid, url = start(main)
    data["订单"] = oid
    with main.context.new_page() as route:
        open_route(route, url, data)
        reveal_route_field(route, "tariffRate").fill(rate)
        inspect(route, data, prefix, "人工试算", oid, rate)
        changed(main, route, "8")
        before = data["改后原单"] = record(main, oid)
        assert before["rate"] == "8" and before["duty"] == "24000", before
        expect(route.locator("#rate-hint")).to_contain_text("8%")
        inspect(route, data, prefix, "原单改后", oid, rate)
        ask(route, data, prefix, "原单改后助手", OUTCOME[rate] if rate else "内地进口税率")
        assert all(t in data["原单改后助手"]["text"] for t in ("8%", "试算", "重新填写")), data["原单改后助手"]
        reveal_route_field(route, "tariffRate")
        hint = route.locator("#rate-hint")
        hint.scroll_into_view_if_needed()
        intake.shot(route, prefix, "税率依据提示")
        route.reload(wait_until="domcontentloaded")
        inspect(route, data, prefix, "刷新后", oid, rate)
        assert record(route, oid) == before
        if action == "new-rate":
            reveal_route_field(route, "tariffRate").fill("4")
            inspect(route, data, prefix, "重新输入税率", oid, "4")
            returned(route, data, prefix, oid, "4", "1000")
        elif action == "other-field":
            reveal_route_field(route, "extraPerBatch").fill("2000")
            returned(route, data, prefix, oid, "8", "2000")
        else:
            returned(route, data, prefix, oid, "8", "1000")


def blank_to_zero(main, data, prefix):
    oid, url = start(main)
    data["订单"] = oid
    with main.context.new_page() as route:
        open_route(route, url, data)
        for label, rate in (("清空", ""), ("补零", "0"), ("再填", "8")):
            changed(main, route, rate)
            expect(route.locator("#tariffRate")).to_have_value(rate)
            inspect(route, data, prefix, label, oid, rate)
            ask(route, data, prefix, label+"助手", OUTCOME[rate] if rate else "内地进口税率")
            data[label+"原单"] = record(main, oid)
            assert data[label+"原单"]["rate"] == rate, data[label+"原单"]
        route.reload(wait_until="domcontentloaded")
        inspect(route, data, prefix, "刷新后", oid, "8")


def teaching(main, data, prefix):
    oid, url = start(main)
    data["订单"] = oid
    with main.context.new_page() as route:
        open_route(route, url, data)
        route_example(route, "charcoal")
        reveal_route_field(route, "tariffRate")
        route.get_by_role("button", name="试按 6%").click()
        expect(route.locator("#tariffRate")).to_have_value("6")
        changed(main, route, "0")
        expect(route.locator('[data-id="charcoal"]')).to_have_attribute("aria-pressed", "true")
        expect(route.locator("#tariffRate")).to_have_value("6")
        ask(route, data, prefix, "教学助手", "教学示例")
        route_example(route, "own")
        expect(route.locator("#tariffRate")).to_have_value("0")
        inspect(route, data, prefix, "返回我的货", oid, "0")
        ask(route, data, prefix, "本单助手", OUTCOME["0"])
        data["返回本单"] = record(main, oid)
        assert data["返回本单"]["rate"] == "0"


def different(main, data, prefix):
    oid, url = start(main)
    data["订单"] = oid
    with main.context.new_page() as other, main.context.new_page() as route:
        other.on("pageerror", lambda e: data["errors"].append(str(e)))
        other_id, _ = start(other, "从越南进口咖啡生豆，在海南烘焙后卖到广东。")
        data["另一订单"] = other_id
        assert oid != other_id
        open_route(route, url, data)
        changed(other, route, "0")
        inspect(route, data, prefix, "另一单改税率后", oid, "12")
        ask(route, data, prefix, "原单助手", OUTCOME["12"])
        route.reload(wait_until="domcontentloaded")
        inspect(route, data, prefix, "刷新后", oid, "12")
        for key, i, j, rate in (("原单", oid, other_id, "12"), ("另一单", other_id, oid, "0")):
            data[key] = record(main, i, j)
            assert data[key]["rate"] == rate, data[key]


def opened_assistant(main, data, prefix):
    oid, url = start(main)
    data["订单"] = oid
    question = "这两条路每批差多少？"
    with main.context.new_page() as route:
        open_route(route, url, data)
        toggle, panel = route.locator("[data-companion-toggle]"), route.locator("#companion-panel")
        toggle.click()
        editor = panel.locator("#companion-question")
        editor.fill(question)
        expect(panel).to_be_visible()
        intake.shot(route, prefix, "已输入尚未发送")
        changed(main, route, "0")
        expect(route.locator("#tariffRate")).to_have_value("0")
        data["更新后助手"] = {"展开":panel.is_visible(),"草稿":editor.input_value(), "当前税率":route.locator("#tariffRate").input_value()}
        intake.shot(route, prefix, "原单更新后助手")
        assert data["更新后助手"]["展开"] and data["更新后助手"]["草稿"] == question, data["更新后助手"]
        turns = panel.locator(".companion-turn").filter(has=route.locator(".companion-question", has_text=question))
        # 直接发送，不重新打开面板或重填输入框。
        before = turns.count()
        responses = []
        route.on("response", lambda r: responses.append(r.status) if urlsplit(r.url).path.startswith("/api/assistant/") else None)
        panel.locator("[data-companion-send]").click()
        expect(turns).to_have_count(before+1)
        answer = turns.last.locator(".companion-answer")
        expect(answer).to_contain_text("多花 1,000 元")
        data["直接发送答复"] = {"内容":answer.inner_text(),"拦截状态":responses}
        assert all(s == 503 for s in responses), responses
        answer.scroll_into_view_if_needed()
        intake.shot(route, prefix, "直接发送答复")


CASES = {
    "已展开助手保留待发问题":opened_assistant,
    "主单清空补零再填":blank_to_zero,
    "路线试填5后回原单":partial(manual,rate="5",action="return"),
    "路线试填0后只改费用":partial(manual,rate="0",action="other-field"),
    "路线主动清空后回原单":partial(manual,rate="",action="return"),
    "冲突后明确重填税率":partial(manual,rate="5",action="new-rate"),
    "清空试算后明确重填":partial(manual,rate="",action="new-rate"),
    "教学示例中改原单":teaching,
    "不同编号两笔单":different,
}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440,390), default=[1440,390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    parser.add_argument("--cases", nargs="+", choices=CASES, default=list(CASES))
    args = parser.parse_args()
    if args.proof_dir.exists():
        parser.error("证据目录必须是新的")
    intake.CASES.update(CASES)
    try:
        intake.run_suite(intake.quote["isolated_page"], args.widths, args.cases, args.proof_dir, intake.BASE)
    finally:
        summary = args.proof_dir / "源码和结果.json"
        if summary.exists():
            source = json.loads(summary.read_text("utf-8"))
            rows = []
            for w in args.widths:
                for case in args.cases:
                    name = f"{w}-{case}"
                    data = json.loads((args.proof_dir / (name + ".json")).read_text("utf-8"))
                    rows.append({"宽度":w, "场景":case, "订单":[data[k] for k in ("订单","另一订单") if data.get(k)],
                                 "读数":name+".json", "结果":data.get("result","未通过"),
                                 "截图":[p.name for p in sorted(args.proof_dir.glob(name+"-*.png"))]})
            with (args.proof_dir / "逐单索引.json").open("x",encoding="utf-8") as f:
                json.dump({"逐单结果":rows,"源码指纹稳定":source["before"]==source["after"],
                           "断言错误":source["errors"]},f,ensure_ascii=False,indent=2)
