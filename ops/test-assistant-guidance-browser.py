"""Visitor-only, synthetic published guidance. --offline-check opens neither Chrome nor a connection."""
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
FX = runpy.run_path(str(OPS / "test-export-exchange-browser.py"))
CAL, QA, QUOTE, BASE, SAVE = (FX[k] for k in ("CAL", "QA", "QUOTE", "BASE", "SAVE"))
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
ASSETS = FX["ASSETS"] + ("studio-export-help.js", "tariff-companion.js", "companion-interaction.js",
                         "export-quote-view.js", "export-receivable-view.js", "tariff-companion.css")
NOTICE = "仅模拟已审公开记录。无站长登录、真实发布、撤回或模型调用。"
ROWS = {
    "funds": dict(id="fixture-cash", revision=1, kind="trade_guide", target="funding_cash", version=1,
                  title="手头的钱已经含首款，怎么填？", fields=["funds"],
                  explanation="手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。"),
    "fixed": dict(id="fixture-fx", revision=1, kind="trade_guide", target="exchange_fixed", version=1,
                  title="这笔已到账的外币算确定了吗？", fields=["fixed"],
                  explanation="只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。"),
}
TARGETS = {"funds": ("#eq-funds", "回到手头资金"), "fixed": ("#eq-fx-fixed", "回到已确定的外币金额")}
OLD_FX = "已到账但还没换，怎么填？"
PANEL = "#companion-panel"
CHIPS = PANEL+" .companion-suggest button"
TOGGLE = "#tariff-companion [data-companion-toggle]"

# Exact same-origin GET in the top-level routes document only. No request routing exceptions,
# credentials, owner endpoints or UI/actions are stubbed. Everything else hits the original isolation.
INIT = r"""(()=>{
  if(window!==top || location.origin!=='http://127.0.0.1:8875' || location.pathname!=='/routes.html')return;
  const rows=__ROWS__, original=window.fetch.bind(window), pending=[], events=[], reads=[];
  let removed='',hold=false;
  const notify=()=>window.dispatchEvent(new CustomEvent('hainan:classroom-published'));
  window.fetch=(input,init={})=>{
    const req=input instanceof Request?input:null;
    const url=new URL(req?req.url:input,document.baseURI);
    if(url.href!==location.origin+'/api/classroom/published' ||
       (init.method||req?.method||'GET').toUpperCase()!=='GET' || init.body!=null || req?.body!=null)
      return original(input,init);
    const data=rows.filter(r=>r.target!==removed);
    reads.push({held:hold,targets:data.map(r=>r.target)});
    const reply=()=>new Response(JSON.stringify({ok:true,tradeGuides:data}),
      {status:200,headers:{'Content-Type':'application/json'}});
    return hold ? new Promise(resolve=>pending.push(()=>resolve(reply()))) : Promise.resolve(reply());
  };
  for(const type of ['focusin','input','change']) document.addEventListener(type,e=>{
    if(e.target.closest?.('#export-quote') && e.target.matches('input,select,textarea'))
      events.push({type,id:e.target.id,closed:!!document.querySelector('#companion-panel')?.hidden});
  },true);
  window.__guideQA=Object.freeze({
    read:()=>({reads,events,pending:pending.length}),
    reset:()=>{events.length=0;},
    delay:()=>{hold=true;notify();},
    withdraw:key=>{removed=key;hold=false;notify();},
    release:()=>{for(const done of pending.splice(0))done();}
  });
})();""".replace("__ROWS__", json.dumps(list(ROWS.values()), ensure_ascii=False))


def hashes():
    return {name: sha256((ROOT / name).read_bytes()).hexdigest()
            for name in (*ASSETS, "routes.html", "index.html", "server.py", "ops/test-assistant-guidance-browser.py",
                         "ops/test-export-exchange-browser.py", "ops/test-auto-quote-browser.py",
                         "ops/test-qa-assistant-browser.py", "ops/test-export-calendar-browser.py")}


def valid_chips(case, chips, active):
    expected = [ROWS[case]["title"]] if active else []
    reviewed = [text for text in chips if any(text == row["title"] for row in ROWS.values())]
    return (1 <= len(chips) <= 3 and len(set(chips)) == len(chips) and reviewed == expected
            and (not active or case != "fixed" or OLD_FX not in chips))


