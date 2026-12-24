"""TASK-027. Delivered import prices, disclosure and handover. --offline-check makes no requests."""
import argparse
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
TABS = runpy.run_path(str(OPS / "test-import-offers-concurrency-browser.py"))
UI = TABS["UI"]
HINTS = runpy.run_path(str(OPS / "test-trade-hints-browser.py"))
HIT = HINTS["ACTIONS"]["TRIAL"]["HIT"]
QA, AUTO, BASE, STEPS, OPEN, AMOUNT, money = (UI[k] for k in ("QA", "AUTO", "BASE", "STEPS", "OPEN", "AMOUNT", "money"))
SAVE = QA["save"]
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
ASSETS = ("import-offers-view.js", "import-offers-store.js", "import-offers.js", "import-offers-brief.js", "import-offers.css")
CASES = ("mixed", "split", "reprice", "legacy")
COVERED = ("freight", "insurance", "port", "truck")
LEGACY = dict(UI["OFFER"])
MIXED = dict(LEGACY, labelA="名古屋交运", currencyA="CNY", priceA="62", fxA="", taxA="1000",
             freightA="", insuranceA="", portA="", truckA="")
BOTH = dict(MIXED, labelB="大阪转运", currencyB="CNY", priceB="60", fxB="",
            freightB="", insuranceB="", portB="", truckB="")
ZEROS = dict(BOTH, freightA="0", insuranceA="0", portA="0", truckA="0")
INPUTS = dict(mixed=dict(MIXED, taxA=""), split=ZEROS, reprice=BOTH, legacy=LEGACY)


def oracle(raw, side, delivered):
    def amount(key):
        return Decimal(raw[key + side])

    def cents(value):
        return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    qty = Decimal(raw["qty"])
    fx = 1 if raw["currency"+side] == "CNY" else amount("fx")
    gross = cents(qty * amount("price") * fx)
    if delivered:
        if any(Decimal(raw[key+side] or "0") for key in COVERED):
            raise ValueError("含费报价不能再另收四项费用")
        document = None
        basic = gross
    else:
        document = gross + amount("freight") + amount("insurance")
        basic = document + amount("port") + amount("truck")
    subtotal = basic + Decimal(raw["common"]) if raw["common"] else None
    total = subtotal + amount("tax") if subtotal is not None and raw["tax"+side] else None
    advance = cents(gross * amount("advance") / 100)
    return dict(gross=gross, subtotal=subtotal, total=total, per=cents(total/qty) if total is not None else None,
                first=advance, document=document)


def markers(packet):
    labels = HINTS["request_markers"](packet)
    plain = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    labels += [k for k, v in {"原话": UI["STORY"], "品名": LEGACY["item"], "交货点": LEGACY["place"],
              "甲": LEGACY["labelA"], "乙": LEGACY["labelB"], "含甲": BOTH["labelA"],
              "含乙": BOTH["labelB"]}.items() if v in plain]
    if re.search(r"priceBasis[AB]|(?:price|tax|freight|advance)[AB][\"']?\s*[:=]\s*[\"']?\d", plain, re.I):
        labels.append("供应商报价字段")
    if re.search(r"(?<!\d)(?:74,?400|76,?000|22,?320|69,?600|73,?860)(?!\d)", plain):
        labels.append("本单金额")
    return labels


