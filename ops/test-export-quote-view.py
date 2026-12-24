"""在离线 Chrome 验出口接单视图，使用本地真实计算和可控制失败的虚构订单簿。"""
import argparse
import json
import runpy
from datetime import datetime
from hashlib import sha256
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
ISOLATED = runpy.run_path(str(OPS / "test-auto-quote-browser.py"))["isolated_page"]
BASE = "http://127.0.0.1:8875/"
VIEW_SCRIPTS = ["export-quote-context.js", "export-quote-view.js", "trade-correspondence.js",
                "export-correspondence.js", "export-steps.js"]
STEP_FIELDS = {
    "home": [], "batch": ["qty", "unit"], "price": ["currency", "price", "fx"],
    "cost": ["goods", "common", "target"], "routeA": ["labelA", "scopeA", "feeA"],
    "routeB": ["labelB", "scopeB", "feeB"], "time": ["deadline", "daysA", "daysB"],
    "funding": ["deposit", "funds"], "result": [],
}
SAMPLE = dict(qty="100", unit="件", currency="USD", fx="7.10", price="120", goods="70000", common="2000",
              feeA="3000", labelA="海运", labelB="空运", feeB="5000", deadline="20", target="15", daysA="22", daysB="17")
TERMS = dict(qty="600", unit="只", currency="EUR", fx="7.80", price="20", goods="72000", common="2400",
             feeA="4200", scopeA="partial", daysA="14", feeB="6900", scopeB="full", daysB="16",
             target="12", deadline="16", deposit="20", funds="60000")
FIXTURE = """() => {
  const host=document.createElement('section');
  host.id='export-quote';
  host.className='sheet';
  const main=document.createElement('main');
  main.className='page is-export';
  main.append(host);
  document.body.append(main);
  window.book={one:{},two:{qty:'8'}};
  window.writes=[]; window.changes=[]; window.reads=0;
  window.HainanExportStore={
    read(id){
      reads++;
      return book[id]?{ok:true,raw:{...book[id]},error:''}:{ok:false,raw:{},error:'本单已改为内销'};
    },
    write(id,patch,guard){
      writes.push({id,patch});
      if(window.blocked)return {ok:false,raw:{},error:'本机储存空间不足'};
      const current=book[id]?.currency||'CNY';
      if('fx' in patch && guard && guard.expectedCurrency!==current)
        return {ok:false,raw:{},error:'币种已变化，重新核对汇率'};
      if(book[id] && patch.currency && patch.currency!==current)book[id].fx='';
      if(book[id])Object.assign(book[id],patch);
      return this.read(id);
    }
  };
  window.addEventListener('export-quote-change',e=>changes.push(e.detail));
  window.mountOrder=id=>HainanExportView.mount(host,{orderId:id,stage:{flow:'export'},info:{kind:'unknown'}});
  window.unmount=mountOrder('one');
}"""


class Steps:
    """只点页面显示的入口、进退和复核菜单，逐步记录用户实际看到的输入。"""
    def __init__(self, page, report):
        self.page = page
        self.host = page.locator("#export-quote")
        self.report = report

    def check(self, step):
        expect(self.host).to_have_attribute("data-export-step", step)
        expect(self.host.locator("#eq-title")).to_be_visible()
        fields = self.host.locator("input:visible,select:visible,textarea:visible").evaluate_all("els=>els.map(el=>el.id)")
        self.report["steps"].append([step, fields])
        assert len(fields) <= 3, (step, fields)
        if step in STEP_FIELDS:
            keys = STEP_FIELDS[step]
            if step == "price" and self.host.locator("#eq-currency").input_value() == "CNY":
                keys = ["currency", "price"]
            assert sorted(fields) == sorted("eq-"+k for k in keys), (step, fields)
        if step == "result":
            expect(self.host.locator("#eq-summary")).to_be_visible()
        assert self.page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), step

    def click(self, selector, step):
        control = self.host.locator(selector)
        expect(control).to_be_visible()
        control.click()
        self.check(step)

    def task(self, name, step):
        self.click(f'[data-eq-task="{name}"]', step)

    def next(self, step):
        self.click("#eq-next", step)

    def jump(self, step):
        if self.host.get_attribute("data-export-step") != step:
            self.host.locator("#eq-jump > summary").click()
            self.click(f'[data-eq-step="{step}"]', step)
        else:
            self.check(step)

    def results(self):
        self.jump("result")
        details = self.host.locator("#eq-breakdown")
        if details.get_attribute("open") is None:
            details.locator("summary").click()
        expect(self.host.locator("#eq-result-A")).to_be_visible()


