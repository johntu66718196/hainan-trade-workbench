"""本机 8875 虚构业务：同一首页的进出口推荐、入口和货流画面。"""
import json
import re
import re
import traceback
import runpy
from hashlib import sha256
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from film import skip_opening
from isolated_browser_cleanup import close_isolated_context
from route_step_ui import reveal_route_field
from quote_concurrency_browser import BOUNDARY_CASES, check_quote_screen, quote_boundary

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
export_checks = runpy.run_path(str(OPS / "test-export-help-browser.py"))
dest = export_checks["dest"]
quote = dest["quote"]
common = quote["common"]
BASE = "http://127.0.0.1:8875/"
PROCESS = "从越南进口咖啡生豆，在海南烘焙，成品卖到新加坡。"
IMPORT = "从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品卖到广东。"
UNKNOWN = "我们准备在海南采购一批咖啡豆，成品去向尚未确定。"
ISLAND = "从越南进口咖啡生豆，在海南烘焙，成品全部在海南岛内销售。"
# The label "unknown" can be an explicit choice or the empty, unanswered control.
UNDECIDED = {"", None, "unknown"}

TRANSIT = "我们从广东采购包装好的咖啡成品，经海南发到新加坡，把产品卖到海外。"


def home(page, story):
    page.goto(BASE + "?journey=new", wait_until="domcontentloaded")
    skip_opening(page)
    page.locator("#story").fill(story)
    expect(page.locator("#story")).to_have_value(story)


def home_readings(page):
    return page.evaluate("""() => {
      const t=document.querySelector('#story-line-recommendation');
      const toggles=[...document.querySelectorAll('[data-story-line]')];
      return {recommendation:t?.innerText??'',
        choices:toggles.filter(el=>el.checkVisibility()).map(el=>el.dataset.storyLine),
        primary:document.querySelector('#controls .next')?.innerText,
        story:document.querySelector('#story')?.value,
        width:innerWidth,scrollWidth:document.documentElement.scrollWidth};
    }""")


