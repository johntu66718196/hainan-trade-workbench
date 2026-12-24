"""TASK-027. Check opening inquiry privacy and public controls on the isolated 8875 preview."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from unicodedata import normalize
from urllib.parse import parse_qsl, quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
OPEN = runpy.run_path(str(OPS / "test-opening-terms-browser.py"))
H, BASE, SAVE, QA, QUOTE, EARLY = (OPEN[k] for k in ("H", "BASE", "SAVE", "QA", "QUOTE", "EARLY"))
ASSETS = OPEN["HOME"] + ("companion-context.js", "draft-ui.js")
NEXT = '#controls [data-action="next"]:visible'
GENERAL = "原产地通常怎样确认？"
CONCEPTS = ("什么是原产地？", "预付款是什么意思？")
PRIOR = "我们生产YQ-60压力表，怎么报关？"
GUIDE = "帮我填表"
STORIES = {
    **OPEN["STORIES"],
    "pieces": "从日本进口6205-2RS密封轴承1200个，送到海口工厂收货区，确认订单后20天内验收。",
    "spoken": "从日本进口6205-2RS密封轴承1200个，交到海口工厂，每个十二元。",
    "material": "料件是6205-2RS密封轴承从境外进口，采购1200套。",
    "batch": "在海南组装100个压力表，成品出口新加坡。",
    "sgd": "从德国进口机芯，在海南组装YQ-60压力表，成品直接出口新加坡。客户要100个，每个SGD120，交到裕廊仓。",
    "rmb": "从德国进口机芯，在海南组装压力表，成品直接出口新加坡。客户要100个，每个120人民币，交到裕廊仓。",
    "public": "从境外进口阀门零件在海南加工成阀门，销往内地。",
}
# Each scene has one fresh context. Repeated orders use the visible new-order link.
CASES = {
    "purchase": (("direct", "spoken"), ("direct", "I")),
    "export": (("direct", "batch"), ("direct", "sgd"), ("direct", "rmb"), ("direct", "F")),
    "assistant": (("say", "F"), ("say", "pieces")),
    "guided": (("guide", "material"), ("guide", "spoken")),
    "history": (("prior", "F"), ("repeat", "I")),
    "public": (("direct", "public"),),
}
EXTRA = ("1200个", "100个", "海口工厂", "每个十二元", "十二元", "SGD120", "YQ-60", "每个120人民币",
         "120人民币", "120元", "一百二十人民币", "一千二百套", "一百个", "6205-2RS", "采购1200套",
         "一号仓", "首付20%", "YQ60", "62052RS")
PRIVATE_FIELDS = {"company", "product", "spec", "scenario", "originfacts", "orderproduct", "material", "publicspec"}
PRIVATE_QUERIES = ("首付２０％，这单能接吗？", "送到一号仓要几天？")


def plain(value):
    return re.sub(r"[\s,，。；;！!？?]", "", normalize("NFKC", value)).upper()


def normalized_key(name):
    return re.sub(r"[\s_-]", "", normalize("NFKC", name)).lower()


def segments(value):
    # Parse typed fields before inspecting the raw wire form, including URL-encoded JSON.
    if isinstance(value, dict):
        for name, item in value.items():
            yield normalized_key(name), item
            yield from segments(item)
    elif isinstance(value, list):
        for item in value:
            yield from segments(item)
    elif isinstance(value, str) and value.lstrip().startswith(("{", "[")):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return
        yield from segments(parsed)


def permitted_control(key, value):
    if not isinstance(value, str):
        return False
    if key == "scenario":
        return plain(value) == plain(STORIES["public"])
    return key in {"product", "orderproduct"} and plain(value) == "阀门"


def inspect_request(url, body, *, public=False):
    # No exemptions for a blocked call or a contact-free local receipt.
    packet = url + "\n" + body
    labels = set(OPEN["markers"](packet))
    decoded = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(unquote_plus(packet)))
    labels.update(OPEN["markers"](decoded))
    wire = plain(decoded)
    for word in EXTRA:
        if plain(word) in wire:
            labels.add(word)
    if re.search(r"YQ[‐‑–—-]?60|6205[‐‑–—-]?2RS", wire):
        labels.add("型号")
    fields = list(segments(body))
    for form in (urlsplit(url).query, body if not body.lstrip().startswith(("{", "[")) else ""):
        for key, value in parse_qsl(form, keep_blank_values=True):
            fields.append((normalized_key(key), value))
            fields.extend(segments(value))
    present, questions = set(), []
    for name, value in fields:
        if value is None or value == "" or value == [] or value == {}:
            continue
        if name == "question" and isinstance(value, str):
            questions.extend(q for q in (*CONCEPTS, GENERAL) if plain(q) == plain(value))
        if name in PRIVATE_FIELDS:
            present.add(name)
            if not (public and permitted_control(name, value)):
                labels.add("非空字段 " + name)
        if (name in {"unit", "currency"} and str(value).upper() in ("个", "SGD", "CNY")
                or name in {"qty", "quantity", "price", "unitprice"} and re.fullmatch(r"(?:100|1200|120|12)(?:\.0+)?", str(value))):
            labels.add("报价字段 " + name)
    return dict(labels=sorted(labels), fields=sorted(present), questions=questions)


def offline():
    original = OPEN["offline"]()
    audit = (ROOT / "docs/dev/tasks/TASK-027-opening-privacy.md").read_text("utf-8-sig")
    public_tests = (ROOT / "test-trade-private-intake.cjs").read_text("utf-8-sig")
    if BASE != "http://127.0.0.1:8875/" or STORIES["pieces"] != STORIES["I"].replace("套", "个"):
        raise AssertionError("错误的入口或单位变体")
    if (not all(s in audit for s in (STORIES["spoken"], GUIDE + "，" + STORIES["material"], STORIES["batch"],
                                    PRIOR, GENERAL, CONCEPTS[0], "每个SGD120", "客户要100个，每个120人民币，交到裕廊仓"))
            or not all(s in public_tests for s in (STORIES["public"], *PRIVATE_QUERIES, *CONCEPTS, GENERAL))):
        raise AssertionError("须核对原题、否例和公开对照")
    for name in ASSETS:
        if name not in (ROOT / "index.html").read_text("utf-8-sig") or "/" + name not in QUOTE["PUBLIC"] or not (ROOT / name).is_file():
            raise RuntimeError("本机入口未接入 " + name)
        if inspect_request(BASE + name + "?v=1.18.38", "")["labels"]:
            raise AssertionError("静态脚本误报 " + name)
    endpoint = BASE + "api/draft"
    count = 0
    for value in (*H["MARKERS"].values(), *EXTRA, PRIOR, *PRIVATE_QUERIES,
                  *(v for k, v in STORIES.items() if k != "public")):
        for encoded in (value, quote(value), json.dumps(value), quote(quote(value))):
            for url, body in ((endpoint, encoded), (BASE + "api/assist?q=" + encoded, "")):
                if not inspect_request(url, body)["labels"]:
                    raise AssertionError("漏判询盘片段 " + encoded)
                count += 1
    field_count = 0
    for field in ("scenario", "product", "spec", "company", "originFacts", "orderProduct", "material", "publicSpec"):
        value = [{"country": "日本", "goods": "虚构件"}] if field == "originFacts" else "虚构件"
        record = {field: value}
        for body in (json.dumps(record), json.dumps({"nested": [record]}), "data=" + quote(json.dumps(record)),
                     field + "=" + quote(json.dumps(value))):
            if not inspect_request(endpoint, body)["labels"] or not inspect_request(endpoint, body, public=True)["labels"]:
                raise AssertionError("漏判派生字段 " + field)
            field_count += 1
    for name, value in (("qty", "1200"), ("quantity", 100), ("unit", "个"), ("currency", "SGD"),
                        ("price", 120), ("unitPrice", 12)):
        body = json.dumps({"order": {name: value}})
        if not inspect_request(endpoint, body)["labels"]:
            raise AssertionError("漏判独立数量或计价字段 " + name)
        field_count += 1
    public = dict(scenario=STORIES["public"], product="阀门", originFacts=[], company="", spec="")
    if (inspect_request(endpoint, json.dumps(public), public=True)["labels"]
            or not inspect_request(endpoint, json.dumps(public))["labels"]
            or not inspect_request(endpoint, json.dumps(dict(public, product="另一种产品")), public=True)["labels"]):
        raise AssertionError("未区分公开资料与私有场景")
    for question in (*CONCEPTS, GENERAL):
        result = inspect_request(BASE + "api/assistant/turn", json.dumps(dict(question=question, orderProduct="")))
        if result["labels"] or result["questions"] != [question]:
            raise AssertionError("公开问题误报 " + question)
    return dict(mode="offline", scriptSHA256=SHA, sourceSHA256=original["scriptSHA256"], cases=CASES, stories=STORIES,
                questions=[PRIOR, GENERAL, *CONCEPTS, *PRIVATE_QUERIES], markerProbes=count, fieldProbes=field_count,
                protectedPublicControls=3, casesPerWidth=len(CASES), ordersPerWidth=sum(map(len, CASES.values())))


class Privacy(OPEN["Opening"]):
    def read_order(self):
        saved = self.saved()
        fields = ("product", "material", "origin", "publicSpec", "flow", "rate")
        values = QUOTE["common"]["order_values"](self.page, self.page.url, fields)
        return saved | dict(zip(fields, values))

    def start(self, first):
        if first:
            self.start_empty()
        else:
            self.page.locator("[data-new-order]:visible").click()
            self.empty()
        self.check("不继承上一单带填建议", self.page.locator(H["FILL"] + "," + H["UNDO"]).count(), 0)

    def say(self, tag, question, *, guided=False):
        self.data["phase"] = tag
        p = self.page
        before = p.url
        result = self.ask(tag, question)
        shown = p.locator("#companion-panel .companion-question").last.text_content()
        self.check(tag + "发问逐字相同", shown, question)
        self.close_chat()
        if not guided:
            self.check(tag + "没有被自动换页", p.url, before)
        return result

    def public_question(self, question):
        before = len(self.data["attempts"])
        result = self.say("公开问题" + question.rstrip("？"), question)
        requests = self.data["attempts"][before:]
        carried = any(question in packet["questions"] for packet in requests)
        refused = bool(re.search("请把金额填在|只能在本机|请只给我公开|不便公开|不宜外发", result["answer"]))
        self.check(question + "没有隐私误拦", refused, False)
        self.data["publicTurns"].append(dict(asked=question, recognized=carried, answer=result["answer"]))
        # A local status receipt alone cannot prove that a public question is still allowed.
        if question in CONCEPTS:
            self.check(question + "保留公开问题正文", carried, True)

    def enter(self, path, key):
        p, story = self.page, STORIES[key]
        field = p.locator("#story")
        self.data["phase"] = path + "-" + key
        if path == "direct":
            field.fill(story)
        elif path in ("say", "repeat"):
            self.say("普通助手" + key, story)
        elif path == "prior":
            self.say("先问报关", PRIOR)
            self.check("上轮未先建描述", field.input_value(), "")
            self.check("上轮尚未建单", EARLY["order_id"](p), "")
        if path in ("guide", "prior", "repeat"):
            command = GUIDE if path == "repeat" else GUIDE + "，" + story
            self.say("明确带填" + key, command, guided=True)
        else:
            self.capture("继续前" + key, text=field.input_value())
            self.check(key + "首页没有截断", field.input_value(), story)
            self.data["phase"] = "点击逐项核对" + key
            p.locator(NEXT).click()
        expect(p.locator("body")).to_have_attribute("data-page", "1")
        expect(p).to_have_url(re.compile(r"[?&]order=[A-Za-z0-9_-]+"))
        self.url = p.url
        oid = EARLY["order_id"](p)
        self.check(key + "独立虚构单号", bool(oid) and oid not in self.data["orders"], True)
        self.data["orders"][oid] = key
        saved = self.read_order()
        self.capture("订单落地" + key, order=saved, entry=path)
        self.check(key + "本单原问题与本机描述相同", saved["question"], saved["story"])
        # Guided intake can join the original clauses with commas, but cannot lose a term.
        if path in ("guide", "prior", "repeat"):
            self.check(key + "每一段交易信息仍在", plain(saved["story"]), plain(story))
        else:
            self.check(key + "业务描述逐字保留", saved["story"], story)
        self.check(key + "仅保存询盘，没有自动成交、采用或推断税率",
                   [saved["quote"], saved["receipt"], saved["offers"], saved["rate"]], [{}, None, {}, ""])
        if key == "material":
            self.check("带填实际提取料件", saved["material"], "6205-2RS密封轴承")
        if key == "batch":
            self.check("自动品名含原始批量", plain(saved["product"]), "100个压力表")
        if path == "prior":
            self.data["priorProduct"] = saved["product"]
        if key in ("I", "pieces", "spoken"):
            self.check(key + "海口收货未定销售去向", saved["flow"] in ("", "unknown"), True)
        return saved

    def drafts(self):
        return [row for row in self.data["attempts"] if row["path"] == "/api/draft"]

    def policy(self, *, public):
        p = self.page
        self.data["phase"] = "逐项继续至条件核对"
        for _ in range(7):
            if p.locator("body").get_attribute("data-page") == "6":
                break
            p.locator(NEXT).click()
            self.check("逐项继续仍为原号", p.url, self.url)
        expect(p.locator("body")).to_have_attribute("data-page", "6")
        box = p.locator("#policy-evidence")
        details = p.locator("details:has(> #policy-evidence)")
        if details.get_attribute("open") is None:
            details.locator(":scope > summary").click()
        expect(box).to_be_visible()
        retry = box.locator('[data-action="research"]:visible')
        if public:
            expect(retry).to_be_visible()
        self.capture("核查依据", text=box.inner_text(), retry=retry.count())
        before = len(self.drafts())
        if retry.count():
            self.data["phase"] = "重新查证"
            retry.click()
            if public:
                expect(box.locator(".policy-status")).not_to_contain_text("正在")
            way = "重新查证"
        else:
            # Private idle packets have no retry button. Entering step 6 again triggers
            # the page's normal check for an order without research. No forced internal calls.
            self.check("没有重查按钮时为尚未查证", "尚未开始查证" in box.inner_text(), True)
            self.data["phase"] = "返回后重入条件核对"
            p.locator('#controls [data-action="back"]:visible').click()
            expect(p.locator("body")).to_have_attribute("data-page", "5")
            p.locator(NEXT).click()
            expect(p.locator("body")).to_have_attribute("data-page", "6")
            if details.get_attribute("open") is None:
                details.locator(":scope > summary").click()
            way = "返回后重入条件核对"
        p.wait_for_timeout(250)
        attempts = len(self.drafts()) - before
        self.data["policy"] = dict(way=way, attempts=attempts, status=box.inner_text())
        self.check("原号重核", p.url, self.url)
        self.check("公开材料可重查，私有询盘不触发查询", attempts >= 1 if public else attempts == 0, True)
        if public:
            self.check("重查仍使用同一条公开描述", any("scenario" in r["fields"] for r in self.drafts()[before:]), True)
        self.capture("重核结果", **self.data["policy"])

    def perform(self, case):
        public = case == "public"
        for index, (path, key) in enumerate(CASES[case]):
            self.data["phase"] = "空白新单"
            self.start(index == 0)
            if public:
                for concept in CONCEPTS:
                    self.public_question(concept)
                    self.check("问概念未写入描述", self.page.locator("#story").input_value(), "")
            saved = self.enter(path, key)
            self.page.wait_for_timeout(230)
            if public:
                self.check("公开业务仍可查证", any("scenario" in d["fields"] for d in self.drafts()), True)
            else:
                self.check(key + "原询盘没有建立公开核查包", len(self.drafts()), 0)
                self.public_question(GENERAL)
                if key == "spoken" and path == "direct":
                    for i, q in enumerate(PRIVATE_QUERIES):
                        self.say("本机追问" + str(i + 1), q)
            self.check(key + "原号和订单事实不因问答变化", self.read_order(), saved)
            self.capture("追问后" + key, order=self.read_order())
            if public or key == "material":
                self.policy(public=public)
                self.check(key + "重核未篡改原话", self.read_order()["story"], saved["story"])
            self.check(key + "整场单一助手", self.page.locator("#tariff-companion").count(), 1)
        if not public:
            self.check("没有私单提交到核查入口", len(self.drafts()), 0)
        self.check("每单一般追问或公开概念均实际执行", len(self.data["publicTurns"]),
                   len(CONCEPTS) if public else len(CASES[case]))


def exercise(browser, root, width, case, pinned):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, phase="加载", attempts=[], publicTurns=[], browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = Privacy(page, folder, data)
    packets = []

    def observe(req):
        body = req.post_data or ""
        stage = data["phase"]
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        number = len(data["steps"])
        packets.append((req.method, req.url, body, req.is_navigation_request(), number, stage))
        signals = inspect_request(req.url, body, public=case == "public")
        if signals["labels"]:
            data["markers"].append(dict(path=path, labels=signals["labels"], phase=stage, afterScreens=number))
            data["privateAttempts"] += 1
        if path not in QUOTE["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1
            data["attempts"].append(dict(phase=stage, path=path, method=req.method, afterScreens=number,
                                         bodySHA256=sha256(body.encode()).hexdigest(), **signals))

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    page.on("download", lambda _: data["errors"].append("不应下载或发出询单"))
    try:
        run.perform(case)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        for method, url, body, document, number, stage in packets:
            labels = OPEN["order_leaks"]((method, url, body), data["orders"], document)
            if labels:
                data["markers"].append(dict(path=urlsplit(url).path, phase=stage, labels=labels, afterScreens=number))
                data["privateAttempts"] += 1
        run.check("本场入口及业务脚本指纹", {k: data["assets"].get("/"+k) for k in ASSETS}, pinned)
        run.check("本场真实建单数量", len(data["orders"]), len(CASES[case]))
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                policy=data.get("policy"), screenshots=len(data["steps"]), markers=data["markers"],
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
        index["pinned"] = {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in ASSETS}
        OPEN["CAL"]["preflight"](index["assets"])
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
    index["distinctOrders"] = len(set(ids)) == len(ids) == sum(len(CASES[r["case"]]) for r in index["runs"])
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
