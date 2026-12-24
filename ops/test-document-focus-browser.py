"""用本机隔离 Chrome 从真实首页核对进口单据逐步录入。"""
import argparse
import json
import runpy
import traceback
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from film import skip_opening

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
AUTO = runpy.run_path(str(OPS / "test-auto-quote-browser.py"))
ISOLATED = AUTO["isolated_page"]
BASE = "http://127.0.0.1:8875/"
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。境内采购2万元，内销成交价12万元。"
EDITOR = ".line-editor[data-document-editor]"
NEXT = 'button[data-action="next"]:visible'
AMOUNT = '[data-value="imported"]'
FIELDS = '#work :is(input,select,textarea):visible:enabled:not([readonly])'


def line(page, name):
    return page.locator(f'[data-line-num="0"][data-line-field="{name}"]')


def enter(page):
    page.goto(BASE + "?journey=new", wait_until="domcontentloaded")
    skip_opening(page)
    story = page.locator("#story")
    story.fill(STORY)
    story.press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    page.locator(NEXT).first.click()
    expect(page.locator(AMOUNT)).to_be_visible()
    page.locator('[data-document-mode="unit"]').click()
    expect(page.locator(EDITOR)).to_be_visible()


def baseline(page, data, folder):
    def record(name):
        fields = page.locator(FIELDS).evaluate_all("els=>els.map(el=>el.dataset.lineField||el.id||el.name)")
        data["screens"][name] = fields
        page.screenshot(path=folder / (name+".png"), full_page=True, animations="disabled")
        return len(fields)
    before = record("01-旧入口")
    assert before > 3, "当前入口已经收简，请运行分步验收"
    line(page, "currency").select_option("JPY")
    for name, value in (("unitPrice","1100"), ("exchange","0.047"), ("quantity","1200"), ("unit","套")):
        line(page, name).fill(value)
    line(page, "importBasis").select_option("")
    for charge, value in (("freight","7200"), ("insurance","360")):
        line(page, charge+"Status").select_option("extra")
        line(page, charge+"Amount").fill(value)
    after = record("02-旧入口填完")
    expect(page.locator(AMOUNT)).to_have_value("69600.00")
    assert after > before, (before, after)


HIT = """el => {
  const r=el.getBoundingClientRect(), miss=[];
  let inside=0, hits=0;
  for(const y of [.1,.5,.9])for(const x of [.1,.5,.9]){
    const px=r.left+x*r.width, py=r.top+y*r.height;
    if(px<0||px>=innerWidth||py<0||py>=innerHeight)continue;
    inside++;
    const target=document.elementFromPoint(px,py);
    if(el.contains(target))hits++;
    else miss.push([Math.round(px),Math.round(py),
      target?.closest('#tariff-companion')?'关税小助手':target?.id||target?.className||target?.tagName]);
  }
  return {box:[r.left,r.top,r.width,r.height].map(Math.round),inside,hits,miss};
}"""
PRICE = ["currency", "unitPrice", "exchange"]
QTY = ["quantity", "unit", "importBasis"]
FREIGHT = ["freightStatus", "freightAmount", "freightCurrency"]
INSURANCE = ["insuranceStatus", "insuranceAmount", "insuranceCurrency"]
APPLY = '[data-action="use-lines"]'


