"""仅用原静态白名单和虚构单检验买方、付款方及成品实际交货地点。"""
import argparse
import re
from functools import partial
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect

import intake_browser as intake
from route_step_ui import reveal_route_field

PREFIX = "从越南进口咖啡生豆，在海南烘焙。"
SCENARIOS = {
    "海外买方广州交货": ("成品卖给新加坡客户，实际收货地址是广东省广州市，本批货物不出境。", "mainland"),
    "海外买方海口交货": ("成品卖给新加坡客户，实际收货地址是海口，整批货物不出岛。", "island"),
    "广东买方新加坡交货": ("成品卖给广东客户，最终收货地址是新加坡，本批货物由我们负责从海南运出境。", "export"),
    "实际出口对照": ("成品卖给新加坡客户，实际收货地址是新加坡，本批货物从海南直接出口。", "export"),
    "实际内销对照": ("成品卖到广州，由新加坡客户付款。", "mainland"),
    "只有收货地址": ("本批成品最终收货地址是新加坡。", "export"),
    "中转后广州交货": ("成品先经香港中转，最终收货地址是广州。", "mainland"),
    "仅买方注册地": ("本批成品的买方注册地是新加坡。", None),
    "只有代付方": ("本批货款由新加坡公司代付。", None),
    "成品去向未定": ("成品最终收货地还没有确定。", None),
    "广州与伦敦冲突": ("成品实际收货地址是广州，最终收货地址是伦敦。", None),
    "肯定后否认广州": ("成品实际收货地址是广州，交货地址不是广州。", None),
    "两个最终地址": ("成品的最终收货地址是海口，成品的最终收货地址是新加坡。", None),
}
CONTROLS = {"实际出口对照", "实际内销对照"}
DEEP = {"海外买方广州交货", "海外买方海口交货", "广东买方新加坡交货"}
REC = {"mainland": ("进口", "比较两地加工成本"), "export": ("出口", "出海路线"),
       "island": ("岛内", "岛内"), None: ("去向", "去向")}


def record(page, story):
    saved = intake.facts_at_first_step(page)
    assert saved["story"] == story, saved
    return {k: saved[k] for k in ("id", "story", "flow", "deskFlow")}


def same_id(page, oid):
    assert intake.dest["order_id"](page.url) == oid, (oid, page.url)


def route_readings(page, data, prefix):
    headline = page.locator("#headline")
    expect(headline).to_be_visible()
    data["route"] = {"heading": headline.inner_text(), "asksDomesticSalePrice": page.locator("#sale").is_visible(),
                     "action": page.locator("[data-route-check]").inner_text(), "url": page.url}
    headline.scroll_into_view_if_needed()
    intake.shot(page, prefix, "路线")
    return data["route"]


def ask_local(page, question, prefix, label):
    # The shared whitelist intercepts local acknowledgements in Chrome before
    # they reach any service. Check that no actual order/question was attached.
    bodies = []
    def capture(req):
        if urlsplit(req.url).path == "/api/assistant/turn":
            bodies.append(req.post_data_json)
    page.on("request", capture)
    try:
        reply = intake.export_checks["ask"](page, question, prefix, label)
    finally:
        page.remove_listener("request", capture)
    reply["blockedReceiptBodies"] = bodies
    assert all(isinstance(v, dict) and set(v) == {"scene", "kind"} and v["kind"] == "local" for v in bodies), bodies
    return reply