def markers(packet):
    labels = FX["markers"](packet)
    plain = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    if any(row[key] in plain for row in ROWS.values() for key in ("title", "explanation")):
        labels.append("已审原题或说明")
    if re.search(r"(?<!\d)(?:60,?000|2,?400|12,?000)(?!\d)", plain):
        labels.append("资金或实收金额")
    return labels


def offline():
    before = hashes()
    base = FX["offline"]()
    if (BASE != "http://127.0.0.1:8875/" or any("/"+name not in QUOTE["PUBLIC"] for name in ASSETS)
            or any(path.startswith("/api/") for path in QUOTE["PUBLIC"])):
        raise AssertionError("仅允许本机静态白名单")
    spec = (ROOT / "docs/dev/tasks/TASK-027-guidance.md").read_text("utf-8-sig")
    for case, row in ROWS.items():
        if set(row) != {"id", "revision", "kind", "target", "version", "title", "fields", "explanation"}:
            raise AssertionError("公开记录字段越界")
        if not all(text in spec for text in (row["title"], row["explanation"], row["target"], *TARGETS[case])):
            raise AssertionError("请核对原题 "+case)
        title = row["title"]
        for text in (title, row["explanation"], "60000", "2,400", "12000"):
            if not all(markers(body) for body in (text, quote(text), json.dumps(text))):
                raise AssertionError("原题或金额外发检测")
        if not valid_chips(case, [title, "另一问"], True) or not valid_chips(case, ["另一问"], False):
            raise AssertionError(case)
        if (valid_chips(case, [title], False) or valid_chips(case, [title, "甲", "乙", "丙"], True)
                or valid_chips(case, [r["title"] for r in ROWS.values()], True)
                or valid_chips(case, [title, title], True)):
            raise AssertionError("建议题判定异常")
    if valid_chips("fixed", [ROWS["fixed"]["title"], OLD_FX], True):
        raise AssertionError("固定金额重复建议")
    after = hashes()
    if before != after or before["ops/test-assistant-guidance-browser.py"] != SHA:
        raise AssertionError("自检期间源码更动")
    return dict(simulation=NOTICE, mode="offline", browserRuns=0, testSHA256=SHA, exchangeSHA256=base["testSHA256"],
                story=base["stories"]["T"], order=base["orders"]["T"], fakeReceipt=base["receipts"]["T"],
                publicRows=ROWS, source=before, sourceAfter=after, initSHA256=sha256(INIT.encode()).hexdigest())