class Audit:
    def __init__(self, page, data, folder):
        self.p, self.data, self.folder = page, data, folder
        self.editor = page.locator(EDITOR)
        self.hits = data["probes"] = []
        self.issues = data["issues"] = []
        self.order = data["order"] = self.order_id()

    def order_id(self):
        return parse_qs(urlsplit(self.p.url).query)["order"][0]

    def shot(self, name):
        self.p.screenshot(path=self.folder / (name+".png"), animations="disabled")

    def probe(self, target, name):
        expect(target).to_be_visible()
        first = target.evaluate(HIT)
        record = {"target":name, "initial":first}
        self.hits.append(record)
        # 先保留原位，再用正常滚动让屏外控件进入视口。助手一直保留在页面中。
        if first["hits"] < first["inside"]:
            self.issues.append(f"{len(self.hits)} {name} 原位遮挡，屏内命中 {first['hits']}/{first['inside']}")
            self.shot(f"遮挡-{len(self.hits):03}-{name}")
        if first["inside"] < 9:
            target.scroll_into_view_if_needed()
        actual = target.evaluate(HIT)
        if actual["hits"] < 9:
            record["beforeWheel"] = actual
            top, height = actual["box"][1], actual["box"][3]
            self.p.mouse.move(self.data["width"]//3, 420)
            self.p.mouse.wheel(0, round(top + height/2 - 385))
            self.p.wait_for_timeout(150)
            actual = target.evaluate(HIT)
        record["final"] = actual
        if actual["hits"] != 9:
            self.issues.append(f"{len(self.hits)} {name} 仅命中 {actual['hits']}/9")
            self.shot(f"滚动后遮挡-{len(self.hits):03}-{name}")
        return actual

    def click(self, selector, name):
        button = self.p.locator(selector).first
        self.probe(button, name)
        button.click()

    def edit(self, key, value):
        field = line(self.p, key)
        self.probe(field, key)
        if field.evaluate("el=>el.tagName") == "SELECT":
            field.select_option(value)
        else:
            field.fill(value)
        expect(field).to_have_value(value)

    def step(self, group, fields, label):
        expect(self.editor).to_have_attribute("data-doc-current", "0:"+group)
        visible = self.editor.locator("[data-doc-group]:visible")
        expect(visible).to_have_count(1)
        expect(visible).to_have_attribute("data-doc-group", "0:"+group)
        controls = self.p.locator(FIELDS)
        names = controls.evaluate_all("els=>els.map(e=>e.dataset.lineField||e.id||e.name)")
        title = self.editor.locator(".doc-step-head h3").inner_text()
        name = f"{len(self.data['screens'])+1:02}-{label}"
        screen = self.data["screens"][name] = dict(group=group, fields=names, title=title,
            amount=self.p.locator(AMOUNT).input_value(), warning=self.p.locator("[data-quote-warning]").inner_text())
        buttons = self.editor.locator(".doc-step-actions button:visible")
        screen["arrival"] = {button.inner_text():button.evaluate(HIT) for button in buttons.all()}
        exit_info = screen["exit"] = self.p.locator(NEXT).evaluate("""el=>{
          const tip=document.querySelector('#tariff-companion .companion-invitation p');
          const note=document.querySelector('[data-quote-warning] .journey-notes');
          const r=note?.getBoundingClientRect();
          const compare=tip&&tip.getClientRects().length&&r&&r.top>=0&&r.bottom<=innerHeight;
          const style=getComputedStyle(el);
          return {text:el.innerText,mode:el.dataset.docExit,bg:style.backgroundColor,
            duplicate:!!compare&&!!note.innerText.trim()&&note.innerText.trim()===tip.innerText.trim()};
        }""")
        exit_hit = exit_info["arrival"] = self.p.locator(NEXT).evaluate(HIT)
        exit_info["dock"] = self.p.locator("[data-companion-toggle]").evaluate("""button=>{
          const r=button.getBoundingClientRect();
          return {label:button.getAttribute("aria-label"), box:[r.x,r.y,r.width,r.height],
              face:!!button.querySelector(".companion-face")?.getClientRects().length, scrollY,
              progress:document.getElementById("progress").getBoundingClientRect().bottom};
        }""")
        dock = exit_info["dock"]
        if not (dock["face"] and "关税小助手" in dock["label"] and min(dock["box"][2:]) >= 44):
            self.issues.append(f"{name} 关税助手入口丢失或过小")
        if exit_hit["miss"]:
            self.issues.append(f"{name} 跨页按钮被挡，屏内命中 {exit_hit['hits']}/{exit_hit['inside']}")
        adopted = bool(screen["amount"])
        if exit_info.get("mode") != ("ready" if adopted else "defer") or "境内采购" not in exit_info["text"]:
            self.issues.append(f"{name} 跨页按钮未标明去向和单据状态")
        if (("稍后补" in exit_info["text"]) == adopted
            or (exit_info["bg"] == "rgba(0, 0, 0, 0)") == adopted):
            self.issues.append(f"{name} 跨页按钮主次与单据状态不符")
        if exit_info["duplicate"]:
            self.issues.append(f"{name} 助手自动重复同屏的单据提示")
        screen["readback"] = self.p.locator('[data-readback="imported"]').inner_text()
        expected = f"合 {float(screen['amount'])/10000:.2f} 万元" if screen["amount"] else ""
        mismatch = screen["readback"] and screen["readback"] != expected
        if mismatch:
            self.issues.append(f"{name} 合计 {screen['amount'] or '待核'} 和读数 {screen['readback']} 不一致")
        for key, hit in screen["arrival"].items():
            if hit["miss"]:
                self.issues.append(f"{name} {key} 到达本步时被挡，屏内命中 {hit['hits']}/{hit['inside']}")
        self.shot(name)
        assert title and names == fields and 1 <= len(names) <= 3, screen
        assert self.p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), name
        assert self.order_id() == self.order
        for i, key in enumerate(names):
            self.probe(controls.nth(i), key)
        rates = self.editor.locator("[data-doc-rate]:visible")
        expected = [key for key in fields if key in ("exchange", "freightFx", "insuranceFx")]
        assert rates.evaluate_all("els=>els.map(el=>el.dataset.docRate)") == expected
        for button in rates.all():
            self.probe(button, "手填汇率旁的参考按钮")
        for button in buttons.all():
            self.probe(button, button.inner_text())
        if mismatch:
            self.p.locator(".manifest-line").filter(has=self.p.locator(AMOUNT)).screenshot(
                path=self.folder / f"{name}-合计读数不符.png", animations="disabled")

    def jump(self, group):
        if self.editor.get_attribute("data-doc-current") != "0:"+group:
            self.click("details[data-doc-jump] > summary", "展开核对其他项")
            self.click(f'[data-doc-show="0:{group}"]', "改看"+group)
        expect(self.editor).to_have_attribute("data-doc-current", "0:"+group)

    def next(self):
        self.click("[data-doc-next]", "下一项")

    def total(self, amount):
        expect(self.p.locator(AMOUNT)).to_have_value(amount)

    def refresh(self):
        self.p.reload(wait_until="domcontentloaded")
        expect(self.editor).to_be_visible()
        assert self.order_id() == self.order

    def verify_values(self, groups):
        for group, values in groups.items():
            self.jump(group)
            for key, value in values.items():
                expect(line(self.p, key)).to_be_visible()
                expect(line(self.p, key)).to_have_value(value)


