"""Run independent, public-information-only inquiries through the customer voyage."""
import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


CASES = {
    "珍珠": ("海南海润珍珠股份有限公司", "珍珠饰品",
           "我们是海南海润珍珠股份有限公司，计划进口日本海水珍珠，在三亚制作珍珠饰品后销往广州。我们以前有没有享惠案例？这票也可以吗？"),
    "水产": ("海南勤富食品股份有限公司", "调味鱼片",
           "我们是海南勤富食品股份有限公司，打算进口冷冻鱼，在海南加工成调味鱼片，卖到深圳。是否享受加工增值免进口关税？"),
    "简称": ("南岸珍珠工坊", "珍珠饰品",
           "大家叫我们南岸珍珠工坊，要在海南用进口珍珠制作珍珠饰品，销往广州。公司工商名称和备案情况还不清楚。能享受免进口关税吗？"),
    "造纸": ("海南金海浆纸业有限公司", "双面铜版纸",
           "我们是海南金海浆纸业有限公司，想进口木浆，在海南加工成双面铜版纸，卖到杭州。我们是经核准出口商，这票内销能用加工增值优惠吗？"),
}


def check(browser, url, case, proof):
    name, product, story = CASES[case]
    page = browser.new_page(locale="zh-CN", viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
    evidence={"url": url, "story": story, "checkedAt": datetime.now(timezone.utc).isoformat()}
    try:
        page.goto(url)
        if not page.locator("#story").is_visible():
            page.locator('a[href*="journey=1"]').first.click()
        page.locator("#story").fill(story)
        with page.expect_response(lambda response: response.url.endswith("/api/draft"), timeout=165000) as pending:
            page.locator("#story").press("Enter")
        response=pending.value
        assert response.ok, response.status
        draft=response.json()
        evidence.update(http=response.status, request=response.request.post_data_json, draft=draft)
        assert draft["subject"]["company"]==name and draft["subject"]["product"]==product, draft["subject"]
        status=draft["evidenceStatus"]
        box=page.locator("#company-research")
        expect(box).to_contain_text(status["companyMessage"], timeout=12000)
        if box.locator("summary").count():
            box.locator("summary").click()
        facts=draft["publicFindings"]
        kinds={f.get("kind") for f in facts}
        if case=="珍珠":
            assert kinds & {"past_shipment","past_admission"}, "缺少已公开历史享惠或主体资格"
        elif case=="水产":
            assert status["companyLiveItems"] and facts, "缺少企业或产品公开记录"
        elif case=="造纸":
            assert status["companyLiveItems"], "未找到企业公开来源"
            assert all(not f.get("kind","").startswith("past_") or "加工增值" in f["headline"] for f in facts)
        else:
            assert not facts and not status["companyLiveItems"], "行业新闻被归给待识别的企业"
        if facts:
            urls=box.locator("a").evaluate_all("(links) => links.map(a=>a.href)")
            sources={s["id"]:s for s in draft["sources"]}
            for f in facts:
                if f.get("kind"):
                    assert any(sources[sid]["url"] in urls for sid in f["sourceIds"])
        assert next(r for r in draft["assessments"] if r["path"]=="receipt").get("suggestedValue") not in ("submitted","confirmed")
        evidence["ui"]=box.inner_text()
        page.locator('[data-companion-toggle]').click()
        page.locator("#companion-question").fill("我们公司以前享惠过吗？")
        page.locator("#companion-question").press("Enter")
        expect(page.locator(".companion-answer").last).to_contain_text(status["companyMessage"])
        evidence["assistant"]=page.locator(".companion-answer").last.inner_text()
        print(case, status["companyMessage"], flush=True)
    finally:
        if proof:
            proof.mkdir(parents=True,exist_ok=True)
            (proof/(case+".json")).write_text(json.dumps(evidence,ensure_ascii=False,indent=2),encoding="utf-8")
            page.screenshot(path=proof/(case+".png"))
        page.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",required=True)
    parser.add_argument("--case",choices=CASES)
    parser.add_argument("--proof-dir",type=Path)
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        for case in [args.case] if args.case else CASES:
            check(browser,args.url,case,args.proof_dir)
        browser.close()
