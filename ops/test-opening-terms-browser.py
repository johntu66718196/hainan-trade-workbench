"""TASK-027. Compare unprompted assistant intake and direct entry on 8875. --offline-check never connects."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from unicodedata import normalize
from urllib.parse import quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
H = runpy.run_path(str(OPS / "test-trade-hints-browser.py"))
BASE, QA, QUOTE, SAVE, CAL, EARLY, UNIT = (H[k] for k in ("BASE", "QA", "QUOTE", "SAVE", "CAL", "EARLY", "UNIT"))
STORIES = {key: H["STORIES"][key] for key in ("F", "I")}
PAGES = {key: H["PAGES"][key] for key in STORIES}
NEGATIVE = ("假如我在海南装配潜水泵，再卖到南京，怎么报价？", "帮我查买减压阀的公司")
CASES = ("F-assistant", "F-direct", "I-assistant", "I-direct", "guard")
ROUTES = '#controls [data-action="routes"]:visible'
TAIL = {"F": "客户要 100 件，20 天内交到裕廊仓，要求我们按每件 120 美元成交。",
        "I": "送到海口工厂收货区，确认订单后20天内验收。"}
BUTTONS = {"F": {"batch": ("100件",), "price": ("USD120/件",), "time": ("20个自然日",)},
           "I": {"batch": ("6205-2RS密封轴承", "1200套"), "goal": ("海口工厂收货区", "20个自然日")}}
LINE = {"F": ("export", "建议走出口线", "查看本单出海路线"), "I": ("import", "建议走进口线", "进入进口准备")}
HOME = ("story-intake.js", "tariff-companion.js", "voyage.js", "voyage-data.js", "guide.js", "voyage-insight.js", "trade-fact-hints.js",
        "trade-step-fill.js", "import-offers-view.js")
EXPORT = ("export-quote-view.js", "export-steps.js", "export-receivable-view.js")
FEE = "3719.42"
EXTRA = ("从德国进口", "在海南组装", "成品直接出口新加坡", "从日本进口", "确认订单后", "送到海口工厂",
         "20个自然日", "128美元", "USD128", "21天内验收", "101件", FEE, "3,719.42")
compact = CAL["compact"]


def markers(packet):
    # The inherited detector must still catch /api/draft, even when the context answers with 503.
    hits = list(H["request_markers"](packet))
    decoded = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    plain = compact(normalize("NFKC", decoded)).upper()
    if any(compact(v).upper() in plain for v in EXTRA):
        hits.append("交易片段或试填费用")
    if re.search(r'(?:^|[?&,{"])(?:PRICE"?[=:]"?128|DEADLINE"?[=:]"?21|QTY"?[=:]"?101)(?:\.0+)?(?=$|[&,"}])', plain):
        hits.append("手动修改的单价、期限或批量")
    if re.search(r'(?:^|[?&,{"])(?:FEE[AB]|GOODS|COMMON|FREIGHT[AB]|INSURANCE[AB]|PORT[AB]|TRUCK[AB]|TAX[AB])"?[=:]"?\d', plain):
        hits.append("结构化费用")
    return hits


def order_leaks(packet, ids, document):
    # Local navigation needs its URL-bound number. Only this exact static document query carries it.
    method, url, body = packet
    found = []
    for oid in ids:
        target = urlsplit(url)
        navigation = (document and method == "GET" and url.startswith(BASE) and target.path in ("/", "/index.html", "/routes.html")
                      and target.query in ("order=" + oid, "journey=1&order=" + oid))
        if oid and (oid in unquote_plus(body) or (not navigation and oid in unquote_plus(url))):
            found.append("本机订单编号")
    return found


def opening_checks(case, raw, reply):
    value = compact(reply)
    first = (r"数量|批量|单位|100件" if case == "F" else r"品名|规格|数量|批量|1200套")
    return {"保留原始标点及全部条件": raw == STORIES[case],
            "保留最后一句交易条件": raw.endswith(TAIL[case]),
            "首答只引导一步": bool(re.search(first, value)) and bool(re.search(r"核对|确认|先看|先填|先问|第一步|按描述填入", value))
            and len(re.findall(r"[?？]", reply)) <= 1 and not re.search(r"第二步|第三步|接着再|然后再|再下一步", value),
            "没有误认成交、实收或销售去向": not re.search(r"已成交|已经成交|已收款|已经到账|已到账|已确认岛内销售", value)}


def offline():
    H["offline"]()
    audit = (ROOT / "docs/dev/tasks/TASK-027-first-answer-audit.md").read_text("utf-8-sig")
    examples = (ROOT / "test-trade-fact-hints.cjs").read_text("utf-8-sig")
    intake = (ROOT / "test-story-intake.cjs").read_text("utf-8-sig")
    probes = 0
    for case, story in STORIES.items():
        if "> " + story not in audit.splitlines() or story not in examples:
            raise AssertionError("首页助手验收原句不一致 " + case)
        steps = {step: values for step, values in PAGES[case].items() if values}
        if steps.keys() != BUTTONS[case].keys() or sum(map(len, steps.values())) != 5:
            raise AssertionError(steps)
        answer = "先核对数量和单位吗？"
        good = opening_checks(case, story, answer)
        truncated = story.split(TAIL[case])[0].rstrip("，。")
        if (not all(good.values()) or all(opening_checks(case, truncated, answer).values())
                or all(opening_checks(case, story, answer + "费用呢？").values())
                or all(opening_checks(case, story, "已成交，先核对费用。").values())):
            raise AssertionError((case, good))
    if not all(q in audit and q in intake for q in NEGATIVE):
        raise AssertionError("否例原句已变")
    for text in (*H["MARKERS"].values(), *STORIES.values(), *EXTRA,
                 '{"price":"128"}', '{"deadline":21}', '{"qty":"101"}', '{"feeA":"4000.13"}', '{"taxB":0}'):
        for packet in (text, quote(text), json.dumps(text) if not text.startswith("{") else text):
            if not markers(BASE + "api/draft\n" + packet):
                raise AssertionError("未捕获 " + packet)
            probes += 1
    for asset in HOME + EXPORT:
        if markers(BASE + asset + "?v=1.18.38"):
            raise AssertionError("静态路径误报 " + asset)
    oid = "QA-only-321"
    for method, url, body, expected in (("GET", "routes.html?order=" + oid, "", False),
                                       ("GET", "api/draft?order=" + oid, "", True),
                                       ("POST", "api/draft", json.dumps({"id": oid}), True),
                                       ("GET", "trade-step-fill.js?v=" + oid, "", True)):
        if bool(order_leaks((method, BASE + url, body), [oid], True)) != expected:
            raise AssertionError((url, body))
    if not order_leaks(("GET", BASE + "routes.html?order=" + oid, ""), [oid], False):
        raise AssertionError("非页面导航不得带出本机单号")
    for case in STORIES:
        sample = dict(home=STORIES[case], proposals=BUTTONS[case],
                      applied={k: v for k, v in PAGES[case].items() if v})
        left = dict(width=390, case=case, path="direct", observed=sample)
        right = dict(left, path="assistant")
        if not pair_results([left, right])[0]["ok"]:
            raise AssertionError("同入口比对错误")
        for changed in (dict(home=STORIES[case][:-1]), dict(proposals={}), dict(applied={"batch": {}})):
            if pair_results([left, dict(right, observed=sample | changed)])[0]["ok"]:
                raise AssertionError("未拦截入口差异")
    if BASE != "http://127.0.0.1:8875/":
        raise AssertionError(BASE)
    return dict(scriptSHA256=SHA, stories=STORIES, pages=PAGES, negative=NEGATIVE, cases=CASES,
                markerProbes=probes, idProbes=5, firstAnswerProbes=8, pairProbes=8, expectedWidths=[390, 1440])


class Opening(H["Hints"]):
    ask = QA["Run"].ask
    close_chat = QA["Run"].close_chat

    def start_empty(self):
        self.page.goto(BASE + "?journey=new", wait_until="domcontentloaded")
        self.empty()

    def empty(self):
        p = self.page
        QA["COMMON"]["skip_opening"](p)
        expect(p.locator("body")).to_have_attribute("data-page", "0")
        expect(p.locator("#story")).to_have_value("")
        self.check("新单不带入已有推荐", p.locator("#story-lines").is_visible(), False)
        self.check("未给新单复用编号", EARLY["order_id"](p), "")
        self.check("首页只用一个助手", p.locator("#tariff-companion").count(), 1)
        self.capture("空白首页")

    def send(self, tag, question):
        p = self.page
        before = p.url
        reply = self.ask(tag, question)
        self.check(tag + "首问原句", p.locator("#companion-panel .companion-question").last.text_content(), question)
        self.check(tag + "未打开其他页面", p.url, before)
        self.check(tag + "未自动翻页", p.locator("body").get_attribute("data-page"), "0")
        self.check(tag + "未自动带入表单", p.locator(H["UNDO"]).count(), 0)
        self.close_chat()
        expect(p.locator("#story")).to_be_visible()
        return reply

    def saved(self):
        # Read only this URL-bound order in a fresh context. Do not seed or change page storage.
        return self.page.evaluate("""() => {
          const id=new URL(location.href).searchParams.get('order');
          const rows=JSON.parse(localStorage.getItem('hainan_trade_desk_v16')).orders.filter(o=>o.id===id);
          if(!id||rows.length!==1)throw Error('新建订单编号缺失或重复');
          const row=rows[0];
          return {id,story:row.voyage.story,question:row.question,quote:row.exportQuote||{},
                  receipt:row.exportReceivable??null,offers:row.importOffers||{}};
        }""")

    def record(self, case):
        p = self.page
        oid = EARLY["order_id"](p)
        self.check("新单独立编号", bool(oid) and oid not in self.data["orders"], True)
        self.data["orders"][oid] = STORIES[case]
        saved = self.saved()
        self.check("订单描述与原问题逐字相等", [saved["story"], saved["question"]], [STORIES[case]] * 2)
        self.check("初次进入没有报价或收款", [saved["quote"], saved["receipt"], saved["offers"]], [{}, None, {}])
        self.data.setdefault("originals", []).append(saved)
        self.url = p.url
        self.facts = self.order_facts()
        self.check("原话逐字不变", self.facts["story"], STORIES[case])
        self.check("税率不推断", self.facts["rate"], "")
        self.check("未替企业决定销售去向", self.facts["flow"] in (("", "unknown") if case == "I" else ("export",)), True)

    def home(self, case, path):
        p, story = self.page, STORIES[case]
        field = p.locator("#story")
        if path == "assistant":
            self.check("发送前没有旧对话", p.locator("#companion-panel .companion-turn").count(), 0)
            reply = self.send("助手仅发原句", story)
            self.data["firstReply"] = reply
            for label, ok in opening_checks(case, field.input_value(), reply["answer"]).items():
                self.check(label, ok, True)
        else:
            field.fill(story)
        self.check("业务描述保留原话", field.input_value(), story)
        self.check("后半段逐字保留", field.input_value().endswith(TAIL[case]), True)
        line, title, action = LINE[case]
        primary = p.locator(ROUTES)
        picked = p.locator('[data-story-line][aria-pressed="true"]').evaluate_all("es=>es.map(e=>e.dataset.storyLine)")
        message = p.locator("#story-line-recommendation")
        facts = dict(story=field.input_value(), line=picked, advice=message.inner_text(), primary=primary.inner_text())
        self.data["observed"] = dict(home=facts, proposals={}, applied={})
        self.capture("首页完整描述与推荐", **facts)
        self.check("推荐主线", picked, [line])
        self.check("推荐理由可见", message.is_visible() and title in facts["advice"], True)
        self.check("沿推荐下一步", action in facts["primary"], True)
        self.check("没有自动改为手选", p.locator('[data-action="auto-line"]:visible').count(), 0)
        primary.click()
        self.importing = case == "I"
        if self.importing:
            expect(p.locator("body")).to_have_attribute("data-page", "1")
            self.host = p.locator(EARLY["DIALOG"])
            self.assistant = p.locator("#tariff-companion").element_handle()
            self.record(case)
            self.check("海口收货不推断岛内销售", p.locator("[data-flow-date]:visible").count(), 0)
            self.capture("去向未定先询价", text=p.locator("#work").inner_text())
            p.locator(EARLY["OPEN"]).click()
            expect(self.host).to_be_visible()
        else:
            p.wait_for_url("**/routes.html?order=*")
            self.mounted(p.url)
            self.record(case)
            self.check("出口表单没有提前写入", self.prices(), H["DEFAULT"])
            self.capture("出口准备页", quote=self.prices())
        if path == "assistant":
            panel = p.locator("#companion-panel")
            if not panel.is_visible():
                p.locator("[data-companion-toggle]").click()
            expect(panel).to_be_visible()
            history = panel.locator(".companion-question").all_text_contents()
            self.check("业务页同单原问唯一保留", history, [story])
            self.capture("回到本单首问", history=history)
            self.close_chat()

    def enter_order(self):
        self.start_empty()
        self.home(self.data["case"], self.data["path"])

    def tap(self, selector, label):
        step = self.host.get_attribute("data-offer-step" if self.importing else "data-export-step")
        text = self.host.locator(selector).inner_text()
        self.data["observed"]["proposals"][step] = text
        terms = BUTTONS[self.data["case"]][step]
        self.check(step + "可见建议包含原值和单位", [v for v in terms if v not in compact(text)], [])
        super().tap(selector, label)

    def group(self, step, patch):
        ok = super().group(step, patch)
        if ok and patch:
            self.data["observed"]["applied"][step] = self.steps[-1]["fields"]
            self.check(step + "不把要求当成交实收", self.saved()["receipt"], None)
        return ok

    def check_import(self):
        super().check_import()
        preview = next(s["preview"] for s in self.steps if "preview" in s)
        self.check("供应商询价按订单确认起算，到整批验收为止",
                   bool(re.search(r"(?:订单确认起|确认订单后)20个自然日内[^。]*验收", preview)), True)
        field = self.host.locator('[data-offer-field="deadline"]')
        field.fill("")
        field.press("Tab")
        fields, counts = self.state("采购主动清空天数")
        self.check("保留手填的空期限", fields, dict(EARLY["GOAL"], deadline=""))
        self.check("清空后旧操作失效", counts, [0, 0])
        self.host.locator("[data-offers-close]").click()
        expect(self.host).not_to_be_attached()
        self.page.locator(EARLY["OPEN"]).click()
        expect(self.host).to_have_attribute("data-offer-step", "batch")
        self.host.locator("[data-offer-next]").click()
        fields, counts = self.state("重新打开仍为空期限")
        self.check("不从原句重填已清空天数", fields, dict(EARLY["GOAL"], deadline=""))
        self.check("重开没有旧建议", counts, [0, 0])
        self.check("早期询价不入账", self.saved(), self.data["originals"][0])

    def check_export(self):
        super().check_export()
        # A requested customer price is not a contract, an advance or a payment.
        UNIT["open_letter"](self)
        UNIT["letter"](self, "kind").select_option("receivable")
        UNIT["step"](self, "receivable")
        accounts = self.host.locator("#eq-receivable")
        expect(accounts).to_be_visible()
        _, counts = self.state("成交实收未填")
        self.check("对账无报价带入", counts, [0, 0])
        self.check("成交额和实收均空", [accounts.locator(f'[data-ar-field="{k}"]').input_value()
                                   for k in ("total", "advance", "later")], ["", "", ""])
        accounts.locator('[data-ar-action="exit"]').click()
        expect(accounts).to_be_hidden()
        self.go("price")
        self.field("price").fill("")
        self.field("price").press("Tab")
        self.expected["price"] = ""
        _, counts = self.state("出口主动清空客户价")
        self.check("清空后撤销和旧建议失效", counts, [0, 0])
        self.page.reload(wait_until="domcontentloaded")
        self.mounted(self.url)
        self.go("price")
        _, counts = self.state("刷新仍为空单价")
        self.check("已清空不回填，其他项含空白汇率和成本不变", self.prices(), self.expected)
        self.check("刷新后不再推荐原价", counts, [0, 0])
        self.check("实际收款未写入", self.saved()["receipt"], None)

    def guard(self):
        self.start_empty()
        p = self.page
        field = p.locator("#story")
        for index, question in enumerate(NEGATIVE, 1):
            self.send("空白否例" + str(index), question)
            self.check("否例不建描述" + str(index), field.input_value(), "")
            self.check("否例不形成推荐" + str(index), p.locator("#story-lines").is_visible(), False)
        self.check("否例未新增本机订单", p.evaluate("""() =>
            (JSON.parse(localStorage.getItem("hainan_trade_desk_v16"))?.orders||[]).length"""), 0)
        field.fill(STORIES["F"])
        self.send("已有工厂单再说采购原句", STORIES["I"])
        self.check("未串入另一单", field.input_value(), STORIES["F"])
        manual = STORIES["F"].replace("120 美元", "128 美元")
        field.fill(manual)
        self.send("手改后再问假设", NEGATIVE[0])
        self.check("手改不被覆盖", field.input_value(), manual)
        field.fill("")
        self.send("主动清空再问查询", NEGATIVE[1])
        self.check("不从旧对话回捞", field.input_value(), "")
        self.capture("否例保留空白")
        # Create two distinct real numbers through visible controls in the same isolated context.
        self.home("I", "direct")
        old_url, old_facts = self.url, self.facts
        batch, counts = self.state("首单未点击采购建议")
        self.check("首单未自动写入", batch, dict.fromkeys(EARLY["BATCH"], ""))
        self.check("首单有一条建议", counts, [1, 0])
        self.host.locator("[data-offers-close]").click()
        expect(self.host).not_to_be_attached()
        p.locator("[data-new-order]:visible").click()
        expect(p.locator("#story")).to_be_visible()
        self.empty()
        self.check("切单后采购建议和撤销失效", p.locator(H["FILL"] + "," + H["UNDO"]).count(), 0)
        self.home("F", "direct")
        self.check("两单编号不同", len(self.data["orders"]), 2)
        self.go("batch")
        inputs, counts = self.state("第二单只看本批出口建议")
        self.check("第二单未自动带数量", inputs, dict(qty="", unit=""))
        self.check("第二单仅出口建议", counts, [1, 0])
        suggestion = compact(self.host.locator(H["FILL"]).inner_text())
        self.check("不沿用采购批次", "100件" in suggestion and "1200套" not in suggestion and "轴承" not in suggestion, True)
        self.fill(qty="101", unit="件")
        _, counts = self.state("人工输入批量后")
        self.check("已输入不再建议", counts, [0, 0])
        self.fill(feeA=FEE)
        expected = dict(H["DEFAULT"], qty="101", unit="件", feeA=FEE)
        self.check("手填费用只在本单", self.prices(), expected)
        self.page.reload(wait_until="domcontentloaded")
        self.mounted(self.url)
        self.go("routeA")
        self.state("第二单原号费用回读")
        self.check("手填值保留且其余仍空", self.prices(), expected)
        self.check("保存的费用与实际填写一致", self.saved()["quote"].get("feeA"), FEE)
        self.check("首单原话、去向与税额不变", QUOTE["common"]["order_values"](p, old_url, list(old_facts)), list(old_facts.values()))
        p.goto(old_url, wait_until="domcontentloaded")
        QA["COMMON"]["skip_opening"](p)
        expect(p.locator(EARLY["OPEN"])).to_be_visible()
        self.check("原号切回仅采购条件，无出口手填和费用", self.saved(), self.data["originals"][0])
        self.capture("切回采购原单", original=self.saved())


def pair_results(runs):
    pairs = []
    for width in sorted({r["width"] for r in runs}):
        for case in STORIES:
            group = {r["path"]: r for r in runs if r["width"] == width and r["case"] == case}
            if set(group) != {"direct", "assistant"}:
                continue
            left, right = group["direct"]["observed"], group["assistant"]["observed"]
            different = [k for k in ("home", "proposals", "applied") if not left.get(k) or left.get(k) != right.get(k)]
            complete = all(set(side.get(k, {})) == set(BUTTONS[case]) for k in ("proposals", "applied") for side in (left, right))
            pairs.append(dict(width=width, case=case, different=different, complete=complete, ok=not different and complete))
    return pairs


def exercise(browser, root, width, scenario, pinned):
    case, _, path = scenario.partition("-")
    folder = root / f"{width}-{scenario}"
    folder.mkdir()
    data = dict(width=width, case=case, path=path, mode="apply", browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = Opening(page, folder, data)
    packets = []

    def observe(req):
        packets.append((req.method, req.url, req.post_data or "", req.is_navigation_request(), len(data["steps"])))
        labels = markers(req.url + "\n" + (req.post_data or ""))
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if labels:
            data["markers"].append(dict(path=path, labels=labels, afterScreens=len(data["steps"])))
            data["privateAttempts"] += 1
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    page.on("download", lambda _: data["errors"].append("不应下载或发出询单"))
    try:
        if case == "guard":
            run.guard()
        else:
            run.exercise()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        for method, url, body, document, number in packets:
            labels = order_leaks((method, url, body), data["orders"], document)
            if labels:
                data["markers"].append(dict(path=urlsplit(url).path, labels=labels, afterScreens=number))
                data["privateAttempts"] += 1
        assets = HOME if case == "I" else HOME + EXPORT
        run.check("本场入口及业务脚本指纹", {k: data["assets"].get("/"+k) for k in assets}, {k: pinned[k] for k in assets})
        run.check("业务实际单号数", len(data["orders"]), 2 if case == "guard" else 1)
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, scenario, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, path=path, observed=data.get("observed", {}), status=data["status"], failed=failed, checks=len(data["checks"]),
                breakpoint=data.get("breakpoint"), screenshots=len(data["steps"]), markers=data["markers"],
                orders=list(data["orders"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--cases", nargs="+", choices=CASES, default=list(CASES))
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    SAVE(root / "offline.json", offline())
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", assets={}, runs=[])
    try:
        index["pinned"] = {}
        for entry, names in (("index.html", HOME), ("routes.html", EXPORT)):
            html = (ROOT / entry).read_text("utf-8-sig")
            for name in names:
                if name not in html or "/" + name not in QUOTE["PUBLIC"] or not (ROOT / name).is_file():
                    raise RuntimeError(name + " 未接入本机静态白名单或 " + entry)
                index["pinned"][name] = sha256((ROOT / name).read_bytes()).hexdigest()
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
                    result = exercise(browser, root, width, case, index["pinned"])
                    index["runs"].append(result)
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(ids) == sum(2 if r["case"] == "guard" else 1 for r in index["runs"])
    index["pairs"] = pair_results(index["runs"])
    ok = (index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
          and all(p["ok"] for p in index["pairs"]))
    print("pairs", index["pairs"], flush=True)
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