def exercise(page, data, folder):
    ui = Audit(page, data, folder)
    ui.step("price", PRICE[:2], "单价入口")
    ui.edit("currency","JPY")
    ui.edit("unitPrice","1100")
    ui.edit("exchange","0.047")
    ui.step("price", PRICE, "日元货款")
    ui.next()
    ui.edit("quantity","1200")
    ui.edit("unit","套")
    ui.edit("importBasis","")
    ui.step("quantity", QTY, "数量和口径")
    ui.click("[data-doc-prev]", "上一项")
    ui.step("price", PRICE, "返回货款")
    expect(line(page, "exchange")).to_have_value("0.047")
    ui.next()
    expect(line(page, "quantity")).to_have_value("1200")
    ui.next()
    ui.step("freight", FREIGHT[:1], "运费未选")
    ui.edit("freightStatus","extra")
    ui.edit("freightAmount","7200")
    ui.step("freight", FREIGHT, "运费另付")
    ui.next()
    ui.step("insurance", INSURANCE[:1], "保险未选")
    ui.edit("insuranceStatus","extra")
    ui.edit("insuranceAmount","360")
    ui.total("69600.00")
    ui.step("insurance", INSURANCE, "保险另付")
    ui.click(APPLY, "采用单据合计")
    ui.refresh()
    ui.total("69600.00")
    ui.verify_values({
        "price":dict(currency="JPY",unitPrice="1100",exchange="0.047"),
        "quantity":dict(quantity="1200",unit="套",importBasis=""),
        "freight":dict(freightStatus="extra",freightAmount="7200",freightCurrency="CNY"),
        "insurance":dict(insuranceStatus="extra",insuranceAmount="360",insuranceCurrency="CNY")})
    ui.step("insurance", INSURANCE, "刷新恢复原单")
    ui.click(NEXT, "境内采购")
    expect(page.locator('[data-value="domestic"]')).to_have_value("20000")
    ui.click(NEXT, "内销成交价")
    expect(page.locator('[data-value="sale"]')).to_have_value("120000")
    expect(page.locator("[data-sale-basis]")).to_have_value("agreed")
    ui.click(NEXT, "计算增值率")
    expect(page.locator("#work")).to_contain_text("33.93%")
    data["calculated"] = page.locator("#work").inner_text()
    ui.shot("增值率")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#work")).to_contain_text("33.93%")
    assert ui.order_id() == ui.order
    ui.click('[data-step="2"]', "回到进口单据")
    ui.total("69600.00")
    ui.jump("freight")
    ui.edit("freightCurrency", "USD")
    ui.edit("freightAmount","1000")
    ui.total("")
    ui.step("freight", FREIGHT, "运费改美元")
    ui.next()
    ui.step("freightFx", ["freightFx"], "待补美元运费汇率")
    expect(line(page,"freightFx")).to_have_value("")
    ui.edit("freightFx","7.2")
    ui.total("69600.00")
    ui.step("freightFx", ["freightFx"], "手填运费汇率")
    ui.refresh()
    ui.verify_values({"price":dict(exchange="0.047"),"freight":dict(freightCurrency="USD",freightAmount="1000"),
                      "freightFx":dict(freightFx="7.2")})
    ui.total("69600.00")
    ui.jump("freight")
    ui.edit("freightCurrency", "EUR")
    ui.total("")
    ui.next()
    expect(line(page,"freightFx")).to_have_value("")
    ui.edit("freightFx","7.8")
    ui.total("70200.00")
    ui.next()
    ui.edit("insuranceAmount","")
    ui.total("")
    ui.step("insurance", INSURANCE, "保险留空")
    ui.edit("insuranceAmount","0")
    ui.total("69840.00")
    ui.step("insurance", INSURANCE, "保险明确零")
    ui.edit("insuranceStatus","unknown")
    ui.total("")
    ui.step("insurance", INSURANCE[:1], "保险待核")
    ui.click(APPLY, "待核不采用")
    expect(page.locator("[data-line-error]")).to_contain_text("保险")
    ui.total("")
    ui.refresh()
    ui.total("")
    ui.jump("insurance")
    expect(line(page,"insuranceStatus")).to_have_value("unknown")
    ui.edit("insuranceStatus","extra")
    ui.edit("insuranceAmount","50")
    ui.edit("insuranceCurrency","USD")
    ui.total("")
    ui.next()
    ui.step("insuranceFx", ["insuranceFx"], "保险单独汇率")
    ui.edit("insuranceFx","7.2")
    ui.total("70200.00")
    ui.step("insuranceFx", ["insuranceFx"], "运保费各自折算")
    ui.jump("freight")
    ui.edit("freightStatus", "unknown")
    ui.total("")
    ui.step("freight", FREIGHT[:1], "运费待核")
    ui.click(NEXT, "待核后境内采购")
    ui.click(NEXT, "待核后内销成交价")
    ui.click(NEXT, "待核后结果")
    expect(page.locator("#work")).to_contain_text("请确认运费")
    expect(page.locator("#work")).not_to_contain_text("33.93%")
    data["pending"] = page.locator("#work").inner_text()
    ui.shot("待核不沿用旧结论")
    data["amountAndRate"] = "PASS"