def recommendation(page, data, prefix):
    home(page, TRANSIT)
    # The assertion concerns what a person can see before committing an order.
    # Capture all three observations even on the old page (which has none).
    try:
        expect(page.locator("#story-line-recommendation")).to_be_visible(timeout=1600)
    finally:
        data["home"] = home_readings(page)
        page.screenshot(path=prefix.with_suffix(".png"))
    if data["width"] < 600:
        # Focus invitations use requestAnimationFrame and can move after the mobile header is measured.
        page.evaluate("() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
        overlap = data["assistantPlacement"] = page.evaluate("""() => {
            const invitation=document.querySelector('.companion-invitation'), root=document.querySelector('#tariff-companion');
            const title=document.querySelector('#title').getBoundingClientRect(), card=root.getBoundingClientRect();
            const visible=invitation?.checkVisibility();
            return {visible,title:title.toJSON(),card:card.toJSON(),covering:!!visible &&
                card.left<title.right && card.right>title.left && card.top<title.bottom && card.bottom>title.top};
        }""")
        assert not overlap["covering"], ("自动助手卡盖住首页业务标题", overlap)
    observed = data["home"]
    assert "出口" in observed["recommendation"] and {"import", "export"} <= set(observed["choices"]), observed
    assert observed["width"] + 1 >= observed["scrollWidth"], observed


def shot(page, prefix, label):
    page.screenshot(path=prefix.with_name(prefix.name + "-" + label).with_suffix(".png"))


def action(page, name):
    page.locator(f'#controls [data-action="{name}"]').click()


def choose(page, lane):
    option = page.locator(f'[data-story-line="{lane}"]')
    option.click()
    expect(option).to_have_attribute("aria-pressed", "true")


def check_lane(page, lane):
    expect(page.locator(f'[data-story-line="{lane}"]')).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#story-line-recommendation")).to_contain_text("出口" if lane == "export" else "进口")
    assert home_readings(page)["choices"] and page.locator("#story").is_visible()
    export_checks["check_width"](page)


def route_for_story(page, data, prefix, story, lane):
    home(page, story)
    check_lane(page, lane)
    film = page.locator(".film-plate.visible canvas")
    scene, reason = {TRANSIT: ("export-direct", "发货路线|发往境外"),
                     PROCESS: ("export-processed", "海南加工"), IMPORT: ("import", "内地")}[story]
    expect(film).to_have_attribute("data-trade-lane", scene)
    data["visibleCanvasLane"] = film.get_attribute("data-trade-lane")
    data["intake"] = home_readings(page)
    assert re.search(reason, data["intake"]["recommendation"]), data["intake"]

    shot(page, prefix, "首页")
    action(page, "routes")
    page.wait_for_url("**/routes.html?order=*")
    url = page.url
    data["orderId"] = dest["order_id"](url)
    data["facts"] = export_checks["facts"](page, url)
    assert data["facts"]["story"] == story
    return url


def export_journey(page, data, prefix, processed=False):
    case = "import" if processed else "transit"
    url = route_for_story(page, data, prefix, PROCESS if processed else TRANSIT, "export")
    assert data["facts"]["flow"] == "export", data["facts"]
    data["route"] = export_checks["route_data"](page, case, prefix)
    page.locator("[data-route-check]").click()
    report = page.locator("#quickConclDoc")
    expect(report).to_have_attribute("data-export-kind", "processing" if processed else "transit")
    expect(report).to_contain_text(data["facts"]["story"])
    export_checks["check_report"](report.inner_text())
    data["reply"] = export_checks["ask"](page, export_checks["QUESTION"], prefix, "本单助手")
    export_checks["check_answer"](data["reply"], case)
    page.reload(wait_until="domcontentloaded")
    expect(report).to_have_attribute("data-export-kind", "processing" if processed else "transit")
    action(page, "back")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    assert dest["order_id"](page.url) == data["orderId"]
    assert export_checks["facts"](page, url) == data["facts"]
    data["returned"] = True


def import_journey(page, data, prefix):
    url = route_for_story(page, data, prefix, IMPORT, "import")
    assert data["facts"]["flow"] == "mainland", data["facts"]
    expect(page.locator("#sale")).to_be_visible()
    expect(page.locator("#imported")).to_be_visible()
    dest["fill_trial"](page)
    common["submit"](page)
    expect(common["main_value"](page, 2, "imported")).to_have_value("300000")
    data["after"] = export_checks["facts"](page, url)
    assert data["after"]["sale"] == "500000"
    page.reload(wait_until="domcontentloaded")
    assert dest["order_id"](page.url) == data["orderId"]
    assert export_checks["facts"](page, url) == data["after"]
    shot(page, prefix, "内销返回")


def boundaries(page, data, prefix):
    stories = [
        ("原料未定去向", UNKNOWN),
        ("混合去向", "从越南进口咖啡生豆，在海南烘焙，成品一半卖到广东，一半卖到新加坡。"),
        ("有条件", "从越南进口咖啡生豆，在海南烘焙。如果有订单就卖到海外，成品去向未定。"),
        ("否定出口", "从越南进口咖啡生豆，在海南烘焙，不出口，成品全部卖到广东。"),
        ("同时待定成品去向和工序", "这批咖啡豆打算走海南，成品销售去向和生产工序都还没确定。"),
        ("已出口但货源和工序待定", export_checks["STORIES"]["unknown"]),
        ("岛内", ISLAND),
    ]
    home(page, stories[0][1])
    cases = data["readings"] = {}
    for key, story in stories:
        page.locator("#story").fill(story)
        cases[key] = home_readings(page)
        if key == "否定出口":
            check_lane(page, "import")
        elif key == "已出口但货源和工序待定":
            check_lane(page, "export")
            expect(page.locator(".film-plate.visible canvas")).to_have_attribute("data-trade-lane", "export")
        else:
            for lane in ("import", "export"):
                expect(page.locator(f'[data-story-line="{lane}"]')).not_to_have_attribute("aria-pressed", "true")
        assert cases[key]["recommendation"] and cases[key]["width"] + 1 >= cases[key]["scrollWidth"]
    action(page, "next")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    data["facts"] = facts_at_first_step(page)
    assert data["facts"]["flow"] == "island", data["facts"]
    shot(page, prefix, "岛内去向")


def facts_at_first_step(page):
    orders = page.evaluate("""() => HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11').book.orders.map(o=>({
      id:o.id, deskFlow:o.checks?.salesFlow??'', materials:o.materials, quotePrefilled:o.voyage.quotePrefilled,
      exportPort:o.voyage.exportPort??'', exportMemo:o.voyage.exportMemo??""
    }))""")
    assert len(orders) == 1, orders
    row = orders[0]
    return {**row, **export_checks["facts"](page, BASE + "?order=" + row["id"])}


def manual_unknown(page, data, prefix):
    home(page, UNKNOWN)
    choose(page, "import")
    page.locator('[data-action="auto-line"]').click()
    for lane in ("import", "export"):
        expect(page.locator(f'[data-story-line="{lane}"]')).to_have_attribute("aria-pressed", "false")
    choose(page, "export")
    data["home"] = home_readings(page)
    shot(page, prefix, "首页手选")
    action(page, "routes")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    panel = page.locator('[data-lane-workbench="export"]')
    expect(panel).to_be_visible()
    data["panel"] = panel.inner_text()
    data["before"] = facts_at_first_step(page)
    assert data["before"]["flow"] in UNDECIDED and data["before"]["deskFlow"] in UNDECIDED, data["before"]
    assert data["before"]["story"] == UNKNOWN
    port, memo = "新加坡（虚构收货地）", "已向货代询问两条路线，尚未报价"
    page.locator('[data-shipment-note="exportPort"]').fill(port)
    page.locator('[data-shipment-note="exportMemo"]').fill(memo)
    data["withNotes"] = facts_at_first_step(page)
    assert data["withNotes"] == {**data["before"], "exportPort": port, "exportMemo": memo}, data
    page.reload(wait_until="domcontentloaded")
    expect(panel).to_be_visible()
    expect(page.locator('[data-shipment-note="exportPort"]')).to_have_value(port)
    expect(page.locator('[data-shipment-note="exportMemo"]')).to_have_value(memo)
    assert facts_at_first_step(page) == data["withNotes"]
    dest["select_flow"](page, "export")
    data["after"] = facts_at_first_step(page)
    assert data["after"] == {**data["withNotes"], "flow": "export", "deskFlow": "export"}, data
    common["routes"](page)
    expect(page.locator("#headline")).to_contain_text("出口")
    assert dest["order_id"](page.url) == data["before"]["id"]
    shot(page, prefix, "确认去向后进入路线")
    page.locator("[data-route-check]").click()
    report = page.locator("#quickConclDoc")
    expect(report).to_contain_text(port)
    expect(report).to_contain_text(memo)
    page.reload(wait_until="domcontentloaded")
    expect(report).to_contain_text(memo)
    data["reportHasNotes"] = True
    shot(page, prefix, "报告中的发运资料")


def old_unanswered(page, data, prefix):
    # Reconstruct only the just-created fictional order, as saved before sentence-based routing.
    home(page, TRANSIT)
    action(page, "routes")
    page.wait_for_url("**/routes.html?order=*")
    oid = dest["order_id"](page.url)
    data["order"] = oid
    page.evaluate("""id=>{
      const bookKey='hainan_trade_desk_v16', progKey='hainan-trade-voyage-v20';
      const book=JSON.parse(localStorage.getItem(bookKey)), prog=JSON.parse(localStorage.getItem(progKey));
      if(book.orders.length!==1||book.orders[0].id!==id||prog.orderId!==id)throw Error('仅能重放当前虚构单');
      const o=book.orders[0];o.voyage.flow='';o.checks.salesFlow='unknown';
      Object.assign(prog,{flow:'', step:0});if(o.voyageProgress)o.voyageProgress.step=0;
      for(const record of [prog,o.voyage])for(const key of ['browseLine','skipLineSuggestion','exportPort','exportMemo'])delete record[key];
      localStorage.setItem(bookKey, JSON.stringify(book));localStorage.setItem(progKey, JSON.stringify(prog));
    }""", oid)
    page.goto(BASE + "?order=" + oid, wait_until="domcontentloaded")
    expect(page.locator("#story")).to_have_value(TRANSIT)
    data["home"] = home_readings(page)
    shot(page, prefix, "旧单首页")
    action(page, "routes")
    data["landing"] = {"url": page.url, "panel": page.locator('[data-lane-workbench="export"]').is_visible(),
                       "domesticSale": page.locator("#sale").is_visible()}
    data["after"] = facts_at_first_step(page)
    shot(page, prefix, "旧单去向")
    assert "出口" in data["home"]["recommendation"], data
    assert data["landing"]["panel"] and not data["landing"]["domesticSale"], data["landing"]
    assert data["after"]["id"] == oid and data["after"]["flow"] == "" and data["after"]["deskFlow"] == "unknown", data
    page.reload(wait_until="domcontentloaded")
    expect(page.locator('[data-lane-workbench="export"]')).to_be_visible()
    assert facts_at_first_step(page) == data["after"]


def confirmed_destination(page, data, prefix):
    # This temporary order's professional record is confirmed locally using the same draft model.
    # Its open questionnaire still remembers mainland. The project must resolve the discrepancy.
    home(page, IMPORT)
    action(page, "next")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    oid = facts_at_first_step(page)["id"]
    data["seed"] = page.evaluate("""id=>{
      const key='hainan_trade_desk_v16', b=JSON.parse(localStorage.getItem(key)), o=b.orders[0];
      if(b.orders.length!==1||o.id!==id)throw Error('仅限当前虚构单');
      o.orderDraft=HainanOrderDraft.create(o,{},{});const proof='虚构批次X出口确认';
      const update=HainanOrderDraft.decide(o,'flow',{action:'confirm',value:'export',verified:true,replaceExisting:true,proof});
      if(!update.ok)throw Error(update.message);
      b.orders[0]=update.order;localStorage.setItem(key,JSON.stringify(b));
      return {id,flow:update.order.voyage.flow,deskFlow:update.order.checks.salesFlow,
              proof:update.order.orderDraft.fields.find(f=>f.id==='flow').confirmation};
    }""", oid)
    assert data["seed"]["flow"] == "mainland" and data["seed"]["deskFlow"] == "export", data["seed"]
    page.reload(wait_until="domcontentloaded")
    dest["select_flow"](page, "mainland")
    data["notice"] = page.locator("#notice").inner_text()
    data["afterClick"] = facts_at_first_step(page)
    shot(page, prefix, "确认去向保护")
    assert "明细" in data["notice"] and "确认" in data["notice"], data
    page.reload(wait_until="domcontentloaded")
    choice = page.locator('[data-flow="export"]')
    expect(choice).to_have_attribute("aria-pressed", "true")
    after = data["afterRefresh"] = facts_at_first_step(page)
    assert after["id"] == oid and after["deskFlow"] == "export", data
    common["routes"](page)
    expect(page.locator("#headline")).to_contain_text("出口")
    assert dest["order_id"](page.url) == oid


def manual_import(page, data, prefix):
    home(page, PROCESS)
    check_lane(page, "export")
    choose(page, "import")
    action(page, "routes")
    panel = page.locator('[data-lane-workbench="import"]')
    expect(panel).to_be_visible()
    before = data["before"] = facts_at_first_step(page)
    assert before["flow"] == before["deskFlow"] == "export", before
    material, origin = "虚构批次A咖啡生豆", "越南"
    for key, value in (("material", material), ("origin", origin)):
        editor = panel.locator(f'[data-public="{key}"]')
        editor.fill(value)
        editor.press("Tab")
    page.reload(wait_until="domcontentloaded")
    expect(panel).to_be_visible()
    for key, value in (("material", material), ("origin", origin)):
        expect(panel.locator(f'[data-public="{key}"]')).to_have_value(value)
    after = data["after"] = facts_at_first_step(page)
    assert before["id"] == after["id"] and after["flow"] == after["deskFlow"] == "export", data
    assert after["material"] == material and after["origin"] == origin, data
    shot(page, prefix, "出口单核对进口料件")


def manual_existing(page, data, prefix):
    # The fixture already has imported materials, sales, a completed checklist and a quotation.
    quote["field"](page, "quoteOrdinaryDuty").fill("27000")
    quote["field"](page, "quoteOrdinaryDuty").press("Tab")
    data["before"] = facts_at_first_step(page)
    assert data["before"]["flow"] == data["before"]["deskFlow"] == "mainland", data["before"]
    assert data["before"]["quoteOrdinaryDuty"] == "27000" and data["before"]["materials"], data["before"]
    page.locator('#progress [data-step="0"]').click()
    expect(page.locator("#story")).to_have_value(data["before"]["story"])
    choose(page, "export")
    data["browsing"] = home_readings(page)
    action(page, "routes")
    panel = page.locator('[data-lane-workbench="export"]')
    expect(panel).to_be_visible()
    data["panel"] = panel.inner_text()
    shot(page, prefix, "保留原单的出口准备")
    assert facts_at_first_step(page) == data["before"]
    page.reload(wait_until="domcontentloaded")
    expect(panel).to_be_visible()
    assert facts_at_first_step(page) == data["before"]
    page.locator('#progress [data-step="0"]').click()
    expect(page.locator("#story")).to_have_value(data["before"]["story"])
    choose(page, "import")
    action(page, "routes")
    page.wait_for_url("**/routes.html?order=*")
    reveal_route_field(page, "sale")
    expect(page.locator("#sale")).to_have_value("500000")
    assert dest["order_id"](page.url) == data["before"]["id"]
    assert export_checks["facts"](page, page.url)["quoteOrdinaryDuty"] == "27000"
    data["returnedToImport"] = True


def direction_question(page, prefix, tag, *patterns):
    question = "这单建议走哪条线？"
    answer = export_checks["ask"](page, question, prefix, tag)
    assert not answer["assistantApiAttempts"], answer
    assert "没能" not in answer["text"] and "没有取得在线答复" not in answer["text"], answer
    for pattern in patterns:
        assert re.search(pattern, answer["text"]), (pattern, answer)
    return answer


def assistant_directions(page, data, prefix):
    home(page, TRANSIT)
    data["homeExport"] = direction_question(page, prefix, "首页出口助手", "出口", "内地|境外|出海|海外")
    page.locator("#story").fill(IMPORT)
    data["homeImport"] = direction_question(page, prefix, "首页进口助手", "进口", "内地|国内")
    page.locator("#story").fill(UNKNOWN)
    data["homeUndecided"] = direction_question(page, prefix, "首页未定助手", "去向.{0,8}(?:未|确认|核对|不确定|未定)")
    page.locator("#story").fill(IMPORT)
    choose(page, "export")
    action(page, "routes")
    expect(page.locator('[data-lane-workbench="export"]')).to_be_visible()
    before = facts_at_first_step(page)
    data["manualPreview"] = direction_question(page, prefix, "手选出口助手", "出口", "内地")
    after = facts_at_first_step(page)
    assert before == after and before["deskFlow"] == "mainland", (before, after)
    data["preservedOrder"] = before["id"]


def preview_export_help(page, data, prefix):
    home(page, IMPORT)
    choose(page, "export")
    action(page, "routes")
    expect(page.locator('[data-lane-workbench="export"]')).to_be_visible()
    data["before"] = facts_at_first_step(page)
    replies = data["answers"] = []
    for number, question in enumerate(("我的产品卖到海外，海南对这单有什么帮助？", export_checks["QUESTION"])):
        reply = export_checks["ask"](page, question, prefix, "出口预览帮助" + str(number+1))
        replies.append(reply)
        assert not reply["assistantApiAttempts"], reply
        for pattern in ("手选|预览|假设|如果|浏览|暂按", "内地", "进口|料件", "原产地|通关|报关|出口申报"):
            assert re.search(pattern, reply["text"]), (pattern, reply)
    data["after"] = facts_at_first_step(page)
    assert data["before"] == data["after"] and data["before"]["deskFlow"] == "mainland"


def cross_tab(page, data, prefix, preserve=False):
    quote["field"](page, "quoteCommonCost").press("Tab")
    first = facts_at_first_step(page)
    data["order"] = first["id"]
    second = page.context.new_page()
    second.on("pageerror", lambda e: data["errors"].append(str(e)))
    try:
        second.goto(BASE + "?order=" + first["id"], wait_until="domcontentloaded")
        ordinary, cost = "quoteOrdinaryDuty", "quoteCommonCost"
        expect(quote["field"](second, ordinary)).to_have_value("36000")
        quote["field"](page, ordinary).fill("27000")
        quote["field"](page, ordinary).press("Tab")
        assert facts_at_first_step(page)[ordinary] == "27000"
        data["manual"] = facts_at_first_step(page)
        shot(page, prefix, "甲手填")
        quote["field"](second, cost).fill("410000")
        quote["field"](second, cost).press("Tab")
        data["afterOtherTab"] = facts_at_first_step(second)
        expected = "27000" if preserve else "36000"
        expected_retained = "63,000 元" if preserve else "54,000 元"
        shot(second, prefix, "乙只改成本")
        assert data["afterOtherTab"][ordinary] == expected, (expected, data["afterOtherTab"])
        if preserve:
            check_quote_screen(second, data, "editedScreen", "27000", "1000", "410000", {"quoteReliefCost"})
        quote["fee"]["next_step"](second, 8)
        report = second.locator("#quickConclDoc [data-quote-outcome]").last
        expect(report).to_contain_text(expected_retained)
        expect(report).to_contain_text("89,000 元")
        data["parallelReport"] = report.inner_text()
        second.reload(wait_until="domcontentloaded")
        expect(report).to_contain_text(expected_retained)
        expect(report).to_contain_text("89,000 元")
        data["refreshedReport"] = report.inner_text()
        shot(second, prefix, "乙刷新报告")
        expect(common["main_value"](second, 7, ordinary)).to_have_value(expected)
        # Restore the original displayed amounts, then make both edits in one tab as a control.
        if preserve:
            expect(quote["field"](second, cost)).to_have_value("410000")
            expect(second.locator("[data-quote-estimates]")).not_to_contain_text("基础进口关税已按")
            quote["field"](second, ordinary).fill("36000")
            quote["field"](second, cost).fill("400000")
        quote["field"](second, ordinary).fill("27000")
        quote["field"](second, cost).fill("410000")
        quote["fee"]["next_step"](second, 8)
        expect(report).to_contain_text("63,000 元")
        expect(report).to_contain_text("89,000 元")
        data["sequentialReport"] = report.inner_text()
        shot(second, prefix, "同单对照")
        assert dest["order_id"](second.url) == first["id"]
        if preserve:
            assert data["parallelReport"] == data["refreshedReport"] == data["sequentialReport"]
            expect(common["main_value"](second, 7, ordinary)).to_have_value("27000")
            second.reload(wait_until="domcontentloaded")
            expect(quote["field"](second, ordinary)).to_have_value("27000")
            expect(quote["field"](second, cost)).to_have_value("410000")
        else:
            data["knownQuoteDifference"] = 9000
    finally:
        second.close()


CASES = {"recommendation": recommendation, "export-direct": export_journey,
         "export-processing": lambda p, d, s: export_journey(p, d, s, True), "import": import_journey,
         "boundaries": boundaries, "manual-unknown": manual_unknown, "manual-import": manual_import,
         "manual-existing": manual_existing, "assistant-directions": assistant_directions,
         "old-unanswered": old_unanswered, "preview-help": preview_export_help,
         "confirmed-destination": confirmed_destination,
         "quote-conflict-repro": cross_tab,
         "quote-conflict-preserved": lambda p, d, s: cross_tab(p, d, s, preserve=True),
         **{name: lambda p, d, s: quote_boundary(p, d, s, quote, BASE, facts_at_first_step(p)["id"])
            for name in BOUNDARY_CASES}}


def fingerprint():
    return {f.name: sha256(f.read_bytes()).hexdigest() for f in sorted(ROOT.iterdir())
            if f.is_file() and f.suffix in {".html", ".css", ".js"}}



def run_suite(isolated_page, widths, cases, proof_dir, url):
    if url != BASE or not proof_dir or set(cases) - CASES.keys():
        raise ValueError("限本机 8875，需新的证据目录及有效场景名")
    proof_dir.mkdir(parents=True, exist_ok=False)
    before = fingerprint()
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in widths:
                for case in cases:
                    errors = []
                    page = quote["fixture"](browser, BASE, width, errors) if case in {
                        "manual-existing", "quote-conflict-repro", "quote-conflict-preserved", *BOUNDARY_CASES
                    } else isolated_page(browser, width, BASE, errors)
                    page.set_default_timeout(7000)
                    prefix = proof_dir / f"{width}-{case}"
                    data = {"case": case, "width": width, "errors": errors}
                    try:
                        CASES[case](page, data, prefix)
                        assert not errors, errors
                    except Exception:
                        data["failure"] = traceback.format_exc()
                    finally:
                        prior = len(errors)
                        close_isolated_context(page.context, errors)
                        if errors[prior:]:
                            data["failure"] = data.get("failure", "") + "\n".join(errors[prior:])
                        if "failure" in data:
                            failures.append(f"{width} {case}: {data['failure']}")
                            print("FAIL", failures[-1], flush=True)
                        else:
                            data["result"] = "已复现遗留缺陷" if case == "quote-conflict-repro" else "通过"
                            print("REPRODUCED" if case == "quote-conflict-repro" else "PASS", width, case, flush=True)
                        prefix.with_suffix(".json").write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
        finally:
            browser.close()
    after = fingerprint()
    (proof_dir / "源码和结果.json").write_text(json.dumps(
        {"before": before, "after": after, "errors": failures}, ensure_ascii=False, indent=2), "utf-8")
    if before != after:
        raise AssertionError("验收期间产品文件发生变化，须重跑。")
    if failures:
        raise AssertionError("\n".join(failures))