def offline():
    if BASE != "http://127.0.0.1:8875/" or any("/"+k not in AUTO["PUBLIC"] for k in ASSETS):
        raise AssertionError("仅允许本机 8875 静态白名单")
    UI["offline"]()
    samples = {}
    for tag, raw, side, included, wanted in (
        ("甲含费", MIXED, "A", True, (74400, 75000, 76000, "63.33", 22320, None)),
        ("甲税空", INPUTS["mixed"], "A", True, (74400, 75000, None, None, 22320, None)),
        ("甲共同费用空", dict(MIXED, common=""), "A", True, (74400, None, None, None, 22320, None)),
        ("甲逐项", ZEROS, "A", False, (74400, 75000, 76000, "63.33", 22320, 74400)),
        ("甲重新确认63", dict(BOTH, priceA="63"), "A", True, (75600, 76200, 77200, "64.33", 22680, None)),
        ("乙含费", BOTH, "B", True, (72000, 72600, 75200, "62.67", 72000, None)),
        ("甲原分项", LEGACY, "A", False, (62040, 72900, 75000, "62.50", 18612, 69600)),
        ("乙原分项", LEGACY, "B", False, (68160, 71260, 73860, "61.55", 68160, 68160)),
    ):
        row = oracle(raw, side, included)
        if list(row.values()) != [Decimal(v) if v is not None else None for v in wanted]:
            raise AssertionError((tag, row))
        samples[tag] = {k: str(v) if v is not None else None for k, v in row.items()}
    for key in COVERED:
        try:
            oracle(dict(MIXED, **{key+"A":"0.01"}), "A", True)
        except ValueError:
            continue
        raise AssertionError(key)
    for word in (UI["STORY"], LEGACY["item"], LEGACY["place"], BOTH["labelA"], BOTH["labelB"], "priceBasisA"):
        for body in (word, quote(word), json.dumps(word)):
            if not markers(BASE+"api/draft\n"+body):
                raise AssertionError(word)
    if any(markers(BASE+n+"?v=1.18.38") for n in ASSETS):
        raise AssertionError("静态路径被误报")
    return dict(testSHA256=SHA, story=UI["STORY"], cases=INPUTS, expected=samples)


