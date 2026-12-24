"""在 8875 隔离虚构出口单逐屏点击，保留每步输入、主操作和屏幕证据。"""
from argparse import ArgumentParser
from pathlib import Path
from hashlib import sha256
import runpy

from playwright.sync_api import expect, sync_playwright

TEST = runpy.run_path(str(Path(__file__).with_name("test-export-decision-browser.py")))
BASE = TEST["BASE"]


def start(run):
    p = run.page
    url = TEST["QUOTE"]["common"]["new_order"](p, BASE, TEST["PROCESS"])
    run.data["orders"][TEST["DEST"]["order_id"](url)] = TEST["PROCESS"]
    expect(p.locator("#export-quote")).to_be_visible()
    if run.data["width"] < 600:
        p.remove_locator_handler(p.locator("#tariff-companion .companion-invitation:visible"))
    return p


def inspect(run, step, label, primary="#eq-next", fields=None):
    p = run.page
    host = p.locator("#export-quote")
    expect(host).to_have_attribute("data-export-step", step)
    if primary:
        expect(p.locator(primary)).to_be_visible()
    result = host.evaluate("""(host,primary)=>{
      const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility==='visible';
      const entry=Array.from(host.querySelectorAll('input,select,textarea')).filter(visible).map(e=>e.id).sort();
      const page=host.closest('.page').getBoundingClientRect();
      const rect=primary?document.querySelector(primary).getBoundingClientRect():null;
      const hit=rect?document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2):null;
      return {entry,rect:rect?.toJSON(),height:innerHeight,usable:Math.min(page.bottom,innerHeight),
        overflow:document.documentElement.scrollWidth-innerWidth,
        reachable:!rect||(rect.top>=0&&rect.bottom<=Math.min(page.bottom,innerHeight)+1&&
          document.querySelector(primary).contains(hit)),heading:host.querySelector('h2').textContent};
    }""", primary)
    run.capture(label, **result)
    run.check(label+"输入不超过三个", len(result["entry"]) <= 3, True)
    if fields is not None:
        run.check(label+"只问当前问题", result["entry"], sorted(fields))
    run.check(label+"页面不横向溢出", result["overflow"] <= 1, True)
    if primary:
        run.check(label+"主操作可直接触及", result["reachable"], True)


def fill(p, **values):
    for key, value in values.items():
        field = p.locator("#eq-"+key)
        expect(field).to_be_visible()
        if field.evaluate("el=>el.tagName")=="SELECT":
            field.select_option(value)
        else:
            field.fill(value)


def quote(run):
    p = start(run)
    inspect(run, "home", "首屏", '[data-eq-task="quote"]', [])
    p.locator('[data-eq-task="quote"]').click()
    inspect(run, "batch", "数量", fields=["eq-qty","eq-unit"])
    fill(p, qty="100", unit="件")
    p.locator("#eq-next").click()
    inspect(run, "price", "单价", fields=["eq-price","eq-currency"])
    fill(p, currency="USD", price="120", fx="7.10")
    inspect(run, "price", "外币汇率", fields=["eq-price","eq-currency","eq-fx"])
    p.locator("#eq-next").click()
    inspect(run, "cost", "整批成本", fields=["eq-goods","eq-common","eq-target"])
    fill(p, goods="70000", common="2000", target="15")
    p.locator("#eq-back").click()
    expect(p.locator("#eq-price")).to_have_value("120")
    expect(p.locator("#eq-fx")).to_have_value("7.10")
    p.locator("#eq-next").click()
    expect(p.locator("#eq-goods")).to_have_value("70000")
    p.locator("#eq-next").click()
    inspect(run, "routeA", "运费", fields=["eq-labelA","eq-feeA","eq-scopeA"])
    fill(p, feeA="3000")
    p.locator("#eq-next").click()
    inspect(run, "result", "报价结论", "#eq-breakdown summary", [])
    expect(p.locator("#eq-summary")).to_contain_text("124.28")
    p.locator('[data-eq-task="funding"]').click()
    inspect(run, "funding", "垫资", fields=["eq-deposit","eq-funds"])
    fill(p, deposit="30", funds="20000")
    p.locator("#eq-next").click()
    expect(p.locator("#eq-summary")).to_contain_text("29,440")
    p.reload(wait_until="domcontentloaded")
    p.locator('[data-eq-task="result"]').click()
    expect(p.locator("#eq-summary")).to_contain_text("29,440")
    inspect(run, "result", "重开本单", "#eq-breakdown summary", [])


