"""Check the per-source review is loaded on demand and bound to the exact active revision."""
import runpy
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def check(browser, base):
    page=browser.new_page(locale="zh-CN")
    digest, old="a"*64, "b"*64
    item=dict(ref="abc",sourceId="tariff",sourceDigest=digest,title="诊断仪",code="9027",detail="目录原文",
              kind="税则",url="https://www.mof.gov.cn/")
    source=dict(id="tariff",digest=digest)
    search={"ok":True,"items":[item],"catalog":{"sources":[source]}}
    review=dict(sourceId="tariff",digest=digest,current=True,stored=True,nextStep="比对用途与目录脚注。",
                reviewedAt="2026-12-04T11:00:00Z",receipt={'id':'example-source-receipt'})
    results={"ok":True,"sources":[source],"currentReviews":[
        dict(review,reviewedAt="2026-12-03T11:00:00Z",nextStep="旧的同版本建议"),
        dict(review,sourceId="licence-import",nextStep="其他来源"),
        dict(review,digest=old,nextStep="其他版本"),
        dict(review,current=False,nextStep="历史复核"),review]}
    calls=[]
    page.route("**/api/trade/search?**",lambda route:route.fulfill(json=search))
    def read(route):
        calls.append((route.request.method,route.request.post_data))
        route.fulfill(json=results)
    page.route("**/api/evolution",read)
    page.route("**/api/draft",lambda route:route.fulfill(status=503,json={"ok":False}))
    page.goto(base+"?trade=1",wait_until="domcontentloaded")
    box=page.locator("[data-trade-lookup]");q=box.get_by_role("searchbox")
    q.fill("诊断仪")
    q.press("Enter")
    row=box.locator("[data-trade-results] > details").first
    expect(row).to_be_visible()
    assert not calls
    row.locator("summary").first.click()
    review_link=row.locator('summary').filter(has_text='全目录复核记录')
    expect(review_link).to_be_visible()
    expect(row.get_by_text("比对用途与目录脚注。",exact=True)).not_to_be_visible()
    review_link.click()
    expect(row.get_by_text("比对用途与目录脚注。",exact=True)).to_be_visible()
    expect(row).to_contain_text('2026-12-04')
    for absent in ["其他来源","其他版本","历史复核","旧的同版本建议"]:
        expect(row).not_to_contain_text(absent)
    assert calls==[("GET",None)]
    for mismatch in ["source","digest","review-flag","unstored","missing"]:
        row.locator("summary").first.click()
        results["currentReviews"]=[review]
        results["sources"]=[source]
        if mismatch=="source": results["currentReviews"]=[dict(review,sourceId="provisional")]
        if mismatch=="digest": results["sources"]=[dict(source,digest=old)]
        if mismatch=="review-flag":results["currentReviews"]=[dict(review,current=False)]
        if mismatch=="unstored":results["currentReviews"]=[dict(review,stored=False)]
        if mismatch=="missing":results["currentReviews"]=[]
        with page.expect_response(lambda response:response.url.endswith("/api/evolution")):
            row.locator("summary").first.click()
        expect(row).not_to_contain_text("全目录复核记录")
        expect(row.get_by_role("link",name="查看官方原文")).to_be_visible()
        expect(row.get_by_role("button",name="请关税小助手解读")).to_be_enabled()
    page.close()


if __name__=="__main__":
    site=runpy.run_path(str(Path(__file__).with_name("test-harness-coach.py")))["local_site"]
    with site() as base,sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        check(browser,base)
        browser.close()
    print("PASS revision-bound, read-only, on-demand AI advice with original evidence preserved.")