class Delivered(UI["Offers"]):
    def saved(self):
        return TABS["record"](self.page, self.data["order"])

    def inspect(self, tag, step):
        side = step[-1]
        if step not in ("carriageA", "carriageB", "portA", "portB") or not self.mode[side]:
            return super().inspect(tag, step)
        self.step(step)
        fields = self.dialog.locator("input:visible,select:visible,textarea:visible").evaluate_all(
            """els=>els.filter(e=>!e.closest('#tariff-companion')).map(e=>({
              key:e.dataset.offerField||e.id||e.name||e.tagName,value:e.value}))""")
        self.check(tag+"仅核税款或价格范围", [f["key"] for f in fields], ["tax"+side] if step.startswith("port") else [])
        self.check(tag+"至多三项", len(fields) <= 3, True)
        self.data["panels"].append(dict(tag=tag, step=step, controls=fields))
        return fields

    def verify(self, tag):
        current = self.saved()
        self.check(tag+"仍为原编号", UI["order_id"](self.page), self.data["order"])
        self.check(tag+"不修改进口金额或单据", {k:v for k,v in current.items() if k!="offers"}, self.initial)
        self.check(tag+"进口金额仍空", self.page.locator(AMOUNT).input_value(), "")
        self.check(tag+"只有一个助手", self.page.locator("#tariff-companion").count(), 1)
        self.check(tag+"原助手随比价窗口", self.assistant.evaluate(
            "e=>e===document.querySelector('#supply-compare #tariff-companion')"), True)
        for side, expected in self.mode.items():
            self.check(tag+side+"含费状态", current["offers"].get("priceBasis"+side, ""), expected)
        self.data["states"].append(dict(tag=tag, **current))
        return current["offers"]

    def press(self, tag, selector):
        button = self.dialog.locator(selector)
        expect(button).to_be_visible()
        button.scroll_into_view_if_needed()
        geometry = button.evaluate(HIT)
        self.capture(tag, geometry=geometry, button=button.inner_text())
        self.check(tag+"九点命中", geometry["inside"] and geometry["hits"] == 9 and not geometry["disabled"], True)
        button.click()

    def next_step(self, target):
        self.dialog.locator("[data-offer-next]").click()
        self.step(target)

    def package(self, side):
        self.step("carriage"+side)
        before = self.verify("确认前"+side)
        target = f'[data-offer-package="{side}"]'
        expect(self.dialog.locator(target)).to_have_text(re.compile("确认.*已含.*运费.*保险.*港杂.*短驳"))
        self.press("确认含费"+side, target)
        self.mode[side] = "delivered"
        self.shot("自动转到另列税"+side, "port"+side)
        after = self.verify("确认后"+side)
        self.check("确认仅变更该方范围"+side, after, dict(before, **{"priceBasis"+side:"delivered"}))

    def start(self, case):
        self.mode = {"A":"", "B":""}
        self.raw = dict(INPUTS[case])
        self.enter()
        self.assistant = self.page.locator("#tariff-companion").element_handle()
        self.initial = {k:v for k,v in self.saved().items() if k!="offers"}
        self.verify("新建进口单")
        for name in ("batch", "goal"):
            self.fill(name, self.raw)
            self.next_step("goal" if name == "batch" else "priceA")
        for side in ("A", "B"):
            self.supplier(case, side)
        self.fill("scope", self.raw)
        self.next_step("result")
        self.verify("范围相同")

    def supplier(self, case, side):
        price, carriage, port, terms = [k+side for k in ("price", "carriage", "port", "terms")]
        selector = f'[data-offer-package="{side}"]'
        if case == "mixed" and side == "A":
            self.next_step(carriage)
            self.check("无单价不允许确认", self.dialog.locator(selector).is_visible(), False)
            self.dialog.locator("[data-offer-back]").click()
        self.fill(price, {k:self.raw[k] for k in STEPS[price] if self.raw[k]})
        self.next_step(carriage)
        self.shot("已报单价"+side, carriage)
        expect(self.dialog.locator(selector)).to_be_visible()
        bundled = case != "legacy" and not (case == "mixed" and side == "B")
        zeros = case == "split" and side == "A"
        if not bundled or zeros:
            if case == "legacy" and side == "A":
                self.fill(carriage, {"freightA":"7200"})
                self.check("已有非零运费禁止含费", self.dialog.locator(selector).is_visible(), False)
                self.shot("非零运费保护", carriage)
            self.fill(carriage, self.raw)
            self.next_step(port)
            self.fill(port, self.raw)
            if zeros or side == "B":
                self.jump(carriage)
                self.check(side+"四项全零才允许整价", self.dialog.locator(selector).is_visible(), zeros)
                self.shot("复查四项"+side, carriage)
                if zeros:
                    self.package(side)
                else:
                    self.next_step(port)
        else:
            self.package(side)
            if self.raw["tax"+side]:
                self.fill(port, {"tax"+side:self.raw["tax"+side]})
        self.shot("另列税款"+side, port)
        self.next_step(terms)
        self.fill(terms, self.raw)
        text = self.shot("交期和首付"+side, terms)
        if bundled:
            self.check(side+"首付依据明确", bool(re.search("首付.*含费|含费.*首付", text)), True)
        self.verify("填写简称保留原范围"+side)
        self.next_step("priceB" if side == "A" else "scope")

    def reopen(self, target):
        snapshot = self.saved()
        self.dialog.locator("[data-offers-close]").click()
        expect(self.dialog).to_be_hidden()
        self.page.reload(wait_until="domcontentloaded")
        expect(self.page.locator("body")).to_have_attribute("data-page", "2")
        self.page.locator(OPEN).click()
        self.step(target)
        self.assistant = self.page.locator("#tariff-companion").element_handle()
        self.check("重新打开同单原记录", self.saved(), snapshot)
        self.verify("重开"+target)

    def details(self, tag, rows):
        panel = self.dialog.locator("details[data-offer-docs]")
        expect(panel).to_have_count(1)
        self.check(tag+"单据初始收起", panel.get_attribute("open"), None)
        self.check(tag+"未展开无选单据按钮", self.dialog.locator("[data-offer-use]:visible").count(), 0)
        expected = [s for s in "AB" if not self.mode[s]]
        self.press(tag+"展开选单据", "[data-offer-docs] > summary")
        self.shot(tag+"费用和进口单据", "result")
        buttons = self.dialog.locator("[data-offer-use]")
        self.check(tag+"全部选单据入口只在明细内", buttons.evaluate_all(
            "es=>es.every(e=>e.closest('details[data-offer-docs]'))"), True)
        self.check(tag+"仅逐项方有入口，含费方无隐藏按钮", buttons.evaluate_all(
            "es=>es.map(e=>e.dataset.offerUse).sort()"), expected)
        for s in expected:
            control = panel.locator(f'[data-offer-use="{s}"]')
            expect(control).to_be_visible()
            self.check(tag+s+"选单据金额", money(control.inner_text()) == {rows[s]["document"]}, True)
        if "delivered" in self.mode.values():
            text = panel.inner_text()
            self.check(tag+"首付为预估且税与共同费用另计", bool(re.search(
                r"含费报价.*首付比例.*预估.*不含另列税款和共同费用", text)), True)
            self.check(tag+"首付不作已付款", not re.search("已经?支付|已经?付清|实付金额", text), True)
        for side, label in zip("AB", "甲乙"):
            heading = panel.locator("h4").filter(has_text=label)
            expect(heading).to_have_count(1)
            note = heading.evaluate("""h=>{
              let p=h.nextElementSibling, text=h.innerText;
              while(p&&p.tagName!=='H4'){text+=' '+p.innerText;p=p.nextElementSibling}
              return text;
            }""")
            if self.mode[side]:
                self.check(tag+side+"明确不作进口单据", bool(re.search("不能.*进口单据|不可.*进口单据", note)), True)
                self.check(tag+side+"不把单据额列为可用", "进口单据" not in heading.inner_text(), True)
            if self.mode[side] == "review":
                self.check(tag+side+"未确认不得列旧或新小计",
                           not money(note).intersection({75000, 76000, 76200, 77200}), True)
            else:
                subtotal = rows[side]["subtotal"]
                self.check(tag+side+"另列税前小计", subtotal in money(note), True)
                if self.mode[side] == "delivered":
                    self.check(tag+side+"含费明细", all(k in note for k in ("运费", "保险", "港杂", "短驳")), True)

    def result(self, tag):
        raw = self.verify(tag)
        text = self.shot(tag, "result")
        rows = {}
        for i, side in enumerate("AB"):
            for key in COVERED:
                self.check(tag+key+side+"空值与明确零不互换", raw.get(key+side, ""), self.raw[key+side])
            blocked = self.mode[side] == "review"
            rows[side] = {} if blocked else oracle(self.raw, side, bool(self.mode[side]))
            for label, name in (("到厂合计","total"), ("每套","per"), ("首笔货款","first")):
                cell = self.cells(label)[i]
                expected = rows[side].get(name)
                if expected is None:
                    self.check(tag+side+label+"待核无数", "待" in cell and not money(cell), True)
                else:
                    self.check(tag+side+label+"金额", money(cell)=={expected}, True)
        gap = "carriageA" if self.mode["A"] == "review" else "portA" if not self.raw["taxA"] else ""
        primary = self.dialog.locator("button.primary:visible")
        # Count the result actions, excluding unrelated controls belonging to the assistant.
        targets = primary.evaluate_all("""es=>es.filter(e=>!e.closest('#tariff-companion'))
          .map(e=>e.dataset.offerLetter||e.dataset.offerGo||e.textContent)""")
        self.check(tag+"唯一主要操作", targets, [gap or "B"])
        if gap:
            self.check(tag+"不报到厂价差或提前推荐加急", not re.search("到厂合计少|加急另付", text), True)
        else:
            delta = rows["A"]["total"] - rows["B"]["total"]
            first_gap = rows["B"]["first"] - rows["A"]["first"]
            self.check(tag+"到厂和首付两项差额", {delta, first_gap} <= money(text), True)
            self.check(tag+"乙低价晚两天", bool(re.search(r"乙.*?少.*?晚\s*2\s*天", text, re.S)), True)
            self.check(tag+"补询延误的乙", self.dialog.locator('[data-offer-letter="B"]:visible').count(), 1)
        self.details(tag, rows)

    def use(self, side, value, *, adopt=False):
        self.press("只选分项方"+side, f'[data-offer-docs] [data-offer-use="{side}"]')
        self.step("use"+side)
        confirm = f'[data-offer-confirm="{side}"]'
        expect(self.dialog.locator(confirm)).to_be_visible()
        self.check("单独确认且只带回单据", money(self.dialog.locator(confirm).inner_text())=={value}, True)
        self.verify("选中未确认")
        if not adopt:
            self.press("回去核对", '[data-offer-go="result"]')
            self.step("result")
            self.verify("回去核对不写入")
            return
        self.press("确认带回分项货款", confirm)
        expect(self.dialog).to_be_hidden()
        for tag in ("拆分后采用", "采用后刷新"):
            if tag == "采用后刷新":
                self.page.reload(wait_until="domcontentloaded")
            expect(self.page.locator(AMOUNT)).to_be_visible()
            state = self.saved()
            self.capture(tag, state=state, text=self.page.locator("#work").inner_text())
            self.check(tag+"仍为原单", UI["order_id"](self.page), self.data["order"])
            for actual in (state["amount"], self.page.locator(AMOUNT).input_value()):
                self.check(tag+"只带回74400", UI["same_value"](actual, str(value)), True)
            self.check(tag+"只有一行进口单据", len(state["lines"]), 1)
            line = state["lines"][0]
            for field, val in dict(currency="CNY", unitPrice="62", quantity="1200", unit="套",
                                   freightAmount="0", insuranceAmount="0").items():
                self.check(tag+field, line.get(field), val)

    def mixed(self):
        self.result("税款未知")
        self.check("没有默认另列税", self.saved()["offers"].get("taxA",""), "")
        self.press("缺税直接补甲", '.offer-gap[data-offer-go="portA"]')
        self.fill("portA", {"taxA":"1000"})
        self.raw["taxA"] = "1000"
        self.verify("填写税款不改变含费状态")
        self.jump("result")
        self.result("补齐另列税")
        self.reopen("result")
        self.result("重开含费与逐项")
        self.use("B", 68160)

    def split(self):
        self.result("四项零经明确确认后")
        self.jump("portA")
        self.shot("甲只需核税", "portA")
        self.press("从税款回到运保", '[data-offer-go="carriageA"]:visible')
        self.shot("确认前仍为含费", "carriageA")
        before = self.verify("待确认拆分")
        selector = '[data-offer-split="A"]'
        expect(self.dialog.locator(selector)).to_have_text(re.compile("确认.*港杂.*短驳.*分项"))
        self.press("明确确认还原分项", selector)
        self.mode["A"] = ""
        self.shot("留在甲运保逐项", "carriageA")
        after = self.verify("确认还原")
        self.check("还原分项不改动任何报价数字", dict(before, priceBasisA=""), dict(after, priceBasisA=""))
        for part in ("carriageA", "portA"):
            if part == "portA":
                self.next_step(part)
            self.shot("恢复分项"+part, part)
            for key in STEPS[part]:
                self.check("原样恢复"+key, self.field(key).input_value(), self.raw[key])
        self.jump("result")
        self.result("拆分后总价相同")
        self.use("A", 74400, adopt=True)

    def reprice(self):
        self.result("两家都含费")
        # The old tab is in the same isolated context and can only see this synthetic order.
        peer_page = self.page.context.new_page()
        peer_page.on("pageerror", lambda e: self.data["errors"].append(str(e)))
        peer = TABS["Tab"](peer_page, self.folder, self.data)
        peer_page.goto(self.page.url, wait_until="domcontentloaded")
        peer.bind(self.data["order"])
        peer.open_sheet("result")
        peer.jump("carriageA")
        expect(peer.dialog.locator('[data-offer-split="A"]')).to_be_visible()
        peer.proof("另一页待拆分旧报价")
        self.jump("priceA")
        self.fill("priceA", {"priceA":"63"})
        self.raw["priceA"] = "63"
        self.mode["A"] = "review"
        self.next_step("carriageA")
        self.review()
        current = self.saved()
        expect(peer.dialog.locator("[data-offer-reload]")).to_be_visible()
        peer.check("旧页无确认拆分或选单据入口", peer.dialog.locator(
            "[data-offer-package],[data-offer-split],[data-offer-use]").count(), 0)
        peer.obsolete("旧页拒绝沿用旧价", "carriageA")
        peer.check("旧页重读不影响新报价", peer.saved(), current)
        peer.proof("另一页重读仍需确认新报价")
        self.jump("result")
        self.result("改价后不沿用旧含费")
        self.press("结果返回待确认范围", '.offer-gap[data-offer-go="carriageA"]')
        self.review()
        self.reopen("carriageA")
        self.review()
        self.package("A")
        self.jump("result")
        self.result("重新确认63元")

    def review(self):
        text = self.shot("改价重核", "carriageA")
        raw = self.verify("改甲不影响乙")
        self.check("新价已保存", raw["priceA"], "63")
        self.check("明确提醒重新确认", "重新确认" in text and "63" in text, True)
        self.check("待确认不能直接下一步", self.dialog.locator("[data-offer-next]:visible").count(), 0)
        expect(self.dialog.locator('[data-offer-package="A"]')).to_be_visible()
        expect(self.dialog.locator('[data-offer-split="A"]')).to_be_visible()

    def scenario(self, case):
        self.start(case)
        if case == "legacy":
            self.result("原日元和美元分项")
            self.apply()  # Original 69,600 confirmation, reload and document-field checks.
        else:
            {"mixed":self.mixed, "split":self.split, "reprice":self.reprice}[case]()


