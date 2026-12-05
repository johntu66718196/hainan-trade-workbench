"""Exercise the eligibility answer before and after local batch amounts are entered.

Default mode uses the version's public-data researcher without a model key. With
--live, only the first public steel inquiry goes to the live model. All other
browser contexts use its captured response or the local public-data researcher.
"""
import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import draft_service


STEEL = "我们是河北一家钢结构厂，从海外进口钢材，考虑在海南加工成钢结构，再卖到内地，能免多少关税？"
REPACK = "我们在河北做钢结构，将进口成品钢梁运到海南，仅换包装和贴标签，再销往内地，能不能免关税？"
COFFEE = "我们从国外进口咖啡生豆，在海南烘焙、研磨后加工成咖啡粉，销售到内地，能否免关税？"
NOTE = "进口热轧钢板，进岛后按图钻孔和焊接，再交付钢构件。"
KEY = "hainan_trade_desk_v16"


def current_order(page):
    return page.evaluate("""key => {
      const book=JSON.parse(localStorage.getItem(key));
      return book.orders.find(o=>o.id===book.active);
    }""", KEY)


def open_review(section):
    review=section.locator("details.home-fact-check")
    if not review.evaluate("el=>el.open"):
        review.locator("summary").click()


def write_report(proof, name, report):
    if proof:
        (proof / name).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")


def inquiry(browser, base, question, *, live=False, replay=None, mobile=False):
    viewport = {"width": 390, "height": 844} if mobile else {"width": 1440, "height": 940}
    page = browser.new_page(locale="zh-CN", viewport=viewport)
    errors, posts, drafts = [], [], []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("request", lambda req: posts.append(req.post_data or "") if req.method == "POST" else None)

    def answer(route):
        drafts.append(route.request.post_data_json)
        if live:
            if len(drafts) == 1:
                route.continue_()
            else:
                route.fulfill(status=409, json={"error": "重复研究请求"})
        elif replay is not None:
            route.fulfill(json=replay)
        else:
            source = draft_service.public_input(drafts[-1])
            route.fulfill(json=draft_service.draft(None, source))

    page.route("**/api/draft", answer)
    page.goto(base + "desk.html#home")
    page.locator("#homeScenario").fill(question)
    page.locator('input[name="homeCompare"][value="mainland"]').check()
    with page.expect_response(lambda r: r.url == base + "api/draft", timeout=180000) as event:
        page.locator("#homeInquiry button[type=submit]").click()
    data = event.value.json()
    assert data.get("ok") and (not live or data.get("mode") in ("partial", "live")), data.get("mode")
    section = page.locator("#homeAnswer")
    expect(section.locator("[data-decision-evidence]")).to_be_visible(timeout=15000)
    expect(section.locator("[data-home-status]")).to_have_attribute("data-state",re.compile("live|partial|offline"))
    assert page.url == base + "desk.html#home" and len(drafts) == 1
    return page, section, data, posts, errors


def evidence_links(section):
    urls = section.locator('a[href^="https://"]').evaluate_all("els => els.map(e => e.href)")
    return list(dict.fromkeys(u for u in urls if (urlsplit(u).hostname or "").endswith(".gov.cn")))


