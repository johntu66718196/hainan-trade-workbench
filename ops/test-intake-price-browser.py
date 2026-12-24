"""首页原话里的成交价、一般售价和待确认价格，在逐项与直接比较之间保留口径。"""
from argparse import ArgumentParser
from pathlib import Path
import runpy
from playwright.sync_api import expect

import intake_browser as ui

sale = runpy.run_path(str(Path(__file__).with_name("test-sale-source-boundaries-browser.py")))
BASE = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。进口料件6.96万元，境内采购2万元，"
AGREED = BASE+"内销成交价12万元。"


def journey(page, data, prefix, tail, basis, price):
    ui.home(page, BASE+tail)
    page.locator("#story").press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    for step in [2,3,4]:
        ui.action(page,"next")
        expect(page.locator("body")).to_have_attribute("data-page",str(step))
    oid=data["id"]=ui.dest["order_id"](page.url)
    first=data["first"]=sale["facts"](page,oid)
    ui.shot(page,prefix,"原话带入")
    assert first["basis"]==basis and first["sale"]==price,first
    assert first["deskSale"]==(price if basis=="agreed" else ""),first
    expect(page.locator("[data-sale-basis]")).to_have_value(basis)
    expect(sale["price"](page)).to_have_value(price)
    if basis!="agreed":
        return
    page.locator("[data-sale-basis]").select_option("target")
    expect(sale["price"](page)).to_have_value("")
    sale["fill"](sale["price"](page),"125000")
    page.locator("[data-sale-basis]").select_option("agreed")
    expect(sale["price"](page)).to_have_value("120000")
    ui.action(page,"next")
    expect(page.locator("#work")).to_contain_text("33.93%")
    ui.shot(page,prefix,"不重输算增值率")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#work")).to_contain_text("33.93%")
    assert ui.dest["order_id"](page.url)==oid
    after=data["after"]=sale["facts"](page,oid)
    assert after["basis"]=="agreed" and after["deskSale"]=="120000",after
    ui.common["main_value"](page,4,"sale")
    page.locator("[data-sale-basis]").select_option("target")
    expect(sale["price"](page)).to_have_value("125000")
    page.locator("[data-sale-basis]").select_option("agreed")
    expect(sale["price"](page)).to_have_value("120000")
    ui.shot(page,prefix,"目标价与成交价独立")


def direct(page,data,prefix):
    ui.home(page, AGREED)
    ui.check_lane(page,"import")
    expect(page.locator(".film-plate.visible canvas")).to_have_attribute("data-trade-lane","import")
    ui.action(page,"routes")
    page.wait_for_url("**/routes.html?order=*")
    url=page.url
    assert ui.export_checks["facts"](page,url)["story"]==AGREED
    oid=ui.dest["order_id"](url)
    facts=data["route"]=sale["facts"](page,oid)
    ui.shot(page,prefix,"成交价直达路线")
    assert facts["basis"]=="agreed" and facts["sale"]==facts["deskSale"]=="120000",facts
    expect(page.locator("#sale")).to_have_value("120000")
    expect(page.locator("main")).not_to_contain_text("按客户目标价")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#sale")).to_have_value("120000")
    assert facts==sale["facts"](page,oid)


cases={
    "agreed":lambda p,d,s: journey(p,d,s,"内销成交价12万元。","agreed","120000"),
    "neutral":lambda p,d,s: journey(p,d,s,"内销价12万元。","target","120000"),
    "uncertain":lambda p,d,s: journey(p,d,s,"内销成交价约12万元。","target",""),
    "direct":direct,
}
if __name__=="__main__":
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--widths",nargs="+",type=int,default=[1440,390])
    parser.add_argument("--cases",nargs="+",choices=cases,default=list(cases))
    parser.add_argument("--proof-dir",type=Path,required=True)
    args=parser.parse_args()
    ui.CASES.update(cases)
    ui.run_suite(ui.quote["isolated_page"],args.widths,args.cases,args.proof_dir,ui.BASE)