class Guidance(FX["ExchangeRun"]):
    def start(self):
        self.case = self.data["case"]
        self.row = ROWS[self.case]
        self.target, self.label = TARGETS[self.case]
        self.dialog = self.page.locator(PANEL)
        self.prepare("T", FX["RECEIPTS"]["T"])
        if self.case == "funds":
            self.host.locator('[data-eq-task="funding"]').click()
            expect(self.host).to_have_attribute("data-export-step", "funding")
            self.values = {"eq-deposit": "20", "eq-funds": "60000"}
        else:
            self.open_manual()
            self.screen("fixed", ["fixed", "cny"])
            self.values = {"eq-fx-fixed": "2400", "eq-fx-cny": "18720.00"}
            for key, value in self.values.items():
                self.page.locator("#"+key).fill(value)
            self.input("cny").press("Tab")
        self.record("手填完成")

    def record(self, tag):
        self.unchanged(tag)
        self.check(tag+" 仍在原步", self.host.get_attribute("data-export-step"),
                   "funding" if self.case == "funds" else "exchange")
        if self.case == "fixed":
            self.check(tag+" 仍在固定金额", self.fx.get_attribute("data-fx-step"), "fixed")
        expect(self.page.locator(self.target)).to_be_visible()
        fields = self.host.locator(":is(input,select,textarea):visible").evaluate_all(
            "es=>Object.fromEntries(es.map(el=>[el.id,el.value]))")
        self.check(tag+" 只问该步且值不变", fields, self.values)
        self.check(tag+" 至多三栏", self.host.locator(":is(input,select,textarea):visible").count() <= 3, True)
        self.check(tag+" 页面无横向溢出", self.page.evaluate(
            "document.documentElement.scrollWidth<=innerWidth+1"), True)
        self.capture(tag, fields=fields, focus=self.page.evaluate("document.activeElement.id"),
                     panel=self.dialog.is_visible(), suggestions=self.page.locator(CHIPS).all_text_contents(),
                     simulation=self.page.evaluate("window.__guideQA.read()"))

    def chips(self, tag, active):
        texts = self.page.locator(CHIPS).all_text_contents()
        self.check(tag+" 当前页至多三问且无跨题", valid_chips(self.case, texts, active), True)
        return texts

    def chat(self):
        if not self.dialog.is_visible():
            self.page.locator(TOGGLE).click()
        expect(self.dialog).to_be_visible()

    def ask_guide(self, tag):
        self.chat()
        chip = self.dialog.locator(".companion-suggest").get_by_role("button", name=self.row["title"], exact=True)
        expect(chip).to_have_count(1, timeout=2500)
        self.chips(tag, True)
        self.page.evaluate("window.__guideQA.reset()")
        turns = self.dialog.locator(".companion-turn")
        count = turns.count()
        chip.click()
        expect(turns).to_have_count(count+1)
        turn = turns.last
        expect(turn.locator(".companion-source")).to_contain_text("本机")
        self.check(tag+" 原题", turn.locator(".companion-question").inner_text(), self.row["title"])
        self.check(tag+" 已审答复逐字一致", turn.locator(".companion-answer").inner_text(), self.row["explanation"])
        buttons = self.dialog.locator("[data-trade-next]:visible")
        self.check(tag+" 仅末轮定位", buttons.evaluate_all("es=>es.map(e=>e.dataset.tradeNext)"), ["focus-"+self.case])
        button = turn.locator('[data-trade-next="focus-'+self.case+'"]')
        expect(button).to_be_visible()
        self.check(tag+" 动作文字", button.inner_text().removesuffix(" →"), self.label)
        button.scroll_into_view_if_needed()
        hit = button.evaluate(CAL["HIT"])
        self.check(tag+" 定位按钮九点可点", hit["inside"] and hit["hits"] == 9 and not hit["disabled"], True)
        self.check(tag+" 回答不自动移焦或写入", self.page.evaluate("window.__guideQA.read().events"), [])
        self.record(tag+"待用户点击")
        self.steps[-1]["hit"] = hit
        return button.element_handle()

    def blocked(self, button, tag):
        self.chat()
        self.page.evaluate("window.__guideQA.reset()")
        # A detached historical node is only replayed as a negative test. Positive delivery always uses a real click.
        live = button.evaluate("el=>el.isConnected && !!el.getClientRects().length && !el.disabled")
        if live:
            button.click()
        else:
            button.evaluate("el=>el.click()")
        self.page.wait_for_timeout(220)
        self.check(tag+" 未收起对话", self.dialog.is_visible(), True)
        self.check(tag+" 无字段焦点或写入", self.page.evaluate("window.__guideQA.read().events"), [])
        self.check(tag+" 未定位", self.page.locator(self.target).evaluate("el=>document.activeElement===el"), False)
        self.record(tag)
        self.steps[-1]["replay"] = "visible-click" if live else "inactive-node-negative-only"

    def visit_again(self):
        previous = self.ask_guide("上一轮")
        old = self.ask_guide("换页前")
        self.blocked(previous, "非末轮入口失效")
        self.close_chat()
        if self.case == "funds":
            self.field("next").click()
            expect(self.host).to_have_attribute("data-export-step", "result")
            back = self.field("back")
        else:
            self.action("next").click()
            expect(self.fx).to_have_attribute("data-fx-step", "rate")
            back = self.action("back")
        self.chips("离开原步", False)
        self.unchanged("离开原步")
        self.capture("离开原步", suggestions=self.page.locator(CHIPS).all_text_contents())
        back.click()
        expect(self.page.locator(self.target)).to_be_visible()
        self.blocked(old, "回原步旧入口失效")

    def withdraw(self):
        old = self.ask_guide("模拟撤回前")
        self.page.evaluate("window.__guideQA.delay()")
        self.page.wait_for_function("window.__guideQA.read().pending>0", timeout=2000)
        self.page.evaluate("key=>window.__guideQA.withdraw(key)", self.row["target"])
        self.page.wait_for_function("window.__guideQA.read().reads.at(-1).held===false", timeout=2000)
        self.page.wait_for_timeout(220)
        self.chips("模拟撤回", False)
        self.record("模拟撤回等待旧响应")
        self.page.evaluate("window.__guideQA.release()")
        self.page.wait_for_timeout(220)
        texts = self.chips("旧响应迟到", False)
        if self.case == "fixed":
            self.check("恢复内置换汇问题", OLD_FX in texts, True)
        self.blocked(old, "模拟撤回后旧入口失效")

    def exercise(self):
        self.start()
        old = self.ask_guide("首次")
        old.click()
        expect(self.dialog).to_be_hidden()
        self.page.wait_for_timeout(220)
        expect(self.page.locator(self.target)).to_be_focused()
        self.check("先关面板再聚焦且无写入", self.page.evaluate("window.__guideQA.read().events"),
                   [dict(type="focusin", id=self.target[1:], closed=True)])
        self.record("定位完成")
        hit = self.page.locator(self.target).evaluate(CAL["HIT"])
        self.steps[-1]["hit"] = hit
        self.check("定位后字段可见且九点命中", hit["inside"] and hit["hits"] == 9 and not hit["disabled"], True)
        self.blocked(old, "已用入口不能重放")
        self.visit_again()
        self.withdraw()
        self.close_chat()
        self.record("结束复核")
        self.data["fixture"] = self.page.evaluate("window.__guideQA.read()")
        self.check("已审记录仅在页面内存撤回，旧请求均已释放", self.data["fixture"]["pending"], 0)
        self.check("最后返回的公开清单不含本题", self.row["target"] in self.data["fixture"]["reads"][-1]["targets"], False)


