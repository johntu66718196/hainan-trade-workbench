"""用虚构出口询单走本机 8875 的可见页面。记录实际点击前的首屏，不以滚动后可点代替。"""
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import runpy
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from film import skip_opening

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
UX = runpy.run_path(str(OPS / "test-companion-ux-browser.py"))
BASE = "http://127.0.0.1:8875/"
STORY = ("从广东采购600只不锈钢球阀成品，不在海南加工，经海南转运出口新加坡，"
         "客户还价每只20欧元，要求16天内送到裕廊仓，预付20%，这单能接吗？")
QUESTIONS = ("客户预付20%，我手上有6万元周转，这单能接吗？", "客户预付能谈到25%呢？")
A = dict(labelA="深圳直发", scopeA="partial", feeA="4200")
B = dict(labelB="广东经海南集拼", scopeB="full", feeB="6900")
CARGO = dict(item="不锈钢球阀", place="裕廊仓")
OFFER = dict(via="B", offer="20", until="2033-01-02")
TERMS = dict(basis="按只计价，送至裕廊仓", start="预付款到账且图纸确认", payment="预付20%，验收后45天付清")
FILES = ("index.html", "routes.html", "voyage.js", "story-intake.js", "export-steps.js", "export-steps.css",
         "export-quote.js", "export-quote.css", "export-quote-view.js", "export-quote-assistant.js",
         "export-quote-context.js", "export-correspondence.js", "trade-correspondence.js",
         "trade-reply-check.js", "tariff-companion.css", "tariff-companion.js", "companion-interaction.js")


def hashes():
    return {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES}


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), "utf-8")


def amount_position(answer, amount):
    # 对话框内部可单独滚动。整段回答已经渲染，不表示用户一眼就能看到缺口。
    return answer.evaluate("""(el,amount)=>{
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      let at=el.textContent.indexOf(amount),n;
      if(at<0)return null;
      while((n=walker.nextNode())&&at>=n.length)at-=n.length;
      if(!n)return null;
      const range=new Range();
      range.setStart(n,at);
      let end=at+amount.length;
      while(n&&end>n.length){end-=n.length;n=walker.nextNode();}
      if(!n)return null;
      range.setEnd(n,end);
      const r=range.getBoundingClientRect();
      let top=0,bottom=innerHeight;
      for(let e=el;e;e=e.parentElement){
        if(getComputedStyle(e).overflowY==='visible')continue;
        const b=e.getBoundingClientRect();
        top=Math.max(top,b.top);bottom=Math.min(bottom,b.bottom);
      }
      return {amount,at:Math.round(r.top),end:Math.round(r.bottom),clip:[top,bottom],
        inView:r.top>=top&&r.bottom<=bottom,mouseX:r.left+r.width/2};
    }""", amount)


def observe(page, selector):
    return page.evaluate("""async selector=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const one=s=>document.querySelector(s);
      const visible=e=>e&&e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&
        !e.closest('[hidden]')&&e.getClientRects().length;
      const all=s=>[...document.querySelectorAll(s)].filter(visible);
      const host=one('#export-quote'),dock=one('#tariff-companion').getBoundingClientRect();
      const box=r=>[r.left,r.top,r.right,r.bottom].map(Math.round);
      function point(el){
        if(!visible(el))return null;
        const r=el.getBoundingClientRect();
        let hits=0;
        for(const x of [.12,.5,.88])for(const y of [.15,.5,.85]){
          if(el.contains(document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)))hits++;
        }
        return {key:el.id||el.dataset.eqTask||el.dataset.eqStep||el.dataset.action||el.tagName,
          text:el.matches('textarea,select,input')?el.value:el.innerText.trim(),box:box(r),hits,
          inView:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,
          overlap:!one('#tariff-companion').contains(el)&&r.left<dock.right&&dock.left<r.right&&
            r.top<dock.bottom&&dock.top<r.bottom};
      }
      const scope=host?'#export-quote':'#work';
      const root=host||one('#work');
      const page=host?.closest('.page');
      return {step:host?.dataset.exportStep||'story',title:(one('#eq-title')||one('#title'))?.innerText,
        scrollArea:page?{rect:box(page.getBoundingClientRect()),offset:page.scrollTop,
          height:page.scrollHeight,overflow:getComputedStyle(page).overflowY}:null,
        scrollY,width:document.documentElement.scrollWidth,viewport:[innerWidth,innerHeight],
        height:document.documentElement.scrollHeight,dock:box(dock),tip:point(one('.companion-invitation p')),
        primary:selector?point(one(selector)):null,
        fields:all(scope+' :is(input,select,textarea)').map(point),
        actions:all(scope+' :is(button,summary),#controls [data-action=routes]').map(point),
        summary:point(one('#eq-summary')),warning:point(one('#letter-warning')),
        body:root.innerText,active:document.activeElement.id};
    }""", selector)