def exercise(browser, root, width, case, fingerprints):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, browser=browser.version, testSHA256=SHA, steps=[], panels=[], states=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = Delivered(page, folder, data)

    def observe(req):
        labels = markers(req.url + "\n" + (req.post_data or ""))
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if labels:
            data["markers"].append(dict(path=path, labels=labels, afterScreens=len(data["steps"])))
            data["privateAttempts"] += 1
        if path not in AUTO["PUBLIC"] or req.method not in {"GET", "HEAD"}:
            key = req.method + " " + path
            counts = data["blockedAttempts"]
            counts[key] = counts.get(key, 0) + 1

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    page.on("download", lambda _: data["errors"].append("非预期下载"))
    try:
        run.scenario(case)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常", body=page.locator("body").inner_text()[:1800])
    finally:
        ctx.close()
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("逐页覆盖十二步", sorted({s["step"] for s in data["panels"]}), sorted(STEPS))
        run.check("所有输入页至多三问", all(len(p["controls"])<=3 for p in data["panels"]), True)
        if any(c["ok"] != (c["actual"] == c["expected"]) for c in data["checks"]):
            data["errors"].append("断言真值与记录不一致")
        run.check("逐场关键脚本指纹与预检一致", {k:data["assets"].get("/"+k) for k in ASSETS}, fingerprints)
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                screenshots=len(data["steps"]), markers=data["markers"], order=data.get("order"), file=folder.name + "/result.json")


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
    index = dict(status="RUNNING", testSHA256=SHA, runs=[])
    try:
        entry = (OPS.parent / "index.html").read_text("utf-8-sig")
        for name in ASSETS:
            if name not in entry or "/" + name not in AUTO["PUBLIC"] or not (OPS.parent / name).is_file():
                raise RuntimeError(name + " 尚未接入本机静态白名单或入口")
        index["pinned"] = {k: sha256((OPS.parent / k).read_bytes()).hexdigest() for k in ASSETS}
    except (OSError, RuntimeError) as exc:
        SAVE(root / "index.json", dict(index, status="BLOCKED", reason=str(exc)))
        print("BLOCKED", exc)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, root, width, case, index["pinned"]))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [item["order"] for item in index["runs"]]
    index["distinctOrders"] = all(ids) and len(set(ids)) == len(ids)
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