def exercise(browser, root, width, case, pinned):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(simulation=NOTICE, width=width, case=case, browser=browser.version, testSHA256=SHA,
                sourceBefore=hashes(), orders={}, steps=[], checks=[], assets={}, errors=[], markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    page.add_init_script(script=INIT)
    run = Guidance(page, folder, data)

    def observe(req):
        packet = req.url + "\n" + (req.post_data or "")
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        labels = markers(packet)
        if path not in QUOTE["PUBLIC"] or req.method not in ("GET", "HEAD"):
            blocked = data.setdefault("blockedAttempts", {})
            key = req.method+" "+path
            blocked[key] = blocked.get(key, 0)+1
        if path == "off-origin" or labels or path == "/api/assistant/turn" or req.method not in ("GET", "HEAD"):
            data["markers"].append(dict(path=path, method=req.method, labels=labels))

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    page.on("download", lambda _: data["errors"].append("非预期下载"))
    try:
        run.exercise()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        data["sourceAfter"] = hashes()
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("无外发标记或写请求", data["markers"], [])
        run.check("一场一个虚构编号", len(data["orders"]), 1)
        run.check("逐场静态加载指纹", {k: data["assets"].get("/"+k) for k in ASSETS},
                  {k: pinned[k] for k in ASSETS})
        run.check("整批与逐场源码一致", pinned == data["sourceBefore"] == data["sourceAfter"], True)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                screenshots=len(data["steps"]), orders=list(data["orders"]), file=folder.name+"/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--cases", nargs="+", choices=tuple(ROWS), default=list(ROWS))
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = ROOT / "artifacts" / datetime.now().strftime("task027-ux-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    baseline = offline()
    SAVE(root / "offline.json", baseline)
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", simulation=NOTICE, assets={}, runs=[], testSHA256=SHA, before=baseline["source"])
    try:
        routes = (ROOT / "routes.html").read_text("utf-8-sig")
        if any(name not in routes for name in ASSETS):
            raise RuntimeError("静态资源尚未接入路线页")
        CAL["preflight"](index["assets"])
    except (OSError, RuntimeError) as exc:
        SAVE(root / "index.json", dict(index, status="BLOCKED", reason=str(exc)))
        print("BLOCKED", exc)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, root, width, case, index["before"]))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for row in index["runs"] for oid in row["orders"]]
    index["after"] = hashes()
    index["distinctOrders"] = len(set(ids)) == len(ids) == len(index["runs"])
    ok = index["before"] == index["after"] and index["distinctOrders"] and all(
        row["status"] == "PASS" for row in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