class Audit:
    def __init__(self, page, folder, errors):
        self.p, self.folder = page, folder
        self.rows, self.writes, self.clicks = [], [], []
        self.data = dict(story=STORY, screens=self.rows, entries=self.writes, clicks=self.clicks,
                         errors=errors, checks=[], replies=[])
        self.oid = None

    def check(self, label, ok):
        self.data["checks"].append(dict(label=label, ok=bool(ok)))

    def shot(self, tag, selector=None):
        view = observe(self.p, selector)
        name = f"{len(self.rows)+1:02}-{tag}.png"
        self.p.screenshot(path=self.folder / name, animations="disabled")
        self.rows.append(dict(tag=tag, file=name, clickCount=len(self.clicks), selector=selector, **view))
        if self.oid:
            self.check(tag+" 同单", parse_qs(urlsplit(self.p.url).query).get("order") == [self.oid])
        write(self.folder / "audit.json", self.data)
        return view

    def click(self, tag, selector, target=None):
        view = self.shot(tag, selector)
        item = view["primary"]
        if item is None:
            raise AssertionError(f"{tag} 缺少可见操作 {selector}")
        self.clicks.append(dict(tag=tag, label=item["text"], target=target,
                                direct=item["inView"] and item["hits"] == 9 and not item["overlap"]))
        # 记录首屏后才允许 Playwright 像用户一样滚动到控件。不暂停助手，不强制穿透点击。
        element = self.p.locator(selector)
        if self.p.viewport_size["width"] < 600:
            element.tap()
        else:
            element.click()
        if target:
            expect(self.p.locator("#export-quote")).to_have_attribute("data-export-step", target)

    def enter(self, tag, values, prefix="eq-"):
        for key, value in values.items():
            field = self.p.locator("#" + prefix + key)
            expect(field).to_be_visible()
            previous = field.input_value()
            self.writes.append(dict(tag=tag, field=prefix+key, before=previous, wanted=value,
                                    changed=previous != value))
            if value == previous:
                continue
            if field.evaluate("el=>el.tagName==='SELECT'"):
                field.select_option(value)
            else:
                field.fill(value)
            expect(field).to_have_value(value)

    def advance(self, tag, target, values=None, prefix="eq-"):
        if values:
            self.enter(tag, values, prefix)
        self.click(tag, "#eq-next", target)

    def task(self, tag, action, target):
        self.click(tag, f'[data-eq-task="{action}"]', target)

    def ask(self):
        p = self.p
        self.click("open-chat", "[data-companion-toggle]")
        panel = p.locator("#companion-panel")
        expect(panel).to_be_visible()
        for question, first, second in zip(QUESTIONS, ("62,580", "57,900"), ("2,580", "2,100")):
            rate = "20" if not self.data["replies"] else "25"
            turns = panel.locator(".companion-turn")
            count = turns.count()
            panel.locator("#companion-question").fill(question)
            self.click("ask-"+rate, "#companion-panel [data-companion-send]")
            expect(turns).to_have_count(count+1)
            last = turns.last
            expect(last.locator(".companion-question")).to_contain_text(question)
            source, answer = last.locator(".companion-source"), last.locator(".companion-answer")
            expect(answer).not_to_have_text("")
            expect(source).not_to_contain_text("正在")
            reply = answer.inner_text()
            result = dict(question=question, answer=reply, source=source.inner_text())
            self.data["replies"].append(result)
            self.check(rate+" 原句本机回答", "本机" in source.inner_text())
            self.check(rate+" 资金金额", first in reply and second in reply)
            self.shot("answer-"+rate)
            box = result["initial"] = amount_position(answer, second)
            if box and not box["inView"]:
                top, bottom = box["clip"]
                p.mouse.move(box["mouseX"], (top+bottom)/2)
                p.mouse.wheel(0, round(box["at"]-(top+bottom)/2))
                self.shot("amount-"+rate)
                result["scrolled"] = amount_position(answer, second)
        self.click("return-from-chat", "[data-companion-toggle]")
        expect(panel).to_be_hidden()

    def preview(self, tag):
        if self.p.locator("#letter-review").is_visible():
            self.click(tag+"-review", "#letter-review")
        expect(self.p.locator("#letter-preview")).to_be_visible()
        return self.p.locator("#letter-preview").inner_text()

    def copy(self, tag):
        text = self.preview(tag)
        if not self.p.evaluate("navigator.clipboard===window.auditClipboard"):
            raise AssertionError("隔离剪贴板未接管")
        self.p.evaluate("window.auditText=null")
        self.click(tag+"-copy", "#letter-copy")
        self.p.wait_for_function("window.auditText!==null")
        captured = self.p.evaluate("window.auditText")
        (self.folder / f"{tag}.txt").write_text(captured, "utf-8")
        self.check(tag+" 复制逐字一致", captured == text)
        self.check(tag+" 外发必备信息", all(k in text for k in (
            CARGO["item"], CARGO["place"], "600", "EUR 20.00", "EUR 12,000.00",
            OFFER["until"], TERMS["start"], TERMS["payment"], "16")))
        self.check(tag+" 对外隔离", all(k not in text for k in (
            "毛利", "成本", "底价", "内部核对", "缺口", "垫资", "60,000", "60000", "2,580", "62,580",
            "7.80", "72,000", "72000", "6,900", "12,300", A["labelA"], B["labelB"])))
        self.shot(tag+"-copied")
        return captured

    def reply_path(self, prefix, revisit=False):
        self.task(prefix+"-start", "letter", "recipient")
        self.advance(prefix+"-recipient", "cargo", dict(kind="customer", lang="zh"), "letter-")
        self.advance(prefix+"-cargo", "offer", CARGO, "letter-")
        self.advance(prefix+"-offer", "terms", OFFER, "letter-")
        self.advance(prefix+"-terms", "preview", TERMS, "letter-")
        if revisit:
            self.check("回到草稿无需重填", not any(x["changed"] for x in self.writes
                                             if x["tag"].startswith(prefix+"-")))
        return self.copy(prefix)

    def breakdown(self, tag):
        self.click(tag+"-expand", "#eq-breakdown > summary")
        expect(self.p.locator("#eq-result-B")).to_be_visible()
        self.shot(tag+"-details", "#eq-result-B")
        panel = self.p.locator("#eq-result-B")
        panel.scroll_into_view_if_needed()
        self.shot(tag+"-route-B", "#eq-result-B")
        self.click(tag+"-collapse", "#eq-breakdown > summary")
        return self.p.locator("#eq-result-B").text_content()

    def run(self):
        p = self.p
        p.goto(BASE+"?journey=new", wait_until="domcontentloaded")
        self.data["skippedFilm"] = skip_opening(p)
        expect(p.locator("#story")).to_be_visible()
        self.shot("empty", "#story")
        p.locator("#story").fill(STORY)
        expect(p.locator("#story")).to_have_value(STORY)
        expect(p.locator('[data-story-line="export"]')).to_have_attribute("aria-pressed", "true")
        self.click("story", '#controls [data-action="routes"]')
        p.wait_for_url("**/routes.html?order=*")
        self.oid = parse_qs(urlsplit(p.url).query)["order"][0]
        self.data["order"] = self.oid
        expect(p.locator("#export-quote")).to_have_attribute("data-export-step", "home")
        self.task("landing", "quote", "batch")
        self.shot("before-quantity", "#eq-next")
        self.advance("quantity", "price", dict(qty="600", unit="只"))
        self.shot("before-price", "#eq-next")
        self.advance("price", "cost", dict(currency="EUR", price="20", fx="7.80"))
        self.advance("cost", "routeA", dict(goods="72000", common="2400", target="12"))
        self.advance("route-A", "result", A)
        self.task("only-A", "timing", "time")
        self.shot("before-timing", "#eq-next")
        self.advance("timing", "routeA", dict(deadline="16", daysA="14", daysB="16"))
        self.advance("route-A-again", "routeB", A)
        self.advance("route-B", "result", B)
        self.shot("delivery", '[data-eq-task="letter"]')
        self.check("B 毛利可查", "12,300" in self.breakdown("decision"))
        initial = self.reply_path("first")
        self.click("back-to-terms", "#eq-back", "terms")
        self.advance("return-to-preview", "preview", TERMS, "letter-")
        self.check("回退再前进正文不变", initial == self.preview("return"))
        self.ask()
        self.check("追问不改草稿", initial == self.preview("after-chat"))
        self.click("leave-letter", "#eq-home", "home")
        self.task("saved-results", "result", "result")
        self.task("choose-funding", "funding", "funding")
        self.shot("before-funds", "#eq-next")
        self.advance("funds", "result", dict(deposit="20", funds="60000"))
        result = self.shot("cash", '[data-eq-task="letter"]')
        self.check("结果资金缺口", "2,580" in result["summary"]["text"])
        money = self.breakdown("funding")
        self.check("B 费用、毛利与现金缺口", all(x in money for x in ("81,300", "12,300", "62,580", "2,580")))
        self.check("内部垫资不改变对外正文", initial == self.reply_path("again", True))
        self.data["mainClicks"] = len(self.clicks)
        # 单独查快捷入口，不改变前面从首句到再次取稿的操作计数。
        self.click("jump", "#eq-jump > summary")
        self.click("jump-to-funds", '[data-eq-step="funding"]', "funding")
        self.advance("jump-values", "preview", dict(deposit="20", funds="60000"))
        self.shot("jump-return", "#letter-copy")
        self.check("从草稿改垫资返回同一正文", initial == self.preview("jump"))
        self.check("每个业务步骤至多三栏", max(len(s["fields"]) for s in self.rows) <= 3)
        self.check("全程无横向溢出", all(s["width"] <= s["viewport"][0] for s in self.rows))