def visible_text(page, selector, text, name, folder, report):
    # 单处文案回归也要跑完两屏取证。全部断言在汇总时计入失败并返回非零。
    try:
        expect(page.locator(selector)).to_contain_text(text, use_inner_text=True, timeout=1000)
        expect(page.locator(selector)).to_be_visible(timeout=1000)
    except AssertionError as exc:
        report["regressions"][name] = str(exc)
        page.screenshot(path=folder / f"{report['width']}-{name}-failure.png", full_page=True)


def exercise(page, width, folder, report):
    def field(key):
        return page.locator("#eq-" + key)

    def capture(name):
        report["checks"].append(name)
        page.screenshot(path=folder / f"{width}-{name}.png", full_page=True, animations="disabled")

    def sync(values, event="storage"):
        page.evaluate("""([values,event])=>{
          Object.assign(book.one,values);
          dispatchEvent(event==='storage'?new StorageEvent('storage',{key:'hainan_trade_desk_v16'}):new Event(event));
        }""", [values, event])

    page.evaluate(FIXTURE)
    nav = Steps(page, report)
    nav.check("home")
    expect(page.locator("[data-eq-task]:visible")).to_have_count(3)
    expect(page.locator('[data-eq-task="result"]')).to_be_hidden()
    capture("新单三个入口")
    nav.task("timing", "time")
    nav.next("routeA")
    nav.next("routeB")
    nav.next("result")
    nav.click("#eq-back", "routeB")
    nav.click("#eq-home", "home")
    assert not page.evaluate("writes.length")
    capture("交期可先于报价")
    nav.task("letter", "recipient")
    page.locator("#letter-kind").select_option("carrier")
    nav.next("batch")
    nav.next("cargo")
    nav.next("pickup")
    nav.next("preview")
    expect(page.locator("#letter-warning")).to_be_visible()
    expect(page.locator("#letter-copy")).to_be_hidden()
    capture("货代补询无需先填利润")
    nav.click("#eq-home", "home")
    nav.task("letter", "recipient")
    page.locator("#letter-kind").select_option("customer")
    nav.next("batch")
    nav.next("cargo")
    nav.next("currency")
    nav.next("offer")
    page.locator("#letter-via").select_option("A")
    nav.next("sendTime")
    nav.next("terms")
    nav.next("preview")
    expect(page.locator("#letter-warning")).to_be_visible()
    expect(page.locator("#letter-copy")).to_be_hidden()
    assert not page.evaluate("writes.length")
    capture("客户草稿分步且缺项不能复制")
    nav.click("#eq-home", "home")
    nav.task("quote", "batch")
    for name in SAMPLE:
        expect(field(name)).to_have_count(1)
        expect(page.locator(f'label[for="eq-{name}"]')).to_have_count(1)
    expect(field("currency")).to_have_value("CNY")
    expect(field("scopeA")).to_have_value("full")
    expect(field("scopeB")).to_have_value("full")
    expect(field("deposit")).to_be_hidden()
    expect(field("fx")).to_be_hidden()
    expect(field("feeB")).to_be_hidden()
    expect(field("deadline")).to_be_hidden()
    expect(field("result-B")).to_be_hidden()
    assert not page.evaluate("writes.length")
    capture("默认只填当前路线")

    for key, value in SAMPLE.items():
        control = field(key)
        if key == "currency":
            nav.next("price")
            expect(field("fx")).to_be_hidden()
            nav.click("#eq-back", "batch")
            expect(field("qty")).to_have_value(SAMPLE["qty"])
            expect(field("unit")).to_have_value(SAMPLE["unit"])
            nav.next("price")
        elif key == "goods":
            nav.next("cost")
        elif key == "feeA":
            nav.next("routeA")
        else:
            nav.jump(next(step for step, names in STEP_FIELDS.items() if key in names))
        expect(control).to_be_visible()
        if key == "currency":
            control.select_option(value)
            nav.check("price")
            expect(field("fx")).to_be_visible()
            expect(page.locator('label[for="eq-fx"]')).to_contain_text("USD")
        else:
            control.fill(value)
        expect(control).to_have_value(value)
        if key == "feeA":
            nav.next("result")
            expect(field("result-A")).to_be_hidden()
            nav.results()
            expect(field("result-A")).to_contain_text("10,200.00")
            expect(field("result-B")).to_be_hidden()
            expect(field("summary")).to_contain_text("交期")
            capture("单路试算")
            nav.click("#eq-back", "routeA")
    assert page.evaluate("writes") == [dict(id="one", patch={k: v}) for k, v in SAMPLE.items()]
    assert page.evaluate("book.one") == SAMPLE
    detail = page.evaluate("changes.at(-1)")
    assert detail["saved"] and detail["orderId"] == "one" and detail["raw"] == SAMPLE
    assert detail["result"] == page.evaluate("HainanExportQuote.evaluate(book.one)")
    nav.results()
    expect(field("summary")).to_contain_text("127.59")
    expect(field("revenue")).to_contain_text("85,200.00")
    for key, profit, floor, timing in (("A", "10,200.00", "124.28", "false"), ("B", "8,200.00", "127.59", "true")):
        panel = field("result-" + key)
        for label in (profit, floor, "USD", "件", SAMPLE["label" + key]):
            expect(panel).to_contain_text(label)
        expect(panel).to_have_attribute("data-on-time", timing)
        expect(panel).to_have_attribute("data-meets-target", "false")
    capture("双路毛利与交期")

    # 切币前仍有未保存汇率。新币种绝不能继续使用这个数试算。
    nav.jump("price")
    page.evaluate("window.blocked=true")
    field("fx").fill("7.21")
    assert not page.evaluate("changes.at(-1).saved")
    page.evaluate("window.blocked=false")
    field("currency").select_option("EUR")
    expect(field("fx")).to_have_value("")
    expect(field("price")).to_have_value("120")
    assert page.evaluate("changes.at(-1).saved && changes.at(-1).result.revenue===null")
    visible_text(page, "#export-quote", "核对单价", "切币核对单价", folder, report)
    field("fx").fill("7.8")
    field("currency").select_option("EUR")
    expect(field("fx")).to_have_value("7.8")
    capture("切币丢弃未存汇率和同币保留")

    # 别页先写入，当前页还没接到 storage，立刻写旧汇率须被拒绝。
    page.evaluate("Object.assign(book.one,{currency:'GBP',fx:'8.7'})")
    field("fx").fill("7.99")
    expect(field("currency")).to_have_value("GBP")
    expect(field("fx")).to_have_value("8.7")
    assert page.evaluate("book.one.fx===changes.at(-1).raw.fx && book.one.fx==='8.7'")
    expect(field("status")).to_contain_text("币种")
    field("fx").dispatch_event("change")
    assert page.evaluate("book.one.fx==='8.7'")
    capture("跨页切币先写后通知")

    page.evaluate("window.blocked=true")
    field("currency").select_option("USD")
    expect(field("status")).to_contain_text("未保存")
    expect(field("currency")).to_have_value("GBP")
    expect(field("fx")).to_have_value("8.7")
    assert page.evaluate("changes.at(-1).raw.currency==='GBP'")
    page.evaluate("window.blocked=false")
    field("currency").focus()
    sync({"currency":"USD","fx":"7.10"}, "pageshow")
    expect(field("currency")).to_have_value("USD")
    expect(field("fx")).to_have_value("7.10")
    assert page.evaluate("changes.at(-1).result.revenue==='85200.00'")
    field("fx").focus()
    sync({"fx":"7.11"})
    expect(field("fx")).to_have_value("7.10")
    assert not page.evaluate("changes.at(-1).saved")
    sync({"currency":"HKD","fx":"0.9"})
    expect(field("fx")).to_have_value("0.9")
    assert page.evaluate("changes.at(-1).saved")
    sync({"currency":"USD","fx":"7.10"})
    capture("币种保存失败和跨页恢复")

    field("price").fill("")
    nav.results()
    expect(field("result-B")).to_contain_text("127.59")
    expect(field("result-A")).not_to_contain_text("10,200.00")
    nav.jump("cost")
    field("target").fill("100")
    expect(field("target")).to_have_attribute("aria-invalid", "true")
    assert "100" in field("target").evaluate("el=>el.validationMessage")
    expect(page.locator("#" + field("target").get_attribute("aria-describedby"))).to_be_visible()
    nav.next("cost")
    expect(field("target")).to_be_focused()
    capture("错误目标留在本步")
    nav.results()
    expect(field("result-B")).not_to_contain_text("127.59")
    capture("缺客户价及错误目标")
    nav.jump("cost")
    field("target").fill("0")
    expect(field("target")).to_have_attribute("aria-invalid", "false")
    nav.jump("time")
    field("deadline").fill("0")
    field("daysA").fill("0")
    nav.results()
    expect(field("result-A")).to_have_attribute("data-on-time", "true")
    nav.jump("cost")
    field("common").fill("")
    nav.results()
    expect(field("result-A")).not_to_contain_text("105.64")
    nav.jump("cost")
    field("common").fill("0")
    assert page.evaluate("changes.at(-1).result.options[0].cost") == "73000.00"
    nav.jump("price")
    field("currency").select_option("CNY")
    expect(field("fx")).to_be_hidden()
    nav.results()
    expect(field("result-A")).to_contain_text("CNY")
    capture("零与未知分开")

    nav.jump("cost")
    field("goods").focus()
    field("goods").evaluate("el=>el.setSelectionRange(2,3)")
    sync({"common": "500"})
    expect(field("common")).to_have_value("500")
    expect(field("goods")).to_be_focused()
    assert field("goods").evaluate("el=>[el.selectionStart,el.selectionEnd]") == [2, 3]
    sync({"goods": "68000", "feeA": "4000"}, "pageshow")
    expect(field("goods")).to_have_value("70000")
    expect(field("feeA")).to_have_value("4000")
    expect(field("goods")).to_be_focused()
    assert not page.evaluate("changes.at(-1).saved")
    nav.jump("batch")
    field("unit").focus()
    expect(field("goods")).to_have_value("68000")
    assert page.evaluate("book.one.goods") == "68000"
    sync({"unit": "箱"})
    field("unit").fill("套")
    assert page.evaluate("book.one.unit") == "套"
    assert page.evaluate("book.two") == {"qty": "8"}
    capture("同栏冲突与明确重填")

    nav.jump("price")
    page.evaluate("window.blocked=true")
    field("price").fill("88")
    expect(field("status")).to_contain_text("空间不足")
    assert not page.evaluate("changes.at(-1).saved")
    assert page.evaluate("book.one.price") == ""
    page.evaluate("window.blocked=false")
    nav.jump("cost")
    field("common").fill("600")
    nav.jump("price")
    expect(field("price")).to_have_value("88")
    assert not page.evaluate("changes.at(-1).saved")
    capture("失败草稿不冒充已保存")
    field("price").fill("89")
    assert page.evaluate("changes.at(-1).saved")
    assert page.evaluate("book.one.price") == "89"
    sync({"labelA": "<img src=x onerror=alert(1)>", "unit": "<b>套</b>"})
    nav.results()
    expect(field("result-A")).to_contain_text("<img")
    expect(page.locator("#export-quote img,#export-quote b")).to_have_count(0)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    capture("纯文本展示")

    # 别页同步整单时，同栏冲突依旧不得直接覆盖正在编辑的客户单价。
    nav.jump("price")
    field("price").focus()
    sync({**TERMS, "labelA":"", "labelB":""})
    expect(field("price")).to_be_focused()
    expect(field("price")).to_have_value("89")
    assert not page.evaluate("changes.at(-1).saved")
    nav.jump("batch")
    field("unit").focus()
    expect(field("price")).to_have_value("20")
    assert page.evaluate("changes.at(-1).saved")
    for name in ("scopeA", "scopeB", "deposit", "funds"):
        expect(field(name)).to_have_value(TERMS[name])
        expect(page.locator(f'label[for="eq-{name}"]')).to_have_count(1)
    for name in ("scopeA", "scopeB"):
        assert field(name).locator("option").all_text_contents() == ["到约定交货点","只到港或中转点","费用范围还没核清"]
    nav.jump("funding")
    expect(field("deposit")).to_be_visible()
    nav.jump("routeA")
    expect(field("feeA")).to_have_value("4200")
    nav.jump("time")
    expect(field("daysA")).to_have_value("14")
    nav.results()
    expect(field("result-A")).to_contain_text("只到港")
    for text in ("14 天","按时","毛利","保本","自筹"):
        expect(field("result-A")).not_to_contain_text(text)
    expect(field("advance")).to_contain_text("18,720.00")
    expect(field("summary")).to_contain_text("2,580.00")
    expect(field("missing")).not_to_contain_text("只报到港")
    expect(field("result-B")).to_have_attribute("data-on-time", "true")
    expect(field("result-B")).to_have_attribute("data-funded", "false")
    for value in ("12,300.00", "62,580.00", "还差", "2,580.00"):
        expect(field("result-B")).to_contain_text(value)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    capture("只到港不算全程和按期路线缺钱")
    nav.task("funding", "funding")
    field("deposit").fill("25")
    nav.next("result")
    nav.results()
    expect(field("result-B")).to_have_attribute("data-funded", "true")
    for value in ("57,900.00","结余","2,100.00"):
        expect(field("result-B")).to_contain_text(value)
    nav.jump("routeB")
    field("scopeB").select_option("unknown")
    nav.results()
    expect(field("result-B")).to_contain_text("核清")
    expect(field("result-B")).not_to_contain_text("57,900.00")
    assert not field("result-B").get_attribute("data-funded")
    nav.jump("routeB")
    field("scopeB").select_option("full")
    nav.jump("routeA")
    field("feeA").fill("7600")
    nav.jump("time")
    field("daysA").fill("17")
    nav.jump("routeA")
    field("scopeA").select_option("full")
    nav.results()
    expect(field("result-A")).to_have_attribute("data-on-time", "false")
    expect(field("result-A")).to_contain_text("82,000.00")
    expect(field("result-B")).to_contain_text("81,300.00")
    capture("补齐末段和预收比例调整")
    nav.jump("routeA")
    page.evaluate("window.blocked=true")
    field("scopeA").select_option("partial")
    expect(field("status")).to_contain_text("未保存")
    nav.results()
    expect(field("result-A")).to_contain_text("只到港")
    assert page.evaluate("book.one.scopeA==='full' && !changes.at(-1).saved")
    visible_text(page, "#export-quote", "未保存", "结果页标明范围未保存", folder, report)
    page.evaluate("window.blocked=false")
    nav.jump("routeA")
    field("scopeA").select_option("full")
    assert page.evaluate("changes.at(-1).saved")
    sync({"scopeA":"unknown"})
    expect(field("scopeA")).to_have_value("unknown")
    nav.results()
    expect(field("result-A")).to_contain_text("核清")
    assert page.evaluate("changes.at(-1).result.options[0].onTime===null")
    capture("范围未保存和跨页范围更新")
    nav.jump("funding")
    field("deposit").fill("")
    nav.results()
    expect(field("advance")).to_be_hidden()
    expect(field("missing")).to_contain_text("预付比例")
    expect(field("result-B")).not_to_contain_text("待自筹")
    nav.jump("funding")
    field("deposit").fill("0")
    nav.results()
    expect(field("advance")).to_contain_text("0.00")
    expect(field("result-B")).to_contain_text("21,300.00")
    nav.jump("funding")
    field("deposit").fill("100")
    nav.results()
    expect(field("result-B")).to_contain_text("60,000.00")
    nav.jump("funding")
    field("funds").fill("")
    nav.results()
    expect(field("result-B")).not_to_contain_text("结余")
    nav.jump("funding")
    field("deposit").fill("100.01")
    field("funds").fill("-1")
    for name in ("deposit", "funds"):
        expect(field(name)).to_have_attribute("aria-invalid","true")
        expect(field(name+"-error")).to_be_visible()
    capture("未知零与无效垫资")

    page.evaluate("book.one=null;dispatchEvent(new Event('pageshow'))")
    expect(page.locator("#export-quote")).to_contain_text("内销")
    expect(field("result-A")).not_to_be_visible()
    assert not page.evaluate("changes.at(-1).saved")
    capture("改去向停写")
    page.evaluate("window.cleanTwo=mountOrder('two');unmount();unmount()")
    nav.check("home")
    nav.task("quote", "batch")
    expect(field("qty")).to_have_value("8")
    expect(field("deposit")).to_be_hidden()
    expect(field("scopeA")).to_have_value("full")
    expect(field("result-B")).to_be_hidden()
    nav.jump("routeB")
    field("scopeB").select_option("partial")
    nav.results()
    expect(field("result-B")).to_be_visible()
    expect(field("result-B")).to_contain_text("只到港")
    assert page.evaluate("book.two") == {"qty":"8","scopeB":"partial"}
    capture("单独选择范围启用方案B")
    nav.jump("batch")
    field("qty").fill("9")
    assert page.evaluate("writes.at(-1)") == dict(id="two", patch={"qty": "9"})
    count = page.evaluate("reads")
    page.evaluate("cleanTwo();cleanTwo();dispatchEvent(new Event('pageshow'));dispatchEvent(new StorageEvent('storage'))")
    assert page.evaluate("reads") == count
    expect(page.locator("#export-quote input")).to_have_count(0)
    report["checks"].append("重复清理和换单")
    report["writeCount"] = page.evaluate("writes.length")
    report["eventCount"] = page.evaluate("changes.length")


