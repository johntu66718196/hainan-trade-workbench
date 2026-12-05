"""Exercise the supplier's first screen and editable route estimate in real Chrome."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


WATER = "sz-hw20326069"


def picture(page, folder, name, width):
    if folder:
        page.screenshot(path=folder / f"{name}-{width}.jpg",type="jpeg",quality=84,scale="css")


def check(browser,base,width,height,folder):
    page=browser.new_page(viewport={"width":width,"height":height},is_mobile=width<=390,has_touch=width<=390,locale="zh-CN")
    page.set_default_timeout(7000)
    try:
        page.goto(base)
        feature=page.locator(".lead-featured")
        trigger=feature.get_by_role("link", name="比较路线")
        expect(feature.locator(".lead-buyer")).to_contain_text("深圳市水务")
        expect(trigger).to_have_count(1)
        expect(feature).not_to_contain_text("海外部件仓")
        expect(feature).not_to_contain_text("预计节省")
        expect(feature).to_contain_text("97,617 元")
        secondary=page.locator(".lead-card-secondary").filter(has_text="巧克力")
        expect(secondary).to_contain_text("323,986 元")
        prices=page.locator(".lead-board .lead-sum").evaluate_all(
            "els=>els.map(e=>[getComputedStyle(e).color,getComputedStyle(e).fontSize])")
        assert len(prices)>=2 and all(style==prices[0] for style in prices),prices
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
        own_story="我准备在海南组装水泵配件，卖到广东。"
        page.locator("#story").fill(own_story)
        picture(page,folder,"首页招标",width)
        trigger.click()
        expect(page.locator("#origin")).to_have_text("海外部件仓")
        expect(page.locator("#via")).to_have_text("海南中转仓")
        expect(page.locator("#result")).to_contain_text("总共预计节省 5,000 元")
        expect(page.locator("#conditions")).to_contain_text("3,000")
        expect(page.locator(".sailing")).to_have_count(2)
        expect(page.locator("#notice")).to_have_attribute("href","https://cg.sz-water.com.cn/hfcggg/95659.jhtml")
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
        page.emulate_media(reduced_motion="reduce")
        assert page.locator(".liftoff").evaluate("e=>getComputedStyle(e).animationName")=="none"
        picture(page,folder,"路线比较",width)
        page.locator("#math summary").click()
        page.locator("#allow-duty").uncheck()
        expect(page.locator("#result")).to_contain_text("总共预计节省 2,000 元")
        page.locator("#back-link").click()
        expect(page.locator("#story")).to_have_value(own_story)
        secondary.get_by_role("link",name="比较路线").click()
        expect(page.locator("#origin")).to_have_text("海外部件仓")
        expect(page.locator("#result")).to_contain_text("总共预计节省 2,400 元")
        page.locator("#next").click()
        expect(page.locator("#story")).to_be_visible()
        assert "台州" in page.locator("#story").input_value()
        expect(page.locator("#story")).to_be_focused()
        return {"viewport":[width,height],"scenarioTotal":5000,"withoutRelief":2000,"projectHandoff":"台州"}
    finally:
        page.close()


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8878/")
    parser.add_argument("--proof-dir",type=Path)
    args=parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(channel="chrome")
        try:
            results=[check(browser,args.url,width,height,args.proof_dir) for width,height in [(320,568),(360,740),(390,844),(1440,900)]]
        finally:
            browser.close()
    print(json.dumps(results,ensure_ascii=False))
    if args.proof_dir:
        (args.proof_dir/"路线交互验收.json").write_text(json.dumps(results,indent=2,ensure_ascii=False),"utf-8")