def timing(run):
    p = start(run)
    p.locator('[data-eq-task="timing"]').click()
    inspect(run,"time","直接比较交期",fields=["eq-daysA","eq-daysB","eq-deadline"])
    fill(p, deadline="20", daysA="22", daysB="17")
    p.locator("#eq-next").click()
    fill(p, feeA="3000")
    p.locator("#eq-next").click()
    inspect(run,"routeB","另一路线",fields=["eq-labelB","eq-feeB","eq-scopeB"])
    fill(p, feeB="5000")
    p.locator("#eq-next").click()
    inspect(run, "result", "无客户价可比走法", "#eq-breakdown summary", [])
    for key in ["晚 2 天", "提前 3 天", "2,000"]:
        expect(p.locator("#eq-summary")).to_contain_text(key)
    p.locator("#eq-home").click()
    p.locator("#export-help summary").click()
    expect(p.locator("#export-route")).to_contain_text("原产")
    p.locator("#export-examples summary").click()
    p.locator("#goods [data-id=clove]").click()
    expect(p.locator("#export-quote")).to_be_hidden()
    p.locator("#goods [data-id=own]").click()
    p.locator('[data-eq-task="timing"]').click()
    expect(p.locator("#eq-deadline")).to_have_value("20")


def carrier(run):
    p = start(run)
    p.locator('[data-eq-task="letter"]').click()
    inspect(run,"recipient","选择收件人",fields=["letter-kind","letter-lang"])
    p.locator("#letter-kind").select_option("carrier")
    p.locator("#eq-next").click()
    inspect(run,"batch","仅补数量",fields=["eq-qty","eq-unit"])
    fill(p, qty="600", unit="只")
    p.locator("#eq-next").click()
    inspect(run,"cargo","货物和终点",fields=["letter-item","letter-place"])
    p.locator("#letter-item").fill("成品阀门 DN80")
    p.locator("#letter-place").fill("新加坡裕廊仓")
    p.locator("#eq-next").click()
    inspect(run,"pickup","提货条件",fields=["letter-origin","letter-pack"])
    p.locator("#letter-origin").fill("广东工厂")
    p.locator("#letter-pack").fill("30 箱")
    p.locator("#eq-next").click()
    inspect(run,"preview","无价格补询","#letter-copy",[])
    expect(p.locator("#letter-preview")).to_contain_text("600 只")
    expect(p.locator("#letter-preview")).to_contain_text("30 箱")
    expect(p.locator("#letter-preview")).not_to_contain_text("客户")
    expect(p.locator("#letter-preview")).not_to_contain_text("毛利")


if __name__ == "__main__":
    cases = {"quote":quote,"timing":timing,"carrier":carrier}
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440,390])
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    parser.add_argument("--proof-dir",type=Path,required=True)
    args=parser.parse_args()
    args.proof_dir.mkdir(parents=True,exist_ok=False)
    data={"assets":{},"runs":[],"test":sha256(Path(__file__).read_bytes()).hexdigest()}
    TEST["preflight"](data["assets"])
    TEST["CASES"].update(cases)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",args=["--disable-background-networking","--disable-sync"])
        try:
            for width in args.widths:
                for case in args.cases:
                    data["runs"].append(TEST["exercise"](browser,args.proof_dir,width,case))
                    TEST["SAVE"](args.proof_dir/"index.json",data)
        finally:
            browser.close()
    raise SystemExit(not all(r["status"]=="PASS" for r in data["runs"]))
