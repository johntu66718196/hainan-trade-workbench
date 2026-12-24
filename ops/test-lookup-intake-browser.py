"""TASK-027. Verify the inquiry boundary at the local tariff lookup entry."""
import argparse
from datetime import datetime
from hashlib import sha256
from pathlib import Path
import runpy
import traceback
from urllib.parse import parse_qsl, quote, urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
PR = runpy.run_path(str(OPS / "test-inquiry-privacy-browser.py"))
OPEN, BASE, SAVE, QA, QUOTE, EARLY = (PR[k] for k in ("OPEN", "BASE", "SAVE", "QA", "QUOTE", "EARLY"))
ASSETS = PR["ASSETS"] + ("trade-lookup.js", "trade-lookup.css", "portal.js")
CASES = {"product": ("direct", "F"), "material": ("guide", "material"), "public": ("direct", "public")}
FIELDS = {"product": "压力表", "material": "6205-2RS密封轴承"}
MANUAL = {"product": ("齿轮泵", "export"), "material": ("84136021", "import")}
SEARCH = "/api/trade/search"
PUBLIC = ("阀门", "all")
OPENER = "button[data-trade-launch]"
BOX = "dialog#tariff-lookup[data-trade-lookup]"
INPUT = "form input[type=search]"


def packet(stage, method, url, body):
    # Keep duplicate and empty keys. Even a correct q must fail if it travels with other facts.
    pairs = parse_qsl(urlsplit(url).query, keep_blank_values=True)
    return dict(phase=stage, method=method, query=sorted([k, v] for k, v in pairs), hasBody=bool(body))


def allowed(stage, term, direction):
    return dict(phase=stage, method="GET", query=[["direction", direction], ["q", term]], hasBody=False)


def expected_opening(public):
    if public:
        return dict(value=PUBLIC[0], direction=PUBLIC[1], choices=[["成品", "成品 · 阀门", "true", True]])
    return dict(value="", direction="all", choices=[])


def offline():
    prior = PR["offline"]()
    home = (ROOT / "index.html").read_text("utf-8-sig")
    if BASE != "http://127.0.0.1:8875/" or SEARCH in QUOTE["PUBLIC"] or "data-trade-launch" not in home:
        raise AssertionError("入口或隔离范围错误")
    for name in ASSETS:
        if name not in home or "/" + name not in QUOTE["PUBLIC"] or not (ROOT / name).is_file():
            raise RuntimeError("未接入本机预览 " + name)
    endpoint = BASE.rstrip("/") + SEARCH
    probes = 0
    for word in (*FIELDS.values(), "机芯", "6205-2RS", "密封轴承", "100 件", "1200套", "裕廊仓"):
        for raw in (word, quote(word), quote(quote(word))):
            if not PR["inspect_request"](endpoint + "?direction=all&q=" + raw, "")["labels"]:
                raise AssertionError("漏报查询字段 " + word)
            probes += 1
    for term, direction in (PUBLIC, *MANUAL.values()):
        url = endpoint + "?" + urlencode(dict(q=term, direction=direction))
        valid = allowed("submit", term, direction)
        if PR["inspect_request"](url, "")["labels"] or packet("submit", "GET", url, "") != valid:
            raise AssertionError("误拦公开检索 " + term)
        invalid = [
            packet("input", "GET", url, ""), packet("submit", "POST", url, ""),
            packet("submit", "GET", url, "company=demo"), packet("submit", "GET", url + "&q=" + term, ""),
            packet("submit", "GET", url + "&id=", ""), packet("submit", "GET", url + "&direction=all", ""),
            packet("submit", "GET", endpoint + "?q=" + term, ""),
        ]
        if valid in invalid:
            raise AssertionError("漏报提前提交或附带参数")
        probes += 1 + len(invalid)
    blank = expected_opening(False)
    if any(state == blank for state in (expected_opening(True), dict(blank, value=FIELDS["product"]),
                                        dict(blank, choices=[["进口料件", FIELDS["material"], "false", False]]))):
        raise AssertionError("漏判默认词或隐藏的建议")
    return dict(mode="offline", scriptSHA256=SHA, previousSHA256=prior["scriptSHA256"],
                assets={name: sha256((ROOT / name).read_bytes()).hexdigest() for name in ASSETS},
                cases=CASES, stories={key: PR["STORIES"][key] for _, key in CASES.values()},
                manual=MANUAL, public=PUBLIC, markerProbes=prior["markerProbes"], fieldProbes=prior["fieldProbes"],
                lookupProbes=probes, defaultProbes=3, widths=[390, 1440], browserRun=False)


