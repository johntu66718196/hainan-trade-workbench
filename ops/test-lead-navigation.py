"""Check the purchasing list, notice, enquiry and a returning visitor's old quote in Chrome."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright


WATER = "sz-hw20326069"


def enter_company(page, quoted_revenue):
    story=page.locator('#story')
    expect(story).to_be_focused()
    story.press('Enter')
    expect(page.locator('[data-proc-company-field="revenue"]')).to_have_value(quoted_revenue)
    page.locator('#controls [data-action="next"]').click()


def phones(panel):
    links = panel.locator('a[href^="tel:"]')
    expect(links.first).to_be_visible()
    targets = links.evaluate_all("links => links.map(a => a.getAttribute('href'))")
    for target in targets:
        assert re.fullmatch(r"tel:\+?[\d() .-]{6,25}(?:;ext=\d+)?", target), target
    return sorted(set(targets))


def picture(page, folder, name, width):
    if folder:
        page.screenshot(path=folder / f"{name}-{width}.jpg", type="jpeg", quality=80, scale="css")


def check_bid_limit(browser,base,width,height,folder):
    page=browser.new_page(viewport={"width":width,"height":height},is_mobile=width<500,locale="zh-CN")
    try:
        page.goto(base)
        page.locator(".lead-board [data-lead-all]").click()
        dialog=page.locator("#lead-dialog[open]")
        dialog.locator("[data-lead-filter]").fill("口内扫描仪")
        dialog.locator('[data-lead-detail="bj-lxyy-20261203-04"]').click()
        dialog.locator("[data-lead-quote]").click()
        for key, value in {"revenue":"800000","cost":"440000","freight":"8000"}.items():
            dialog.locator(f'[data-quick-quote="{key}"]').fill(value)
        warning=dialog.locator(".bid-ceiling-message")
        expect(warning).to_have_attribute("data-state","over")
        expect(warning).to_contain_text("14 万元")
        expect(dialog.locator("output")).to_contain_text("352,000 元")
        dialog.locator("output").evaluate("e => e.scrollIntoView({block:'center',behavior:'instant'})")
        picture(page,folder,"限价与预计毛利",width)
        dialog.locator('[data-quick-quote="bidScope"]').select_option("partial")
        expect(warning).to_be_hidden()
        dialog.locator('[data-quick-quote="bidScope"]').select_option("whole")
        expect(warning).to_be_visible()
        dialog.locator("[data-lead-use]").click()
        enter_company(page,"800000")
        panel=page.locator(".procurement-note")
        panel.locator(":scope > summary").click()
        panel.get_by_text("算运费上限和整批毛利",exact=True).click()
        expect(panel.locator(".bid-ceiling-message")).to_contain_text("14 万元")
        expect(panel.locator(".proc-result")).to_contain_text("352,000 元")
        panel.locator('[data-proc="revenue"]').fill("650000")
        expect(panel.locator(".bid-ceiling-message")).to_have_attribute("data-state","under")
        expect(panel.locator(".bid-ceiling-message")).to_contain_text("核对税费、运输和安装")
        panel.locator('[data-proc="bidScope"]').select_option("partial")
        expect(panel.locator(".bid-ceiling-message")).to_be_hidden()
        # Older saved notices had the same published budget cell but no machine-readable package scope.
        page.add_init_script("""(() => {
          function downgrade(slot) {
            if(!slot?.procurement)return;
            const record=JSON.parse(slot.procurement);
            delete record.lead.budget.kind; delete record.lead.budget.scope; delete record.lead.budget.currency;
            record.quote.revenue='800000'; record.quote.bidScope='whole';
            slot.procurement=JSON.stringify(record);
          }
          for(const key of ['hainan-trade-voyage-v20','hainan_trade_desk_v16']) {
            const saved=JSON.parse(localStorage.getItem(key));
            if(!saved)continue;
            if(saved.orders) saved.orders.forEach(o=>downgrade(o.voyage)); else downgrade(saved);
            localStorage.setItem(key,JSON.stringify(saved));
          }
        })()""")
        page.reload()
        panel.locator(":scope > summary").click()
        panel.get_by_text("算运费上限和整批毛利",exact=True).click()
        expect(panel.locator(".bid-ceiling-message")).to_contain_text("14 万元")
        return True
    finally:
        page.close()


def run(browser, base, width, height, folder):
    context = browser.new_context(viewport={"width": width, "height": height},
                                  is_mobile=width < 500, has_touch=width < 500,
                                  locale="zh-CN", reduced_motion="reduce")
    try:
        page = context.new_page()
        page.add_init_script("""window.addEventListener('hainan:ask-procurement', event => {
          event.stopImmediatePropagation();
          window.testAsked = {...event.detail, project:HainanLeads.currentProject(), quote:HainanLeads.quoteFor(event.detail.leadId)};
        }, true);""")
        page.goto(base)
        board = page.locator(".lead-board")
        all_button = board.get_by_role("button", name=re.compile("查看全部招标"))
        expect(all_button).to_be_visible()
        assert page.evaluate("HainanLeads.currentProject()") is None
        heading = board.locator("h2").bounding_box()
        action = all_button.bounding_box()
        assert action["height"] >= 44 and abs(heading["y"] - action["y"]) < 50, (heading, action)
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        if width < 500:
            board.evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
        picture(page, folder, "首页招标入口", width)
        all_button.focus()
        all_button.press("Enter")
        dialog = page.locator("#lead-dialog[open]")
        search = dialog.locator("[data-lead-filter]")
        rows = dialog.locator(".lead-index-item")
        expect(search).to_be_visible()
        assert rows.count() > 2
        assert page.evaluate("HainanLeads.currentProject()") is None
        expect(dialog.locator(".lead-sourcing, .lead-quotes")).to_have_count(0)
        picture(page, folder, "全部招标", width)
        search.fill("没有这一项-73629")
        expect(rows).to_have_count(0)
        search.fill("水下")
        expect(rows).to_have_count(1)
        detail = rows.locator(f'[data-lead-detail="{WATER}"]')
        expect(detail).to_have_accessible_name(re.compile("深圳水务"))
        rows.get_by_role("button",name=re.compile("深圳水务")).click()
        expect(dialog.locator(".lead-detail")).to_have_count(1)
        assert page.evaluate("HainanLeads.currentProject()") == WATER
        article = dialog.locator(f"#lead-{WATER}")
        expect(article).to_contain_text("深圳水务")
        expect(article.locator(".lead-quotes")).to_be_visible()
        expect(article.locator(".lead-sourcing")).to_have_count(0)
        picture(page, folder, "单条招标", width)
        dialog.locator("[data-lead-back]").click()
        expect(search).to_have_value("水下")
        assert page.evaluate("HainanLeads.currentProject()") is None
        expect(detail).to_be_focused()
        search.fill("")
        last = rows.last.locator("[data-lead-detail]")
        last.evaluate("e => e.scrollIntoView({block:'center', behavior:'instant'})")
        last.focus()
        scroller = dialog.locator(".lead-scroll")
        offset = scroller.evaluate("e=>e.scrollTop")
        assert offset > 50, "List must actually scroll to exercise restoration"
        last.press("Enter")
        dialog.locator("[data-lead-back]").press("Enter")
        expect(last).to_be_focused()
        restored = scroller.evaluate("e=>e.scrollTop")
        assert abs(restored - offset) <= 3, (offset, restored)
        page.keyboard.press("Escape")
        expect(all_button).to_be_focused()
        card = board.locator(".lead-card").filter(has=page.locator(f'[data-lead-supply="{WATER}"]'))
        card.locator("[data-lead-detail]").click()
        expect(dialog.locator(".lead-detail")).to_have_count(1)
        expect(dialog.locator("[data-lead-back]")).to_have_count(0)
        page.keyboard.press("Escape")
        card.locator("[data-lead-supply]").click()
        expect(dialog.locator(".lead-sourcing")).to_have_count(1)
        expect(dialog.locator(".lead-quotes, .lead-index-item")).to_have_count(0)
        supply = dialog.locator(".lead-sourcing")
        expect(supply.locator("select")).to_be_visible()
        supply.locator("select").select_option("freight")
        assert "请货代" in supply.locator("textarea").input_value()
        assert page.evaluate("HainanLeads.currentProject()") == WATER
        current_phones = phones(supply)
        brand_number = phones(supply.locator('li:has(a[href*="grundfos.com/sg/contact"])'))
        route_number = phones(supply.locator('li:has(a[href*="jdxq.haikou.gov.cn"])'))
        help_number = phones(supply.get_by_role("region",name="平台提供的物流咨询"))
        picture(page, folder, "厂家与物流", width)
        dialog.locator("[data-lead-quote]").click()
        quote_inputs={"revenue":"105000","cost":"80000","freight":"4000"}
        for key, amount in quote_inputs.items():
            field = dialog.locator(f'[data-quick-quote="{key}"]')
            expect(field).to_have_value("")
            field.fill(amount)
        expect(dialog.locator("output")).to_have_text("这单预计毛利 21,000 元")
        assert page.evaluate("HainanLeads.currentProject()") == WATER
        picture(page,folder,"毛利试算",width)
        dialog.locator("[data-ask-procurement]").click()
        expect(dialog).to_have_count(0)
        asked=page.evaluate("testAsked")
        assert asked["leadId"] == WATER and asked["project"] is None and asked["quote"] == quote_inputs, asked
        assert "毛利" in asked["question"]
        other=board.locator(".lead-card-secondary").first
        other.locator(".lead-secondary-more summary").click()
        other.locator('[data-lead-quote]').click()
        for key in quote_inputs:
            expect(dialog.locator(f'[data-quick-quote="{key}"]')).to_have_value("")
        page.keyboard.press("Escape")
        card.locator("[data-lead-quote]").click()
        for key, amount in quote_inputs.items():
            expect(dialog.locator(f'[data-quick-quote="{key}"]')).to_have_value(amount)
        dialog.locator("[data-lead-use]").click()
        enter_company(page,"105000")
        panel = page.locator(".procurement-note")
        panel.locator(":scope > summary").click()
        panel.get_by_text("找厂家和货代询价", exact=True).click()
        panel.locator('[data-proc="destination"]').fill("旧稿交付地")
        panel.get_by_text("算运费上限和整批毛利", exact=True).click()
        for key, amount in quote_inputs.items():
            expect(panel.locator(f'[data-proc="{key}"]')).to_have_value(amount)
        panel.locator('[data-proc="revenue"]').fill("108001")
        # The older water-equipment draft held two public source URLs and the buyer's own entries.
        # Re-create that saved format before the app restores the next visit.
        page.add_init_script("""(() => {
          function downgrade(record) {
            if (!record?.procurement) return;
            const old=JSON.parse(record.procurement);
            const supply=(old.lead.supply||[]).filter(s=>s.url.includes('grundfos.com/sg/contact')||s.url.includes('jdxq.haikou.gov.cn'));
            old.lead.supply=supply.map(({name,url,note,kind})=>({name,url:url.replace('/sg/contact/where-to-buy','/sg/contact'),note,kind}));
            delete old.lead.contacts;
            record.procurement=JSON.stringify(old);
          }
          const progress='hainan-trade-voyage-v20',orders='hainan_trade_desk_v16';
          const draft=JSON.parse(localStorage.getItem(progress));
          downgrade(draft);localStorage.setItem(progress,JSON.stringify(draft));
          const book=JSON.parse(localStorage.getItem(orders));
          for(const order of book.orders) downgrade(order.voyage);
          localStorage.setItem(orders,JSON.stringify(book));
        })()""")
        page.reload()
        panel.locator(":scope > summary").click()
        panel.get_by_text("找厂家和货代询价", exact=True).click()
        expect(panel.locator('[data-proc="destination"]')).to_have_value("旧稿交付地")
        assert "旧稿交付地" in panel.locator("textarea[readonly]").input_value()
        retained = phones(panel)
        expected = set(brand_number + route_number + help_number)
        assert set(retained) == expected, {"saved": retained, "existingSources": sorted(expected)}
        panel.get_by_text("算运费上限和整批毛利", exact=True).click()
        expect(panel.locator('[data-proc="revenue"]')).to_have_value("108001")
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        own=browser.new_page(viewport={"width":width,"height":height},is_mobile=width < 500,has_touch=width < 500,locale="zh-CN")
        own.goto(base)
        if width < 500:
            own.locator('.lead-own-shortcut').click()
        own.locator("#story").fill("我有一批医用泵零件，在海南组装后卖到广东。")
        own.get_by_role("button",name="测算这笔业务 →").click()
        own.get_by_role("button",name="用我自己的订单问价、算毛利").click()
        own_form=own.locator(".procurement-note")
        expect(own_form.locator('[data-proc="revenue"]')).to_be_focused()
        expect(own_form.locator('[data-proc="cost"]')).to_have_value("")
        assert own.evaluate("HainanLeads.currentProject()") is None
        own.close()
        return {"samePackageBidLimit":check_bid_limit(browser,base,width,height,folder),"ownOrderWithoutTaxForm":True,"isolatedProjectQuotes":True,"askFromQuote":True,"transferredQuote":True,"viewport": [width,height], "listScroll":offset, "restoredScroll":restored,
                "contactLinks":len(current_phones), "oldQuoteRetained":True}
    finally:
        context.close()


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url",default="http://127.0.0.1:8878/")
    parser.add_argument("--proof-dir",type=Path)
    args=parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        try:
            result=[run(browser,args.url,width,height,args.proof_dir) for width,height in [(1440,900),(390,844)]]
        finally:
            browser.close()
    print(json.dumps(result,ensure_ascii=False))
    if args.proof_dir:
        (args.proof_dir/"入口回归.json").write_text(json.dumps(result,indent=2,ensure_ascii=False),"utf-8")