def steel_tests(browser, base, live, proof):
    page, section, data, posts, errors = inquiry(browser, base, STEEL, live=live)
    evidence = section.locator("[data-decision-evidence]")
    optional = section.locator("details[data-optional-trial]")
    fields = lambda key: section.locator(f'[data-duty-field="{key}"]')
    assert not optional.evaluate("n=>n.open")
    expect(fields("paid")).not_to_be_visible()
    text = evidence.inner_text()
    assert "钢材" in text and "钢结构" in text, text
    assert re.search("工序|焊接|切割|组装|加工|制造|工艺", text), text
    assert re.search("查|待|未|核|缺|无法|不足|如果|假设", text), text
    assert "57,000" not in section.inner_text()
    urls = evidence_links(section)
    assert urls, "没有可打开的官方来源"
    if proof:
        page.screenshot(path=proof / "钢结构-无金额首页.png")
    optional.locator("summary").click()
    section.locator("[data-duty-mode]").select_option("paid")
    fields("paid").fill("60000")
    expect(fields("extra")).to_have_value("")
    expect(fields("base")).to_have_value("")
    branches = section.locator("[data-case-outcomes]")
    fields("extra").fill("3000")
    expect(branches).to_be_visible()
    expect(branches).to_contain_text(re.compile(r"57[,，]?000"))
    detail = branches.inner_text()
    assert re.search(r"多花\s*3[,，]?000|多支出\s*3[,，]?000|增加\s*3[,，]?000|亏\s*3[,，]?000", detail), detail
    assert re.search("若|假设|如果|条件|情景", detail), detail
    assert re.search("持平|打平|抵消|反转|覆盖|盈亏|划算", detail), detail
    assert not re.search(r"成本(?:下降|降低|降幅|增加)\s*\d+(?:\.\d+)?%",detail)
    if proof:
        branches.scroll_into_view_if_needed()
        page.screenshot(path=proof / "钢结构-关税正反情景.png")
    fields("extra").fill("")
    assert "57,000" not in branches.inner_text()
    assert not re.search(r"(?:整批净省|净省|整批节省)\s*60[,，]?000",branches.inner_text())
    fields("extra").fill("3000")
    open_review(section)
    section.locator('[data-quick-fact="process"]').select_option("otherProduction")
    section.locator("[data-public-detail]").fill(NOTE)
    order_id=current_order(page)["id"]
    requests=[]
    def local_followup(route):
        packet=route.request.post_data_json
        requests.append(packet)
        route.fulfill(json=draft_service.draft(None,draft_service.public_input(packet)))
    page.route("**/api/draft",local_followup)
    with page.expect_response(lambda r:r.url==base+"api/draft"):
        section.locator("[data-public-detail-form] button[type=submit]").click()
    expect(section.locator("[data-home-status]")).to_have_attribute("data-state",re.compile("offline|partial|live"))
    assert len(requests)==1
    assert requests[0]["scenario"]==unicodedata.normalize("NFKC",STEEL),requests[0]
    assert "钻孔" in requests[0]["spec"] and "焊接" in requests[0]["spec"]
    expect(branches).to_contain_text("57,000")
    page.reload()
    expect(section.locator("[data-case-outcomes]")).to_contain_text("57,000")
    open_review(section)
    expect(section.locator("[data-public-detail]")).to_have_value(re.compile("钻孔.*焊接"))
    assert current_order(page)["id"]==order_id
    assert current_order(page)["draftComposer"]["dutyTrial"]["extra"]=="3000"
    section.locator('[data-quick-fact="process"]').select_option("no")
    expect(section.locator("[data-case-outcomes]")).not_to_contain_text(re.compile(r"57[,，]?000"))
    expect(section).to_contain_text(re.compile("微小|换包装|贴标"))
    excluded=section.locator("[data-decision-evidence]").inner_text()
    assert re.search("不适用|不符|无法|不能|排除|不予|应税",excluded),excluded
    page.reload()
    expect(section.locator("[data-case-outcomes]")).not_to_contain_text(re.compile(r"57[,，]?000"))
    assert len(posts) == 2 and all(val not in body for body in posts for val in ("60000", "3000")),posts
    assert not errors, errors
    page.close()

    small, section, _, _, errors = inquiry(browser, base, STEEL, replay=data, mobile=True)
    expect(section.locator("[data-decision-evidence]")).to_be_visible()
    assert not section.locator("details[data-optional-trial]").evaluate("n=>n.open")
    assert small.evaluate("document.documentElement.scrollWidth") <= 390
    assert not errors, errors
    if proof:
        small.screenshot(path=proof / "钢结构-手机首页.png")
    open_review(section)
    section.locator('[data-quick-fact="importRegime"]').select_option("domesticOnly")
    expect(section).to_contain_text(re.compile("0 元|零关税收益|没有.*关税"))
    assert not section.locator("[data-duty-field=paid]").is_visible()
    small.close()
    return {"question":STEEL,"sourceMode":data.get("mode"),"sources":urls,"publicEvidence":text,"outcomes":detail,
            "confirmedMinorProcessing":excluded,"domesticOnlyHasNoExemptionSaving":True,
            "privateCostRequests":0,"onePublicInquiry":True,"localFollowupPreservedOrder":True,"mobileWidth":390}


