"""TASK-027. Read-only site help on the isolated home page. --offline-check opens no browser or connection."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from unicodedata import normalize
from urllib.parse import unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
OPEN = runpy.run_path(str(OPS / "test-opening-terms-browser.py"))
BASE, QA, QUOTE, SAVE, CAL = (OPEN[k] for k in ("BASE", "QA", "QUOTE", "SAVE", "CAL"))
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
QUESTION = "现在除了进口货物在海南加工再到内地以外，还有其他的功能么？"
CASES = {"empty": "", "draft": OPEN["STORIES"]["F"]}
NOTICE = "仅验证隔离环境的连接提示和本站静态说明。未连接模型或业务服务。"
SPEC = "docs/dev/tasks/TASK-027-site-help.md"
CATALOG = "assistant-site-index.json"
ASSETS = OPEN["HOME"] + ("companion-actions.js", "companion-interaction.js", "tariff-companion.css")
GROUPS = (("sale", "timing", "funds"), ("inquiry", "purchase", "island"), ("exchange", "balance"))
SEARCH = {"出口毛利":"sale", "算报价和毛利":"sale", "垫资":"funds", "收汇":"exchange", "换汇":"exchange",
          "供应商询价":"inquiry", "到厂比价":"purchase"}
PANEL = "#companion-panel"
TOOLS = "#assistant-site-tools"
ITEMS = "[data-guide-item]"
FORBIDDEN = "a,input,select,textarea,form,[contenteditable=true],[role=link],[role=button]:not(button),[onclick]:not(button)"
HOME = """() => {
  const book=JSON.parse(localStorage.getItem('hainan_trade_desk_v16')||'null');
  const state=JSON.parse(localStorage.getItem('hainan-trade-voyage-v20')||'{}');
  const fields=[...document.querySelectorAll('#work :is(input,select,textarea)')]
    .filter(e=>!e.closest('#tariff-companion')).map(e=>[e.id||e.name,e.value,e.checked??null]);
  return {page:document.body.dataset.page,url:location.href,order:new URL(location.href).searchParams.get('order'),
    count:book?.orders?.length??0,story:document.querySelector('#story').value,fields,
    progress:[state.story||'',state.orderId||'',state.acceptedStory||'',state.openingDraftId||''],
    selected:[...document.querySelectorAll('[data-story-line][aria-pressed=true]')].map(e=>e.dataset.storyLine),
    recommendation:document.querySelector('#story-line-recommendation')?.textContent||''};
}"""


def hashes():
    return {key:sha256((ROOT/key).read_bytes()).hexdigest() for key in (
        *ASSETS, CATALOG, SPEC, "index.html", "server.py", "ops/test-site-features-browser.py",
        "ops/test-opening-terms-browser.py", "ops/test-auto-quote-browser.py", "ops/test-qa-assistant-browser.py")}


def expected():
    spec = (ROOT/SPEC).read_text("utf-8-sig")
    rows = json.loads(re.search(r"```json\s*(.*?)```", spec, re.S)[1])
    by_key = {row["capability"]:row for row in rows}
    keys = [key for group in GROUPS for key in group]
    if QUESTION not in spec or len(rows) != 8 or len(set(keys)) != 8 or set(keys) != set(by_key):
        raise AssertionError("请核对原问、三组与八条说明")
    for row in rows:
        if set(row) != {"capability", "title", "id", "path", "keys", "tip"} or not all(row.values()):
            raise AssertionError("说明缺字段或夹带其他操作")
    for term, key in SEARCH.items():
        if not any(term in by_key[key][field] for field in ("title", "keys", "path")):
            raise AssertionError(term)
    return by_key


def catalog_matches(rows, guides):
    features = [r for r in rows if "capability" in r]
    return len(features) == len(guides) and {r["capability"]:r for r in features} == guides


def public_question(packet):
    try:
        body = json.loads(packet)
    except (TypeError, ValueError):
        return False
    return (isinstance(body, dict) and set(body) == {"kind", "scene", "question"}
            and body["kind"] == "resolve" and body["scene"] == "journey" and isinstance(body["question"], str)
            and normalize("NFKC", body["question"]) == normalize("NFKC", QUESTION))


def offline():
    before = hashes()
    if BASE != "http://127.0.0.1:8875/" or any(k.startswith("/api/") for k in QUOTE["PUBLIC"]):
        raise AssertionError("静态白名单越界")
    html = (ROOT/"index.html").read_text("utf-8-sig")
    if any("/"+k not in QUOTE["PUBLIC"] or k not in html for k in ASSETS) or "/"+CATALOG not in QUOTE["PUBLIC"]:
        raise AssertionError("静态目录或首页脚本不在原白名单")
    guides = expected()
    rows = list(guides.values())
    if not catalog_matches(rows, guides) or any(catalog_matches(bad, guides) for bad in (
            rows[1:], rows + rows[:1], rows[1:] + [dict(rows[0], action="open")],
            rows[1:] + [dict(rows[0], tip="其他说明")], rows[1:] + rows[1:2])):
        raise AssertionError("目录错误未识别")
    public = dict(scene="journey", kind="resolve", question=normalize("NFKC", QUESTION))
    if (not public_question(json.dumps(public)) or public_question(json.dumps(public | {"story":CASES["draft"]}))
            or public_question(json.dumps(public | {"question":QUESTION[:-1]}))
            or OPEN["markers"](json.dumps(public)) or not OPEN["markers"](json.dumps(CASES["draft"]))):
        raise AssertionError("公开问题和虚构订单隔离判定异常")
    ready = catalog_matches(json.loads((ROOT/CATALOG).read_text("utf-8-sig")), guides)
    after = hashes()
    if before != after or before["ops/test-site-features-browser.py"] != SHA:
        raise AssertionError("自检期间源码更动")
    return dict(mode="offline only", browserRuns=0, script=SHA, fixtures="PASS", rootCatalogMatches=ready,
                notice=NOTICE, question=QUESTION, cases=CASES, groups=GROUPS, search=SEARCH, guides=guides,
                source=before, sourceAfter=after)


class SiteHelp(OPEN["Opening"]):
    def unchanged(self, label):
        p = self.page
        self.check(label+" 网址、首页、原描述、推荐、表单与未编号状态不变", p.evaluate(HOME), self.baseline)
        self.check(label+" 仍为同一助手", self.assistant.evaluate(
            "e=>e===document.querySelector('#tariff-companion') && document.querySelectorAll('#tariff-companion').length===1"), True)
        self.check(label+" 未出现带填或撤销", p.locator("[data-trade-fill]:visible,[data-trade-undo]:visible").count(), 0)
        self.check(label+" 未横向溢出", p.evaluate("""() => {
          const tools=document.getElementById('assistant-site-tools');
          return document.documentElement.scrollWidth<=innerWidth+1 && (!tools||tools.hidden||tools.scrollWidth<=tools.clientWidth+1);
        }"""), True)

    def button(self, target, label, click=True):
        expect(target).to_have_count(1)
        expect(target).to_be_visible()
        first = target.evaluate(CAL["HIT"])
        if not first["inside"] or first["hits"] != 9:
            target.scroll_into_view_if_needed()
        hit = target.evaluate(CAL["HIT"])
        if not hit["inside"] or hit["hits"] != 9:
            target.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})")
            hit = target.evaluate(CAL["HIT"])
        ok = hit["inside"] and hit["hits"] == 9 and not hit["disabled"]
        self.data["hits"].append(dict(label=label, click=click, initial=first, final=hit))
        self.check(label+" 九点可点", ok, True)
        if not click:
            return
        if not ok:
            raise AssertionError(label+" 被遮挡，停止点击")
        r = hit["rect"]
        tap = self.page.touchscreen.tap if self.data["width"] < 600 else self.page.mouse.click
        tap(r["left"]+r["width"]/2, r["top"]+r["height"]/2)

    def ask_original(self):
        p = self.page
        panel = self.panel
        self.button(p.locator("[data-companion-toggle]"), "打开原助手")
        expect(panel).to_be_visible()
        turns = panel.locator(".companion-turn")
        count = turns.count()
        panel.locator("#companion-question").fill(QUESTION)
        regions = p.locator("#tariff-companion").evaluate("""root=>{
          const box=s=>root.querySelector(s).getBoundingClientRect();
          const grips=["sw","se"].map(dir=>root.querySelector("[data-resize="+dir+"]"));
          const free=["#companion-question","[data-companion-send]"].map(s=>{
            const b=box(s);
            return grips.every(el=>{
              const r=el.getBoundingClientRect();
              return r.right<=b.left||r.left>=b.right||r.bottom<=b.top||r.top>=b.bottom;
            });
          });
          return [...free,...grips.map(el=>{
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
          })];
        }""")
        self.check("输入框和发送按钮避开左右缩放手柄，两侧仍能拖动", regions, [True]*4)
        self.button(panel.locator("[data-companion-send]"), "发送原问到隔离拦截器")
        expect(turns).to_have_count(count+1)
        self.turn = turn = turns.last
        expect(turn.locator(".companion-source")).to_have_text("连接提示")
        expect(turn.locator(".companion-answer")).not_to_have_text("")
        self.check("逐字保留原问", turn.locator(".companion-question").text_content(), QUESTION)
        retry = turn.get_by_role("button", name="重试原问题", exact=True)
        self.button(retry, "保留重试原问题", False)
        guide = turn.locator("button[data-site-guides]")
        expect(guide).to_have_text("看看本站能做什么")
        self.check("仅末轮有说明入口", panel.locator("[data-site-guides]").count(), 1)
        action_boxes = (retry.bounding_box(), guide.bounding_box())
        a, b = action_boxes
        self.check("重试与看说明各自可点", min(a["height"], b["height"]) >= 40
                   and (b["x"] >= a["x"]+a["width"]+10 or b["y"] >= a["y"]+a["height"]), True)
        self.unchanged("连接提示")
        self.capture("原问与连接提示", text=turn.inner_text())
        self.button(guide, "看看本站能做什么")
        expect(self.tools).to_be_visible()
        self.unchanged("打开说明")

    def read_groups(self):
        groups = self.results.locator("details[data-guide-group]")
        expect(groups).to_have_count(3)
        self.check("浏览说明先聚焦标题而非输入框", groups.first.locator("summary").evaluate(
            "el=>el===document.activeElement"), True)
        self.check("说明无跳转、填值或操作", self.results.locator("button,"+FORBIDDEN).count(), 0)
        self.check("三组初始收起", self.results.locator("details[data-guide-group][open]").count(), 0)
        self.capture("三组本站说明", titles=groups.locator("summary").all_inner_texts())
        seen = []
        for i, expected_keys in enumerate(GROUPS):
            group = groups.nth(i)
            label = f"第{i+1}组"
            self.button(group.locator(":scope > summary"), label+"展开")
            expect(group).to_have_js_property("open", True)
            self.check(label+" 只展开一组", self.results.locator("[data-guide-group][open]").count(), 1)
            cards = group.locator(ITEMS)
            ids = cards.evaluate_all("els=>els.map(e=>e.dataset.guideItem)")
            self.check(label+" 二至三条且分组一致", sorted(ids), sorted(expected_keys))
            for j, key in enumerate(ids):
                seen.append(key)
                card = cards.nth(j)
                expect(card).to_be_visible()
                card.scroll_into_view_if_needed()
                text = card.inner_text()
                row = self.guides[key]
                self.check(key+" 标题、说明及入口原文", all(row[k] in text for k in ("title","tip","path")), True)
                self.check(key+" 只读", card.locator("button,summary,"+FORBIDDEN).count(), 0)
                self.capture("说明-"+key, text=text)
            self.unchanged(label)
        self.check("八条齐全无重复", sorted(seen), sorted(self.guides))
        self.data["seen"] = seen

    def find(self):
        toggle = self.panel.locator("[data-site-toggle]")
        expect(toggle).to_have_text("全站查找与操作")
        self.button(toggle, "收起说明")
        expect(self.tools).to_be_hidden()
        self.button(toggle, "从全站查找与操作进入")
        expect(self.tools).to_be_visible()
        search = self.tools.locator("input[type=search]")
        status = self.tools.locator("[data-site-status]")
        for term, key in SEARCH.items():
            row = self.guides[key]
            search.fill(term)
            # Two successive terms can resolve to the same row. Wait for the input render frame.
            self.page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
            expect(search).to_have_value(term)
            expect(status).to_be_empty()
            found = self.results.locator(f'[data-site-feature="{key}"]')
            expect(found).to_have_count(1)
            expect(found).to_be_visible()
            self.check(term+" 正确标题和入口", all(row[k] in found.inner_text() for k in ("title","path")), True)
            self.check(term+" 只有说明按钮", found.locator("button").all_text_contents(), ["说明"])
            self.check(term+" 无其他操作", found.locator(FORBIDDEN).count(), 0)
            self.check(term+" 已退出分组", self.results.locator("[data-guide-group]").count(), 0)
            self.unchanged(term+"查找")
            self.button(found.get_by_role("button", name="说明", exact=True), "查找"+term)
            expect(status).to_be_visible()
            expect(status).to_contain_text(row["tip"])
            expect(status).to_contain_text(row["path"])
            self.check(term+" 结果只读", status.locator("button,"+FORBIDDEN).count(), 0)
            self.unchanged(term+"说明")
            self.data["matched"][term] = key
            self.capture("查找-"+term, capability=key, row=found.inner_text(), status=status.inner_text())
        search.fill("")
        directory = status.get_by_role("button", name="按业务找说明", exact=True)
        self.button(directory, "无须发送问题也能按业务找说明")
        expect(self.results.locator(ITEMS)).to_have_count(8)
        self.check("主动看说明也不打开输入框", self.results.locator("summary").first.evaluate(
            "el=>el===document.activeElement"), True)
        self.unchanged("主动看说明")
        self.capture("主动打开三组说明")
        self.button(toggle, "关闭全站查找")
        expect(self.tools).to_be_hidden()
        expect(self.turn.locator(".companion-source")).to_have_text("连接提示")
        expect(self.panel.locator(".companion-turn")).to_have_count(1)
        expect(self.turn.get_by_role("button", name="重试原问题", exact=True)).to_have_count(1)
        self.close_chat()
        self.unchanged("收起助手")
        self.capture("原首页复核", story=self.page.locator("#story").input_value())

    def exercise(self, guides):
        self.guides = guides
        self.start_empty()
        p = self.page
        self.panel = p.locator(PANEL)
        self.tools = self.panel.locator(TOOLS)
        self.results = self.tools.locator("[data-site-results]")
        self.assistant = p.locator("#tariff-companion").element_handle()
        story = CASES[self.data["case"]]
        if story:
            p.locator("#story").fill(story)
            expect(p.locator("#story")).to_have_value(story)
            self.capture("未提交的虚构描述", story=story)
        self.data["baseline"] = self.baseline = p.evaluate(HOME)
        self.check("初始未填或仅有未提交描述", [self.baseline[k] for k in ("page","count","order","story")],
                   ["0", 0, None, story])
        self.check("未建单且未分配草稿号", self.baseline["progress"][1:], ["", "", ""])
        self.ask_original()
        self.read_groups()
        self.find()


def exercise(browser, root, width, case, baseline):
    folder = root/f"{width}-{case}"
    folder.mkdir()
    pinned = baseline["source"]
    data = dict(width=width, height=844, case=case, browser=browser.version, testSHA256=SHA, notice=NOTICE,
                sourceBefore=hashes(), steps=[], checks=[], hits=[], assets={}, errors=[], responses=[],
                blockedAttempts={}, markers=[], matched={}, postedPublic=[], catalog=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    catalog_replies = []
    run = SiteHelp(page, folder, data)

    def observe(req):
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        packet = req.url+"\n"+(req.post_data or "")
        labels = OPEN["markers"](packet)
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method+" "+path
            data["blockedAttempts"][key] = data["blockedAttempts"].get(key, 0)+1
        # The original isolation fulfills this POST locally with 503. No route is added or relaxed.
        if req.method == "POST" and req.url == BASE+"api/assistant/turn":
            data["postedPublic"].append(public_question(req.post_data))
        elif req.method not in {"GET", "HEAD"} or path == "off-origin":
            labels.append("其他写请求或外站")
        if normalize("NFKC", QUESTION) in normalize("NFKC", unquote_plus(req.url)):
            labels.append("原问出现在网址")
        if labels:
            data["markers"].append(dict(path=path, labels=labels, afterScreens=len(data["steps"])))

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])
        elif reply.url == BASE+CATALOG:
            catalog_replies.append(reply)

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    ctx.on("page", lambda _:data["errors"].append("意外打开新页"))
    page.on("download", lambda _:data["errors"].append("意外下载"))
    try:
        run.exercise(baseline["guides"])
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        for reply in catalog_replies:
            try:
                data["catalog"].append(dict(status=reply.status, sha256=sha256(reply.body()).hexdigest()))
            except Exception:
                data["errors"].append(traceback.format_exc())
        ctx.close()
        data["sourceAfter"] = hashes()
        run.check("逐场关键加载资源", {n:data["assets"].get("/"+n) for n in ASSETS}, {n:pinned[n] for n in ASSETS})
        run.check("静态说明清单与受测源码一致", bool(data["catalog"]) and all(
            row == dict(status=200, sha256=pinned[CATALOG]) for row in data["catalog"]), True)
        run.check("只有一次被拦截的公开原问，无订单内容", data["postedPublic"], [True])
        run.check("公开原问收到隔离503", [code for path, code in data["responses"] if path=="/api/assistant/turn"], [503])
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("无其他写请求、外站或询单泄漏", data["markers"], [])
        run.check("七个查询都已核对", data["matched"], SEARCH)
        run.check("整批及逐场指纹一致", pinned == data["sourceBefore"] == data["sourceAfter"], True)
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder/"result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                hits=len(data["hits"]), queries=len(data["matched"]), cards=len(data.get("seen", [])),
                screenshots=len(data["steps"]), file=folder.name+"/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(320,390,1440), nargs="+", default=[390,1440,320])
    parser.add_argument("--cases", choices=tuple(CASES), nargs="+", default=list(CASES))
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = ROOT/"artifacts"/datetime.now().strftime("task027-ux-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    baseline = offline()
    SAVE(root/"offline.json", baseline)
    print("PASS offline fixtures only, rootCatalogMatches =", baseline["rootCatalogMatches"], flush=True)
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", testSHA256=SHA, notice=NOTICE, before=baseline["source"], runs=[])
    if not baseline["rootCatalogMatches"]:
        SAVE(root/"index.json", dict(index, status="BLOCKED", reason="首页静态目录尚未与八项原文一致"))
        return 2
    SAVE(root/"index.json", index)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
            try:
                for width in dict.fromkeys(args.widths):
                    for case in dict.fromkeys(args.cases):
                        index["runs"].append(exercise(browser, root, width, case, baseline))
                        SAVE(root/"index.json", index)
            finally:
                browser.close()
    except Exception:
        SAVE(root/"index.json", dict(index, status="ERROR", after=hashes(), error=traceback.format_exc()))
        raise
    index["after"] = hashes()
    ok = index["before"] == index["after"] and all(row["status"] == "PASS" for row in index["runs"])
    SAVE(root/"index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
