"""TASK-027. Two-click supplier comparison. --offline-check starts no browser or network."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
UI = runpy.run_path(str(OPS / "test-import-offers-browser.py"))
QA, AUTO, BASE, STORY, AMOUNT, NEXT, OPEN, OFFER = (UI[k] for k in (
    "QA", "AUTO", "BASE", "STORY", "AMOUNT", "NEXT", "OPEN", "OFFER"))
SAVE = QA["save"]
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()
ASSETS = ("voyage.js", "opportunity.js", "voyage-data.js", "order-storage.js", "import-offers-view.js",
          "import-offers-store.js", "import-offers.js", "import-offers-brief.js", "import-offers.css",
          "home-focus.css", "tariff-companion.js", "tariff-companion.css")
CASES = ("quick", "manual", "sale")
ROUTES = '#controls [data-action="routes"]:visible'
QUICK = "#work [data-offers-quick]"
OPTIONS = "#work details:has([data-sale-options])"
SALE = "#work [data-sale-options] .lead-actions"
REVENUE = '#work [data-proc="revenue"]'
LABELS = {ROUTES: "比较两地加工成本", NEXT: "询价比价或逐项核对", QUICK: "询价或比两家到厂价", SALE: "核算对外报价和毛利"}
LINE = dict(currency="JPY", unitPrice="1100", quantity="1200", unit="套", exchange="0.047",
            freightStatus="extra", freightAmount="7200", insuranceStatus="extra", insuranceAmount="360")

# Observe trusted clicks after typing. No synthetic button clicks or scrolling on the entry path.
TRACE = """() => {
  const clicks=[],pages=[document.body.dataset.page];
  document.addEventListener('click',e=>{
    if(!e.isTrusted)return;
    const el=e.target.closest('button,summary,a');
    clicks.push(el?.textContent.trim()||e.target.tagName);
  },true);
  new MutationObserver(()=>{
    const page=document.body.dataset.page;
    if(page!==pages.at(-1))pages.push(page);
  }).observe(document.body,{attributes:true,attributeFilter:['data-page']});
  window.__purchaseTrace=()=>({clicks,pages});
}"""
HIT = """e=>{
  const r=e.getBoundingClientRect(),blocked=[],scroll=[];
  for(let p=e.parentElement;p;p=p.parentElement)
    if(p.scrollTop||p.scrollLeft)scroll.push([p.id||p.tagName,p.scrollTop,p.scrollLeft]);
  for(const u of [.12,.5,.88])for(const v of [.15,.5,.85]){
    const x=r.left+r.width*u,y=r.top+r.height*v,t=document.elementFromPoint(x,y);
    if(!e.contains(t))blocked.push({x,y,top:t?.id||t?.className||t?.tagName||'outside'});
  }
  return {label:e.innerText.trim(),rect:r.toJSON(),hits:9-blocked.length,blocked,disabled:!!e.disabled,
    inside:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,scroll,
    overflow:document.documentElement.scrollWidth-innerWidth};
}"""
# Read only the selected synthetic order. In page 1 the page-2 amount input does not exist yet.
SAVED = """id=>{
  const rows=JSON.parse(localStorage.getItem('hainan_trade_desk_v16')).orders.filter(o=>o.id===id);
  if(rows.length!==1)throw Error('本单编号不唯一或丢失');
  const o=rows[0],v=o.voyage;
  return {story:v.story,flow:v.flow,company:v.company,procurement:JSON.parse(v.procurement||'null'),
    sale:v.sale??'',actualSale:o.sale??'',amount:v.imported??'',mode:JSON.parse(v.quoteModes||'{}').imported||'',
    lines:JSON.parse(v.lineDrafts||'{}').imported||[],offers:o.importOffers||{},
    materials:o.materials.filter(m=>m.kind==='import').map(m=>m.amount??'')};
}"""


def hashes():
    return {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in (
        *ASSETS, "index.html", "server.py", "ops/test-import-offers-browser.py", "ops/test-auto-quote-browser.py",
        "ops/test-qa-assistant-browser.py", "ops/test-quick-purchase-browser.py")}


def sensitive(packet):
    text = re.sub(r"\\u([0-9A-Fa-f]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    return any(s in text for s in (STORY, "密封轴承", "6205-2RS", OFFER["place"], OFFER["labelA"], OFFER["labelB"])) or bool(
        re.search(r"(?<![\da-f-])(?:69,?600|73,?860|75,?000)(?![\da-f-])", text, re.I))


def direct(hit):
    return (hit["inside"] and hit["hits"] == 9 and not hit["disabled"] and not hit["scroll"]
            and hit["overflow"] <= 1)


def offline():
    before = hashes()
    sample = UI["offline"]()
    if BASE != "http://127.0.0.1:8875/" or BASE != QA["BASE"] or any(p.startswith("/api/") for p in AUTO["PUBLIC"]):
        raise AssertionError("仅限本机静态白名单")
    html = (ROOT / "index.html").read_text("utf-8-sig")
    if any(name not in html or "/"+name not in AUTO["PUBLIC"] for name in ASSETS):
        raise AssertionError("静态资源未接入首页或白名单")
    pm = (ROOT / "docs/dev/tasks/TASK-027-friction-pm.md").read_text("utf-8-sig")
    if "> "+STORY not in pm.splitlines() or sample["expected"]["A"][1] != 69600:
        raise AssertionError("原题或甲单据不符")
    good = dict(inside=True, hits=9, disabled=False, scroll=[], overflow=0)
    if not direct(good) or any(direct(good | bad) for bad in (
            dict(inside=False), dict(hits=8), dict(disabled=True), dict(scroll=[1]), dict(overflow=2))):
        raise AssertionError("首屏判定异常")
    for value in (STORY, OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"], "69,600"):
        if not all(sensitive(body) for body in (value, quote(value), json.dumps(value))):
            raise AssertionError("原题或报价外发检测")
    if any(sensitive(BASE+name+"?v=1.18.38") for name in ASSETS):
        raise AssertionError("资源误报")
    after = hashes()
    if before != after or before["ops/test-quick-purchase-browser.py"] != SCRIPT:
        raise AssertionError("自检期间源码更动")
    return dict(status="PASS", mode="offline only", browserRuns=0, script=SCRIPT, sample=sample,
                cases=CASES, labels=LABELS, source=before, sourceAfter=after)


class Purchase(UI["Offers"]):
    def control(self, tag, selector, click=False):
        target = self.page.locator(selector)
        expect(target).to_have_count(1)
        expect(target).to_be_visible()
        hit = target.evaluate(HIT)
        self.data["hits"].append(dict(tag=tag, selector=selector, **hit))
        self.check(tag+" 首屏无滚动且九点可点", direct(hit), True)
        if selector in LABELS and (selector != NEXT or self.page.locator("body").get_attribute("data-page") == "0"):
            self.check(tag+" 文案", hit["label"].removesuffix("→").strip(), LABELS[selector])
        if not click:
            return
        if not direct(hit):
            raise AssertionError(tag+" 无法直接操作，停止以免点到其他入口")
        r = hit["rect"]
        tap = self.page.touchscreen.tap if self.data["width"] == 390 else self.page.mouse.click
        tap(r["left"]+r["width"]/2, r["top"]+r["height"]/2)

    def state(self, tag, page=1, adopted=False, sale=False):
        p = self.page
        expect(p.locator("body")).to_have_attribute("data-page", str(page))
        self.check(tag+" 原编号", UI["order_id"](p), self.data["order"])
        self.check(tag+" 同一助手", p.locator("#tariff-companion").count() == 1 and
                   self.assistant.evaluate("e=>e===document.querySelector('#tariff-companion')"), True)
        row = p.evaluate(SAVED, self.data["order"])
        self.data["states"].append(dict(tag=tag, page=page, **row))
        self.check(tag+" 原话及去向", [row["story"], row["flow"], row["company"]], [STORY, "mainland", ""])
        self.check(tag+" 销售金额空白", [row["sale"], row["actualSale"]], ["", ""])
        if sale:
            self.check(tag+" 仅显式开启本单销售报价", (row["procurement"] or {}).get("lead", {}).get("id"),
                       "own-"+self.data["order"])
        else:
            self.check(tag+" 无销售报价记录", row["procurement"], None)
            self.check(tag+" 未生成销售表单", p.locator(REVENUE).count(), 0)
        if adopted:
            self.check(tag+" 单据模式", row["mode"], "lines")
            self.check(tag+" 单一甲明细", len(row["lines"]), 1)
            for key, value in LINE.items():
                self.check(tag+" 甲明细 "+key, bool(row["lines"]) and
                           UI["same_value"](str(row["lines"][0].get(key)), value), True)
            self.check(tag+" 仅采用甲单据金额", len(row["materials"]) == 1 and
                       all(UI["same_value"](str(v), "69600") for v in [row["amount"], *row["materials"]]), True)
        else:
            self.check(tag+" 未采用无金额或明细", [row["amount"], row["mode"], row["lines"],
                       [v for v in row["materials"] if v != ""]], ["", "", [], []])
        if page == 2:
            expect(p.locator(AMOUNT)).to_be_visible()
            expected = "69600" if adopted else ""
            self.check(tag+" 明示进口金额", UI["same_value"](p.locator(AMOUNT).input_value(), expected), True)
        else:
            self.check(tag+" 未进入进口金额页", p.locator(AMOUNT).is_visible(), False)
        return row

    def company(self):
        p = self.page
        p.goto(BASE+"?journey=new", wait_until="domcontentloaded")
        QA["COMMON"]["skip_opening"](p)
        expect(p.locator("#tariff-companion")).to_have_count(1)
        self.assistant = p.locator("#tariff-companion").element_handle()
        p.locator("#story").fill(STORY)
        expect(p.locator("#story")).to_have_value(STORY)
        expect(p.locator('[data-story-line="import"]')).to_have_attribute("aria-pressed", "true")
        p.wait_for_timeout(300)
        p.evaluate(TRACE)
        self.capture("原题首页", story=STORY)
        self.control("两地成本", ROUTES)
        self.control("询价比价", NEXT, True)
        expect(p.locator("body")).to_have_attribute("data-page", "1")
        expect(p.locator("body")).to_have_attribute("data-stage", "生产企业")
        expect(p.locator('[data-public="company"]:visible')).to_have_value("")
        p.wait_for_timeout(320)
        self.data["order"] = UI["order_id"](p)
        self.state("生产企业")
        self.capture("生产企业", text=p.locator("#work").inner_text())
        expect(p.locator(OPTIONS+" > summary")).to_contain_text("销售去向")
        expect(p.locator(SALE)).to_have_count(1)
        self.check("销售选项默认收起", p.locator(OPTIONS).evaluate("e=>e.open"), False)
        self.check("没有常驻销售入口", p.locator("#work .lead-actions:visible").count(), 0)
        self.check("销售入口文案", p.locator(SALE).text_content().strip(), LABELS[SALE])
        self.control("继续逐项", NEXT)
        self.control("快速询价", QUICK)

    def batch(self, quick):
        p = self.page
        if not quick:
            self.control("逐项进入料件", NEXT, True)
            self.state("原进口料件", 2)
            p.wait_for_timeout(320)
            self.capture("原进口料件")
        self.control("直接比价" if quick else "逐项比价", QUICK if quick else OPEN, True)
        self.step("batch")
        self.shot("首次采购批次", "batch")
        self.state("采购批次", 1 if quick else 2)
        expect(self.dialog.locator("[data-offer-jump]")).to_be_visible()
        path = self.data["path"] = p.evaluate("window.__purchaseTrace()")
        self.check("原题至采购批次的点击次数", len(path["clicks"]), 2 if quick else 3)
        self.check("不绕行其他页面", path["pages"], ["0", "1"] if quick else ["0", "1", "2"])
        if quick:
            expect(self.dialog.locator("[data-offers-close]")).to_contain_text("返回生产企业")
        self.control("取消采购", "[data-offers-close]", True)
        expect(self.dialog).to_have_count(0)
        self.state("取消后", 1 if quick else 2)
        self.capture("取消后返回")

    def preview(self, tag):
        docs = self.dialog.locator("[data-offer-docs]")
        expect(docs).to_be_visible()
        self.check(tag+" 默认不露采用动作", docs.evaluate("e=>e.open"), False)
        docs.locator("summary").click()
        use = docs.locator('[data-offer-use="A"]')
        expect(use).to_be_visible()
        self.check(tag+" 明细明确甲和单据额", "甲" in use.inner_text() and UI["money"](use.inner_text()) == {69600}, True)
        self.check(tag+" 两份报价仍在本单", self.state(tag+"明细")["offers"], OFFER)
        self.shot(tag+"明细", "result")
        use.click()
        self.step("useA")
        confirm = self.dialog.locator('[data-offer-confirm="A"]')
        expect(confirm).to_be_visible()
        self.check(tag+" 明示采用甲", "甲" in self.dialog.locator("#offer-title").inner_text(), True)
        self.check(tag+" 确认只含69600", UI["money"](confirm.inner_text()) == {69600}, True)
        self.check(tag+" 确认页无需补填", self.dialog.locator(".offer-card :is(input,select,textarea):visible").count(), 0)
        self.state(tag+"未确认")
        self.capture(tag+"未确认", text=self.dialog.inner_text())
        return confirm

    def purchase(self):
        p = self.page
        self.control("取消后从原页复开", QUICK, True)
        for step in UI["STEPS"]:
            if step == "result":
                break
            self.fill(step, OFFER)
            self.shot(step, step)
            self.state(step)
            if step == "goal":
                expect(self.dialog.locator("[data-offer-inquire]")).to_be_visible()
            self.dialog.locator("[data-offer-next]").click()
        self.decision("比较两家")
        self.preview("第一次选甲")
        self.dialog.locator('[data-offer-go="result"]').click()
        self.step("result")
        self.state("退回核对")
        self.shot("退回核对", "result")
        confirm = self.preview("再次选甲")
        self.check("确认前始终停在生产企业", p.evaluate("window.__purchaseTrace().pages"), ["0", "1"])
        if not all(c["ok"] for c in self.data["checks"]):
            raise AssertionError("确认前已有失败，停止带入")
        confirm.click()
        expect(self.dialog).to_have_count(0)
        for reload in (False, True):
            tag = "同号刷新" if reload else "仅确认后转到进口料件"
            if reload:
                p.reload(wait_until="domcontentloaded")
                expect(p.locator("#tariff-companion")).to_have_count(1)
                self.assistant = p.locator("#tariff-companion").element_handle()
            row = self.state(tag, 2, adopted=True)
            self.check(tag+" 保留甲乙报价", row["offers"], OFFER)
            self.capture(tag, value=p.locator(AMOUNT).input_value(), text=p.locator("#work").inner_text())
        for key, value in LINE.items():
            field = UI["show_document_field"](p.locator(f'[data-line-num="0"][data-line-field="{key}"]'))
            self.check("页面回读甲明细 "+key, UI["same_value"](field.input_value(), value), True)
        self.state("逐项回读结束", 2, adopted=True)
        self.capture("回读甲单据", value=p.locator(AMOUNT).input_value())

    def sale(self):
        self.control("展开销售去向", OPTIONS+" > summary", True)
        expect(self.page.locator(SALE)).to_be_visible()
        self.state("仅展开销售去向")
        self.capture("销售去向已展开")
        self.control("主动核算销售毛利", SALE, True)
        field = self.page.locator(REVENUE)
        expect(field).to_be_visible()
        expect(field).to_be_focused()
        expect(field).to_have_value("")
        expect(self.dialog).to_have_count(0)
        self.state("销售报价独立单", sale=True)
        self.capture("仅显式开启销售金额", focus=field.evaluate("e=>e.dataset.proc"))

    def run(self):
        self.company()
        case = self.data["case"]
        if case == "sale":
            self.sale()
            return
        self.batch(case == "quick")
        if case == "quick":
            self.purchase()
            self.check("完整十二步", sorted({s["step"] for s in self.data["panels"]}), sorted(UI["STEPS"]))


def exercise(browser, root, width, case, pinned):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, height=844, case=case, browser=browser.version, story=STORY, script=SCRIPT,
                sourceBefore=hashes(), steps=[], panels=[], checks=[], states=[], hits=[], assets={}, errors=[],
                blocked={}, responses=[], unexpected=[])
    page = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(10000)
    QA["serial_assets"](ctx, data)

    def request(req):
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if path not in AUTO["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method+" "+path
            data["blocked"][key] = data["blocked"].get(key, 0)+1
        if (path == "off-origin" or req.method not in {"GET", "HEAD"} or
                sensitive(req.url+"\n"+(req.post_data or ""))):
            data["unexpected"].append([req.method, path])

    def response(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", request)
    ctx.on("response", response)
    page.on("download", lambda _: data["errors"].append("未请求下载"))
    run = Purchase(page, folder, data)
    try:
        run.run()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("异常现场")
    finally:
        ctx.close()
        data["sourceAfter"] = hashes()
        run.check("无外站、写请求或原题外发尝试", data["unexpected"], [])
        run.check("业务请求全被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("逐场实际加载资源", {k:data["assets"].get("/"+k) for k in ASSETS}, {k:pinned[k] for k in ASSETS})
        run.check("全程源码一致", data["sourceBefore"] == pinned == data["sourceAfter"], True)
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, order=data.get("order"), checks=len(data["checks"]), status=data["status"],
                failed=failed, path=data.get("path"), shots=len(data["steps"]), file=folder.name+"/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline-check", action="store_true")
    parser.add_argument("--widths", type=int, nargs="+", choices=(390,1440), default=[390,1440])
    parser.add_argument("--cases", nargs="+", choices=CASES, default=list(CASES))
    args = parser.parse_args()
    root = ROOT / "artifacts" / datetime.now().strftime("task027-ux-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    baseline = offline()
    SAVE(root / "offline.json", baseline)
    if args.offline_check:
        print("PASS offline fixtures only")
        return 0
    index = dict(status="RUNNING", script=SCRIPT, runs=[], before=baseline["source"])
    SAVE(root / "index.json", index)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
            try:
                for width in dict.fromkeys(args.widths):
                    for case in dict.fromkeys(args.cases):
                        index["runs"].append(exercise(browser, root, width, case, index["before"]))
                        SAVE(root / "index.json", index)
            finally:
                browser.close()
    except Exception:
        SAVE(root / "index.json", dict(index, status="ERROR", error=traceback.format_exc(), after=hashes()))
        raise
    runs = index["runs"]
    ids = [r["order"] for r in runs]
    index["distinctOrders"] = all(ids) and len(set(ids)) == len(ids)
    index["savedClicks"] = {}
    for width in dict.fromkeys(args.widths):
        counts = {r["case"]:len(r["path"]["clicks"]) for r in runs if r["width"] == width and r["path"]}
        if "manual" in counts and "quick" in counts:
            index["savedClicks"][str(width)] = counts["manual"] - counts["quick"]
    index["after"] = hashes()
    ok = index["distinctOrders"] and index["before"] == index["after"] and all(r["status"] == "PASS" for r in runs)
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