def version():
    assets = ("index.html","voyage.js","document-quote.js","document-steps.js","document-steps.css",
              "tariff-companion.js","tariff-companion.css")
    return {name:sha256((ROOT/name).read_bytes()).hexdigest() for name in assets if (ROOT/name).is_file()}


def run(args):
    root = ROOT / "artifacts" / datetime.now().strftime("task027-doc-test-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    failed = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            folder = root / str(width)
            folder.mkdir()
            data = dict(width=width, story=STORY, screens={}, errors=[], requests=[], api=[], baseline=args.baseline,
                        assets=version())
            page = ISOLATED(browser, width, BASE, data["errors"])
            page.set_default_timeout(7000)
            page.on("request", lambda request: data["requests"].append([request.method, request.url]))
            page.on("response", lambda r: data["api"].append([urlsplit(r.url).path, r.status])
                    if urlsplit(r.url).path.startswith("/api/") else None)
            try:
                enter(page)
                if args.baseline:
                    baseline(page, data, folder)
                else:
                    exercise(page, data, folder)
                assert not data["errors"], data["errors"]
                assert all(url.startswith(BASE) for method, url in data["requests"]), "出现站外请求"
                assert all(status == 503 and path != "/api/quote-rates" for path, status in data["api"]), data["api"]
                data["changed"] = [name for name, value in version().items() if data["assets"].get(name)!=value]
                assert not data["changed"], ("联调期间资源有变化，需新目录复测", data["changed"])
                assert not data.get("issues"), data.get("issues")
                data["status"] = "COUNTEREXAMPLE" if args.baseline else "PASS"
            except Exception:
                data["status"] = "FAIL"
                data["failure"] = traceback.format_exc()
                failed.append(width)
                print(data["failure"][-1100:], flush=True)
                page.screenshot(path=folder / "failure.png", animations="disabled")
            finally:
                page.context.close()
                probes = data.get("probes", [])
                data["coverage"] = {
                    "attempts":len(probes),
                    "coveredAtFirst":sum(bool(p["initial"]["miss"]) for p in probes),
                    "offscreenAtFirst":sum(p["initial"]["inside"]<9 for p in probes),
                    "fullAfterScroll":sum(p.get("final",{}).get("hits")==9 for p in probes),
                }
                (folder / "result.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
                print(width, data["status"], len(data["screens"]), flush=True)
        browser.close()
    assert not failed, failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, default=[390, 1440])
    parser.add_argument("--baseline", action="store_true", help="旧版反例，仅在旧入口使用")
    run(parser.parse_args())