def main():
    if UX["BASE"] != BASE:
        raise SystemExit("只允许 8875 本机白名单")
    folder = ROOT / "artifacts" / ("task027-ux-"+datetime.now().strftime("%H%M%S%f"))
    folder.mkdir(parents=True)
    print(folder.relative_to(ROOT), flush=True)
    log = dict(start=hashes(), runs=[])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in (390, 1440):
            path = folder / str(width)
            path.mkdir()
            errors = []
            page = UX["quote"]["isolated_page"](browser, width, BASE, errors)
            page.route("**/*", UX["serial_assets"])
            page.set_default_timeout(7000)
            page.add_init_script("""window.auditClipboard=Object.freeze({writeText:async text=>{window.auditText=text}});
              Object.defineProperty(navigator,'clipboard',{value:window.auditClipboard});""")
            audit = Audit(page, path, errors)
            try:
                audit.run()
            except Exception as exc:
                errors.append(repr(exc)[:750])
                if not page.is_closed():
                    page.screenshot(path=path / "failure.png", animations="disabled")
            finally:
                page.context.close()
            failed = [item["label"] for item in audit.data["checks"] if not item["ok"]]
            write(path / "audit.json", audit.data)
            result = dict(width=width, screens=len(audit.rows), clicks=len(audit.clicks), errors=errors, failed=failed)
            log["runs"].append(result)
            log["end"] = hashes()
            write(folder / "index.json", log)
            print(result, flush=True)
        browser.close()
    if log["start"] != log["end"] or any(x["errors"] or x["failed"] for x in log["runs"]):
        raise SystemExit("校验失败或运行时文件变化，请核对 index.json")


if __name__ == "__main__":
    main()