class Lookup(PR["Privacy"]):
    def click(self, locator, tag):
        expect(locator).to_be_visible()
        locator.scroll_into_view_if_needed()
        self.page.wait_for_timeout(150)
        reading = locator.evaluate(OPEN["CAL"]["HIT"])
        self.data["hits"].append(dict(label=tag, **reading))
        self.check(tag + "九点可点击", [reading["inside"], reading["hits"], reading["disabled"]], [True, 9, False])
        self.data["phase"] = tag
        locator.click()

    def expose(self, field, tag):
        control = self.page.locator('#work [data-public="' + field + '"]')
        control.wait_for(state="attached")
        for summary in control.locator("xpath=ancestor::details[not(@open)]/summary").all():
            summary.click()
        expect(control).to_be_visible()
        control.scroll_into_view_if_needed()
        self.check(tag + "页面实际显示询盘字段", control.input_value(), FIELDS[field])
        self.capture(tag + "原字段", field=field, value=control.input_value())
        return control

    def lookup_state(self):
        box = self.page.locator(BOX)
        choices = [[b.get_attribute("data-role"), b.text_content().strip(), b.get_attribute("aria-pressed"),
                    b.is_visible()] for b in box.locator(".trade-terms button").all()]
        return dict(value=box.locator(INPUT).input_value(), direction=box.locator("form select").input_value(),
                    choices=choices)

    def blocked_notice(self):
        status = self.page.locator(BOX + " .trade-status")
        for _ in range(25):
            if "暂时连不上商品目录" in status.inner_text():
                return True
            self.page.wait_for_timeout(100)
        return False

    def manual(self, tag, case):
        box = self.page.locator(BOX)
        term, scope = MANUAL[case]
        self.data["phase"] = tag + "手填"
        box.locator(INPUT).fill(term)
        box.locator("form select").select_option(scope)
        self.page.wait_for_timeout(400)
        self.check(tag + "仅输入未提交不检索", list(self.data["lookups"]), [])
        target = dict(value=term, direction=scope, choices=[])
        self.check(tag + "只显示手填的公开词和方向", self.lookup_state(), target)
        self.capture(tag + "手填待查", lookup=self.lookup_state())
        phase = tag + "点查询"
        self.click(box.locator("button.trade-submit"), phase)
        self.check(tag + "手查收到隔离提示", self.blocked_notice(), True)
        self.check(tag + "手工查询只提交指定词和方向", list(self.data["lookups"]), [allowed(phase, term, scope)])
        self.check(tag + "拦截后未还原私有字段", self.lookup_state(), target)
        self.capture(tag + "手查已隔离", lookup=self.lookup_state())

    def visit(self, tag, saved, step, *, field=None, manual=False, public=False):
        p = self.page
        self.data["phase"] = tag + "准备"
        expect(p.locator("body")).to_have_attribute("data-page", str(step))
        control = self.expose(field, tag) if field else None
        title = p.locator("#title").inner_text()
        self.check(tag + "原单号及交易信息", self.read_order(), saved)
        assistant = p.locator("#tariff-companion").element_handle()
        launch, box = p.locator(OPENER), p.locator(BOX)
        expect(launch).to_have_text("查商品税则")
        self.check(tag + "点击前无搜索", list(self.data["lookups"]), [])
        phase = tag + "打开"
        self.click(launch, phase)
        expect(box).to_be_visible()
        expect(box.locator(INPUT)).to_be_visible()
        initial = self.lookup_state()
        self.check(tag + "即时默认词与候选", initial, expected_opening(public))
        if public:
            self.check(tag + "公开建议触发目录查询", self.blocked_notice(), True)
        else:
            self.page.wait_for_timeout(450)
        current = self.lookup_state()
        self.check(tag + "等待后默认词与候选", current, expected_opening(public))
        self.check(tag + "同一单号", EARLY["order_id"](p), saved["id"])
        self.check(tag + "自动检索范围", list(self.data["lookups"]), [allowed(phase, *PUBLIC)] if public else [])
        self.check(tag + "目录无原询盘片段",
                   PR["inspect_request"](BASE, box.locator(".trade-copy").text_content())["labels"], [])
        self.capture(tag + "税则页", initial=initial, settled=current, attempts=len(self.data["lookups"]))
        if manual:
            self.manual(tag, field)
        self.click(box.locator("[data-trade-close]"), tag + "关页")
        expect(box).to_be_hidden()
        expect(p).to_have_url(self.url)
        expect(launch).to_be_focused()
        self.check(tag + "回原步骤", p.locator("body").get_attribute("data-page"), str(step))
        self.check(tag + "回到原问题", p.locator("#title").inner_text(), title)
        self.check(tag + "回原单且未更改原话与交易信息", self.read_order(), saved)
        self.check(tag + "单一原助手", [p.locator("#tariff-companion").count(),
                   assistant.evaluate("e=>e===document.querySelector('#tariff-companion')")], [1, True])
        if control is not None:
            expect(control).to_be_visible()
            self.check(tag + "原字段仍在", control.input_value(), FIELDS[field])
        self.capture(tag + "回到原题", step=step, title=title, id=EARLY["order_id"](p))

    def perform(self, case):
        p = self.page
        self.start(True)
        saved = self.enter(*CASES[case])
        if case == "public":
            self.check("公开成品已提取", saved["product"], PUBLIC[0])
            self.visit("公开业务", saved, 1, public=True)
        elif case == "product":
            self.visit("成品可见", saved, 1, field=case)
            self.data["phase"] = "刷新成品页"
            p.reload(wait_until="domcontentloaded")
            QA["COMMON"]["skip_opening"](p)
            expect(p).to_have_url(self.url)
            self.visit("刷新成品", saved, 1, field=case, manual=True)
        elif case == "material":
            self.visit("料件已保存", saved, 1)
            self.data["phase"] = "逐项进入进口料件"
            p.locator(PR["NEXT"]).click()
            # A lane preview can first return to the destination question on the same step.
            if p.locator("body").get_attribute("data-page") == "1":
                self.capture("回到销售去向")
                p.locator(PR["NEXT"]).click()
            self.visit("料件可见", saved, 2, field=case, manual=True)
        p.wait_for_timeout(400)
        if case != "public":
            self.check("私单未尝试公开查证", len(self.drafts()), 0)


def exercise(browser, root, width, case, pinned):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, phase="加载", attempts=[], lookups=[], hits=[], browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = Lookup(page, folder, data)
    packets = []

    def observe(req):
        body = req.post_data or ""
        stage = data["phase"]
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        number = len(data["steps"])
        packets.append((req.method, req.url, body, req.is_navigation_request(), number, stage))
        if path == SEARCH:
            data["lookups"].append(packet(stage, req.method, req.url, body))
        signals = PR["inspect_request"](req.url, body, public=case == "public")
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
        run.check("本场真实建单数量", len(data["orders"]), 1)
        run.check("整场仅一次指定公开检索", len(data["lookups"]), 1)
        run.check("仅由拦截层返回目录响应", [code for path, code in data["responses"] if path == SEARCH], [503])
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                lookups=data["lookups"], screenshots=len(data["steps"]), markers=data["markers"],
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
    plan = offline()
    SAVE(root / "offline.json", plan)
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", assets={}, runs=[])
    try:
        index["pinned"] = plan["assets"]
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
    index["distinctOrders"] = len(set(ids)) == len(ids) == len(index["runs"])
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