def other_cases(browser,base):
    result = {}
    for scenario, word in ((COFFEE,"咖啡"), (REPACK,"包装")):
        page, section, _, _, errors = inquiry(browser,base,scenario)
        evidence=section.locator("[data-decision-evidence]").inner_text()
        assert word in evidence, evidence
        if scenario == COFFEE:
            assert "钢结构" not in evidence, evidence
        else:
            headline=section.locator(".draft-verdict h3").first.inner_text()
            assert re.search("不能|不适用|不符|不予|无法|不享|排除", headline+" "+evidence), (headline,evidence)
            assert not section.locator("[data-duty-field=paid]").is_visible()
        assert not errors, errors
        result[scenario]=evidence
        page.close()
    return result


def previous_order(browser,base,fixture):
    book=json.loads(fixture.read_text("utf-8"))
    old=next(o for o in book["orders"] if o["id"]==book["active"])
    assert "productionDecision" not in old["orderDraft"]
    ctx=browser.new_context(locale="zh-CN")
    ctx.add_init_script(f"if (!localStorage.getItem({json.dumps(KEY)})) localStorage.setItem({json.dumps(KEY)},{json.dumps(json.dumps(book))})")
    page=ctx.new_page()
    posts=[]
    page.on("request",lambda req:posts.append((urlsplit(req.url).path,req.post_data or "")) if req.method=="POST" else None)
    page.route("**/api/draft",lambda route:route.abort())
    with page.expect_response(lambda r:r.url==base+"api/policies/production-decision") as result:
        page.goto(base+"desk.html#home")
    assert result.value.json()["ok"]
    page.wait_for_function("""key => {
      const b=JSON.parse(localStorage.getItem(key));
      return b.orders.find(x=>x.id===b.active)?.orderDraft?.productionDecision?.product==='钢结构';
    }""",arg=KEY)
    expect(page.locator("#homeAnswer [data-case-outcomes]")).to_contain_text("57,000")
    page.reload()
    expect(page.locator("#homeAnswer [data-decision-evidence]")).to_contain_text("钢材")
    current=current_order(page)
    assert current["id"]==old["id"] and current["draftComposer"]["dutyTrial"]==old["draftComposer"]["dutyTrial"]
    assert len(posts)==1 and posts[0][0].endswith("/api/policies/production-decision"),posts
    assert not any(x in posts[0][1] for x in ("3000","60000")),posts
    ctx.close()
    return {"access":"free-policy-endpoint","publicPolicyPosts":1,"modelRequests":0,"amountsAndOrderRetained":True}


def run(base, live, proof, previous):
    if proof:
        proof.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",headless=True)
        result=steel_tests(browser,base,live,proof)
        result["secondaryLocalCases"]=other_cases(browser,base)
        if previous:
            result["previousOrder"]=previous_order(browser,base,previous)
        browser.close()
    write_report(proof,"钢结构决策验收.json",result)
    print(json.dumps({"sourceMode":result["sourceMode"],"privateCostRequests":0,"secondaryCases":len(result["secondaryLocalCases"])},ensure_ascii=False))


if __name__=="__main__":
    opts=argparse.ArgumentParser(description=__doc__)
    opts.add_argument("--url",required=True)
    opts.add_argument("--live",action="store_true")
    opts.add_argument("--proof-dir",type=Path)
    opts.add_argument("--legacy-book",type=Path,help="V1.6.4 钢结构原单的本地验收副本")
    args=opts.parse_args()
    run(args.url.rstrip("/")+"/",args.live,args.proof_dir,args.legacy_book)