def install(page, report, scripts):
    styles = (ROOT / "routes.html").read_text("utf-8-sig").split("<style>", 1)[1].split("</style>", 1)[0]
    for css in ((ROOT / "typography.css").read_text("utf-8-sig"), (ROOT / "export-quote.css").read_text("utf-8-sig"),
                styles, (ROOT / "export-steps.css").read_text("utf-8-sig")):
        page.add_style_tag(content=css)
    for script in scripts:
        content = (ROOT / script).read_bytes()
        digest = sha256(content).hexdigest()
        assert report["scripts"].setdefault(script, digest) == digest, "联调中脚本发生变化，请用新目录重跑"
        page.add_script_tag(content=content.decode("utf-8-sig"))


def real_tabs(page, width, folder, report):
    # 只用隔离上下文的同源存储，白页由测试在内存应答，不请求本机站点。
    blank = BASE + "?case=export-view"
    scripts = ["export-quote.js", "export-quote-store.js", *VIEW_SCRIPTS]
    second = page.context.new_page()
    second.on("pageerror", lambda error: report["errors"].append(str(error)))
    second.on("request", lambda req: report["requests"].append(req.url))
    for tab in (page, second):
        tab.route(blank, lambda route: route.fulfill(status=200, content_type="text/html",
            body='<!doctype html><meta charset="utf-8"><main class="page is-export"><section id="export-quote" class="sheet"></section></main>'))
        tab.goto(blank)
        install(tab, report, scripts)
    page.evaluate("""raw=>{
      const orders=[{id:'one',checks:{salesFlow:'export'},exportQuote:raw},
                    {id:'two',checks:{salesFlow:'export'},exportQuote:{qty:'12'}}];
      localStorage.setItem('hainan_trade_desk_v16',JSON.stringify({orders,active:'two'}));
    }""", SAMPLE)
    first, other = Steps(page, report), Steps(second, report)
    for tab, nav in ((page, first), (second, other)):
        tab.evaluate("""()=>{
          window.mountOne=()=>HainanExportView.mount(document.querySelector('#export-quote'),{
            orderId:'one',info:{kind:'processing'},stage:{flow:'export',exportPort:'虚构目的港'}
          });
          window.dispose=mountOne();
        }""")
        nav.check("home")
        nav.task("result", "result")
        nav.jump("routeB")
        expect(tab.locator("#eq-feeB")).to_be_visible()
        nav.jump("cost")
        expect(tab.locator("#eq-target")).to_be_visible()
    first.jump("price")
    other.jump("routeA")
    price = page.locator("#eq-price")
    price.focus()
    second.locator("#eq-feeA").fill("3100")
    expect(page.locator("#eq-feeA")).to_have_value("3100")
    expect(price).to_be_focused()
    other.jump("price")
    second.locator("#eq-price").fill("125")
    expect(page.locator("#eq-status")).to_contain_text("另一页")
    expect(price).to_have_value("120")
    first.jump("cost")
    page.locator("#eq-goods").focus()
    expect(price).to_have_value("125")
    page.locator("#eq-common").fill("0")
    expect(second.locator("#eq-common")).to_have_value("0")
    assert page.evaluate("HainanExportStore.read('one').raw") == {**SAMPLE, "price":"125", "common":"0", "feeA":"3100"}
    assert page.evaluate("HainanExportStore.read('two').raw") == {"qty":"12"}
    assert page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16')).active") == "two"
    report["checks"].append("真实存储跨标签逐栏合并")
    first.jump("price")
    price.fill("-1")
    expect(price).to_have_attribute("aria-invalid", "true")
    expect(page.locator("#eq-status")).to_contain_text("未保存")
    assert page.evaluate("HainanExportDecision.read('one').local")
    assert page.evaluate("HainanExportStore.read('one').raw.price") == "125"
    page.screenshot(path=folder / f"{width}-无效草稿.png", full_page=True)
    page.evaluate("()=>{dispose();window.dispose=mountOne()}")
    first.task("quote", "batch")
    first.next("price")
    expect(price).to_have_value("125")
    assert not page.evaluate("HainanExportDecision.read('one').local"), "重新挂载后助手仍读取旧草稿"
    report["checks"].append("重新挂载与助手同单一致")
    fx=page.locator("#eq-fx")
    fx.fill("-7.1")
    expect(page.locator("#eq-status")).to_contain_text("未保存")
    second.locator("#eq-currency").select_option("EUR")
    expect(page.locator("#eq-currency")).to_have_value("EUR")
    expect(fx).to_have_value("")
    expect(price).to_have_value("125")
    expect(page.locator("#eq-revenue")).to_have_text("")
    assert page.evaluate("!HainanExportDecision.read('one').local && !HainanExportDecision.read('one').raw.fx")
    second.locator("#eq-fx").fill("7.80")
    fx.blur()
    expect(fx).to_have_value("7.80")
    fx.focus()
    second.locator("#eq-currency").select_option("GBP")
    expect(fx).to_have_value("")
    expect(page.locator("#eq-currency")).to_have_value("GBP")
    expect(fx).to_be_focused()
    assert not page.evaluate("HainanExportStore.read('one').raw.fx")
    # 同页改存储不派发 storage，模拟新汇率已入单而旧标签尚未收到通知。
    page.evaluate("""()=>{
      HainanExportStore.write('one',{currency:'EUR'});
      HainanExportStore.write('one',{fx:'7.80'},{expectedCurrency:'EUR'});
    }""")
    fx.fill("8.99")
    expect(fx).to_have_value("7.80")
    expect(page.locator("#eq-currency")).to_have_value("EUR")
    assert page.evaluate("HainanExportStore.read('one').raw.fx==='7.80'")
    assert page.evaluate("HainanExportDecision.read('one').raw.fx==='7.80'")
    report["checks"].append("真实存储跨币种草稿焦点和迟到更新")
    first.jump("routeA")
    other.results()
    page.locator("#eq-scopeA").select_option("partial")
    expect(second.locator("#eq-result-A")).to_contain_text("只到港")
    other.jump("time")
    expect(second.locator("#eq-daysA")).to_have_value("22")
    other.jump("funding")
    second.locator("#eq-deposit").fill("20")
    first.jump("funding")
    expect(page.locator("#eq-deposit")).to_be_visible()
    expect(page.locator("#eq-deposit")).to_have_value("20")
    page.locator("#eq-funds").fill("60000")
    expect(second.locator("#eq-funds")).to_have_value("60000")
    assert page.evaluate("HainanExportDecision.read('one').result.options[0].funding===null")
    first.results()
    expect(page.locator("#eq-result-B")).to_contain_text("待自筹")
    report["checks"].append("真实存储到港和垫资同步")
    old_revenue=page.locator("#eq-revenue").inner_text()
    assert old_revenue
    second.evaluate("""()=>{
      const key='hainan_trade_desk_v16',book=JSON.parse(localStorage.getItem(key));
      book.orders[0].checks.salesFlow='island';
      localStorage.setItem(key,JSON.stringify(book));
    }""")
    expect(page.locator("#eq-status")).to_contain_text("去向")
    expect(price).to_be_disabled()
    expect(page.locator("#eq-result-A")).not_to_be_visible()
    assert old_revenue not in page.locator("#export-quote").text_content()
    visible_text(page, "#export-quote", "去向", "结果页提示去向变更", folder, report)
    if page.locator("#eq-back").is_visible():
        first.click("#eq-back", "home")
        expect(page.locator('[data-eq-task="result"]')).to_be_hidden()
    report["checks"].append("真实存储改去向停写并移除旧值")
    assert report["requests"] == [blank, blank], report["requests"]
    second.close()


def run(widths):
    proof = ROOT / "artifacts" / datetime.now().strftime("task027-frontend-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    failures = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in widths:
            report = dict(width=width, store="虚构内存订单簿与隔离双标签真实本机存储", scripts={}, checks=[],
                          steps=[], regressions={}, errors=[], requests=[])
            page = ISOLATED(browser, width, BASE, report["errors"])
            page.on("request", lambda req: report["requests"].append(req.url))
            try:
                install(page, report, ["export-quote.js", *VIEW_SCRIPTS])
                exercise(page, width, proof, report)
                assert not report["errors"] and not report["requests"], report
                real_tabs(page, width, proof, report)
                assert not report["errors"], report["errors"]
                report["status"] = "FAIL" if report["regressions"] else "PASS"
                if report["regressions"]:
                    failures[width] = list(report["regressions"])
                print(width, report["status"], len(report["checks"]), list(report["regressions"]), flush=True)
            except Exception as exc:
                report["status"] = "FAIL"
                report["failure"] = str(exc)
                page.screenshot(path=proof / f"{width}-failure.png", full_page=True)
                raise
            finally:
                (proof / f"{width}.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf-8")
                page.context.close()
        browser.close()
    assert not failures, failures


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    run(parser.parse_args().widths)