def report_trip(page, data, prefix, flow):
    oid, story = data["order"]["id"], data["story"]
    question = "这笔账还缺哪些数字？" if flow == "mainland" else "这笔订单为什么没有路线收益？"
    reply = data["routeAnswer"] = ask_local(page, question, prefix, "路线助手")
    answer_terms = {"mainland": ("差|缺|补", "金额|售价|内销价|料件"), "island": ("岛内", "内地"), "export": ("出口", "内地")}
    assert "路线比较" in reply["source"] and all(re.search(term, reply["text"]) for term in answer_terms[flow]), reply
    if flow == "mainland":
        # Follow the displayed inland price form, using an explicitly fictional trial.
        intake.dest["fill_trial"](page)
        intake.common["submit"](page)
        intake.quote["fee"]["next_step"](page, 7)
        intake.quote["fee"]["next_step"](page, 8)
    else:
        page.locator("[data-route-check]").click()
    same_id(page, oid)
    article = page.locator("#quickConclDoc")
    expect(article).to_be_visible()
    report = data["report"] = {"title": article.locator("h1").inner_text(),
                              "verdict": article.locator(".concl-verdict").inner_text(),
                              "visibleText": article.inner_text()}
    if flow == "export":
        expect(article).to_have_attribute("data-export-kind", "processing")
        expect(article).to_contain_text(story)
        intake.export_checks["check_report"](report["visibleText"])
        answer = data["reportAnswer"] = intake.export_checks["ask"](page, intake.export_checks["QUESTION"], prefix, "报告助手")
        intake.export_checks["check_answer"](answer, "import")
    elif flow == "island":
        assert "岛内" in report["verdict"] and not article.get_attribute("data-export-kind"), report
    else:
        assert not article.get_attribute("data-export-kind") and "增值率" in report["visibleText"], report
    article.locator("h1").scroll_into_view_if_needed()
    intake.shot(page, prefix, "报告")
    page.reload(wait_until="domcontentloaded")
    same_id(page, oid)
    expect(article.locator(".concl-verdict")).to_have_text(report["verdict"], use_inner_text=True)
    assert record(page, story) == data["order"]
    intake.common["routes"](page)
    same_id(page, oid)
    if flow == "mainland":
        # 回程会保留上一次看的费用段，用用户可点的金额入口核对原单的试算售价。
        data["returnStep"] = page.locator("#entry").get_attribute("data-route-step")
        sale = reveal_route_field(page, "sale")
        expect(sale).to_have_value(intake.dest["AMOUNTS"]["sale"])
        data["returnedPrice"] = sale.input_value()
        same_id(page, oid)
        intake.shot(page, prefix, "同号回程售价")
    expect(page.locator("#sale")).to_be_visible(visible=flow == "mainland")
    page.locator("#resume-journey").click()
    same_id(page, oid)
    expect(article.locator(".concl-verdict")).to_have_text(report["verdict"], use_inner_text=True)
    data["returnedToReport"] = True


def one(page, data, prefix, description, destination, observe):
    story = PREFIX + description
    intake.home(page, story)
    home = intake.home_readings(page)
    home["pressed"] = page.locator('[data-story-line][aria-pressed="true"]').evaluate_all("els=>els.map(e=>e.dataset.storyLine)")
    data.update(story=story, declaredDestination=destination, control=data["case"] in CONTROLS,
                mode="只记录实测" if observe else "检查具体交货地", home=home)
    intake.shot(page, prefix, "首页")
    # Read the recommendation, then click it before judging the stored direction.
    page.locator("#controls .next").click()
    expect(page.locator("#story")).to_be_hidden()
    page.wait_for_function("() => (window.HainanOrderStorage?.read('hainan_trade_desk_v16','hainan_trade_desk_v11')?.book?.orders?.length || 0) === 1")
    actual = data["order"] = record(page, story)
    landed_on_route = urlsplit(page.url).path.endswith("/routes.html")
    if landed_on_route:
        same_id(page, actual["id"])
        route_readings(page, data, prefix)
    else:
        data["question"] = page.locator("#title").inner_text()
        data["selectedFlow"] = page.locator('[data-flow][aria-pressed="true"]').evaluate_all("els=>els.map(e=>e.dataset.flow)")
        intake.shot(page, prefix, "逐项核对")
    page.reload(wait_until="domcontentloaded")
    data["afterRefresh"] = record(page, story)
    assert data["order"] == data["afterRefresh"], data
    allowed = {destination} if destination else intake.UNDECIDED
    data["wrongDirection"] = actual["flow"] not in allowed or actual["deskFlow"] not in allowed
    if observe and not data["control"]:
        return
    assert not data["wrongDirection"], f"实际收货地应为 {destination}，问卷/专业台实存 {actual['flow']}/{actual['deskFlow']}。"
    lane = {"mainland": "import", "export": "export"}.get(destination)
    assert home["pressed"] == ([lane] if lane else []), home
    reason, action = REC[destination]
    assert reason in home["recommendation"] and action in home["primary"], home
    if destination == "mainland":
        assert home["primary"].strip() == "比较两地加工成本 →", home
    assert landed_on_route == (destination in {"mainland", "export"}), data
    if destination is None:
        assert re.search("去向|卖到哪里", data["question"]) and not (set(data["selectedFlow"]) - intake.UNDECIDED), data
        return
    if destination == "island":
        assert data["selectedFlow"] == ["island"], data
        intake.common["routes"](page)
        same_id(page, actual["id"])
        route_readings(page, data, prefix)
    route = data["route"]
    assert route["asksDomesticSalePrice"] == (destination == "mainland"), route
    if destination != "mainland":
        assert ("出口" if destination == "export" else "岛内") in route["heading"] and "报告" in route["action"], route
    if data["case"] in DEEP:
        report_trip(page, data, prefix, destination)


def manual(page, data, prefix):
    story = PREFIX + SCENARIOS["海外买方广州交货"][0]
    intake.home(page, story)
    intake.check_lane(page, "import")
    data["recommended"] = intake.direction_question(page, prefix, "推荐助手", "进口", "内地")
    intake.choose(page, "export")
    data["manualHome"] = intake.home_readings(page)
    intake.action(page, "routes")
    panel = page.locator('[data-lane-workbench="export"]')
    expect(panel).to_be_visible()
    data["panel"] = panel.inner_text()
    first = data["before"] = record(page, story)
    assert first["flow"] == first["deskFlow"] == "mainland"
    data["manualAnswer"] = intake.direction_question(page, prefix, "手选出口助手", "出口", "内地")
    assert first == record(page, story)
    page.reload(wait_until="domcontentloaded")
    expect(panel).to_be_visible()
    assert first == record(page, story)
    page.locator('#progress [data-step="0"]').click()
    intake.choose(page, "import")
    intake.action(page, "routes")
    page.wait_for_url("**/routes.html?order=*")
    same_id(page, first["id"])
    expect(page.locator("#sale")).to_be_visible()
    assert first == record(page, story)
    intake.shot(page, prefix, "回到同单内销路线")


def guided(page, data, prefix):
    story = PREFIX + SCENARIOS["成品去向未定"][0]
    intake.home(page, story)
    intake.action(page, "routes")
    expect(page.locator('body')).to_have_attribute("data-page", "1")
    first = data["order"] = record(page, story)
    assert first["flow"] in intake.UNDECIDED and first["deskFlow"] in intake.UNDECIDED, first
    turns = data["turns"] = []
    questions = (
        ("请一步一步帮我填表", r"内地|岛内|境外"),
        ("成品卖给新加坡客户。", r"去向|交货|收货|送到|卖到"),
        (SCENARIOS["海外买方广州交货"][0], r"内地"),
    )
    for i, (question, pattern) in enumerate(questions):
        reply = ask_local(page, question, prefix, "去向追问" + str(i + 1))
        turns.append({"question": question, **reply})
        assert re.search(pattern, reply["text"]), reply
        saved = record(page, story)
        if i < 2:
            assert saved == first, (first, saved)
        else:
            assert saved == {**first, "flow": "mainland", "deskFlow": "mainland"}, saved
            data["afterAnswer"] = saved
    page.reload(wait_until="domcontentloaded")
    assert record(page, story) == data["afterAnswer"]
    intake.common["routes"](page)
    same_id(page, first["id"])
    expect(page.locator("#sale")).to_be_visible()
    intake.shot(page, prefix, "助手答后同号内销路线")


if __name__ == "__main__":
    all_cases = [*SCENARIOS, "广州单手选出口", "去向助手追问", "保护专业台确认"]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=[1440, 390], default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=all_cases, default=all_cases)
    parser.add_argument("--proof-dir", required=True, type=Path)
    parser.add_argument("--observe", action="store_true", help="仅记录新差异，国内和出口对照仍要求正确")
    args = parser.parse_args()
    for name, (description, destination) in SCENARIOS.items():
        intake.CASES[name] = partial(one, description=description, destination=destination, observe=args.observe)
    intake.CASES["广州单手选出口"] = manual
    intake.CASES["去向助手追问"] = guided
    intake.CASES["保护专业台确认"] = intake.confirmed_destination
    intake.run_suite(intake.quote["isolated_page"], args.widths, args.cases, args.proof_dir, intake.BASE)
