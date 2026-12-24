"""TASK-027. Isolated split foreign-currency proceeds. --offline-check runs no browser or network."""
import argparse
from datetime import datetime
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import quote, unquote_plus, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
EX = runpy.run_path(str(OPS / "test-exposure-browser.py"))
CAL, QA, QUOTE, BASE, SAVE, HINTS, UNIT = (EX[k] for k in ("CAL", "QA", "QUOTE", "BASE", "SAVE", "HINTS", "UNIT"))
SHA = sha256(Path(__file__).read_bytes()).hexdigest()
ASSETS = ("export-exchange.js", "export-exchange-view.js", "export-exchange-assistant.js",
          "export-quote-context.js", "export-steps.js", "export-receivable-store.js")
ORDERS = {
    "T": dict(EX["T"], deposit="20"),
    "F": dict({k: v for k, v in CAL["INPUTS"].items() if k not in ("labelA", "labelB")}, deposit="30"),
}
STORIES = {k: HINTS["STORIES"][k] for k in ORDERS}
RECEIPTS = {
    "T": dict(currency="EUR", total="12000", ref="FAKE-T", basis="receipt", date="2027-03-17",
              days="45", asOf="2027-03-17", advance="2400", later="0"),
    "F": dict(currency="USD", total="12000", ref="FAKE-F", basis="receipt", date="2027-03-18",
              days="30", asOf="2027-03-18", advance="3600", later="0"),
}
QUESTIONS = {
    "T-received": "已收2400欧元但还没换，整笔都按7.68算，毛利率还能到12%吗？",
    "T-converted": "首款2400欧元已经按7.80换成人民币，剩下9600欧元按7.68算，毛利率还能到12%吗？",
    "T-fixed": "2400欧元已锁定折算率7.80，款还没收到，其余9600欧元按7.68算，这单毛利多少？",
    "T-fee": "首款2400欧元已经按7.80换了，尾款按7.68，另扣100元人民币手续费，这单毛利率还能到12%吗？",
    "F-all": "汇率按6.30，客户还是每件120美元，走B能接吗？",
    "F-converted": "首笔3600美元已经按7.10换了，余款按6.30换，B还赚钱吗？",
    "T-limit": "手续费54.24元。",
    "T-over": "手续费54.25元。",
    "T-zero": "没有额外手续费。",
    "T-whole": "整笔12000欧元已按7.80结汇，无额外手续费。",
    "T-unclear": "已收2400欧元，余款按7.68，能达标吗？",
    "T-confirm": "还没换，整批按7.68。",
    "T-unknown": "汇率按7.68，手续费还不知道，利润是多少？",
    "T-replied": "手续费100元。",
    "T-none": "汇率变了，这单还能接吗？",
    "T-next": "那7.66呢？",
    "T-move": "那余款再跌0.1呢？",
    "T-from-original": "汇率再跌0.1，利润还剩多少？",
}
CASES = ("T-received", "T-converted", "T-fixed", "T-fee", "T-whole", "T-unclear", "T-unknown",
         "F-all", "F-converted", "cross", "T-follow")
FIELDS = ("fixed", "cny", "rate", "fee")
TRIALS = {
    "T-received": ("0", "0", "7.68", "0"),
    "T-converted": ("2400", "18720.00", "7.68", "0"),
    "T-limit": ("2400", "18720.00", "7.68", "54.24"),
    "T-over": ("2400", "18720.00", "7.68", "54.25"),
    "T-fee": ("2400", "18720.00", "7.68", "100"),
    "T-whole": ("12000", "93600.00", "", "0"),
    "T-replied": ("0", "0", "7.68", "100"),
    "F-all": ("0", "0", "6.30", "0"),
    "F-converted": ("3600", "25560.00", "6.30", "0"),
}
TRIALS["T-fixed"] = TRIALS["T-zero"] = TRIALS["T-converted"]
TRIALS["T-confirm"] = TRIALS["T-received"]
compact = CAL["compact"]


def oracle(key):
    raw = ORDERS[key[0]]
    total = Decimal(raw["qty"]) * Decimal(raw["price"])
    fixed, cny, rate, fee = (Decimal(v or "0") for v in TRIALS[key])
    remaining = total - fixed
    if bool(remaining) != bool(rate) or fixed * Decimal(raw["fx"]) != cny:
        raise AssertionError(key)
    revenue = cny + remaining * rate
    delta = revenue - total * Decimal(raw["fx"]) - fee
    keep = 1 - Decimal(raw["target"]) / 100

    def display(x):
        return format(x.quantize(Decimal(".01"), rounding=ROUND_HALF_UP), ",.2f")

    def minimum(cost, factor):
        if not remaining:
            return None
        step = Decimal(".000001")
        threshold = max(Decimal(0), ((cost - cny * factor) / (factor * remaining)).quantize(step, rounding=ROUND_CEILING))
        if (cny + threshold * remaining) * factor < cost or (
                threshold and (cny + (threshold-step) * remaining) * factor >= cost):
            raise AssertionError((key, threshold))
        return format(threshold, ".6f")

    rows = {}
    for route in ("A", "B"):
        if raw.get("scope" + route, "full") != "full":
            continue
        cost = sum(Decimal(raw[k]) for k in ("goods", "common", "fee" + route)) + fee
        profit = revenue - cost
        rows[route] = dict(profit=display(profit), margin=display(100*profit/revenue),
                           meets=revenue*keep >= cost, target=minimum(cost, keep), floor=minimum(cost, 1))
    return dict(currency=raw["currency"], total=display(total), remaining=display(remaining), revenue=display(revenue),
                delta=display(delta), target=raw["target"], rows=rows)


def markers(packet):
    found = EX["markers"](packet, "before")
    decoded = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), unquote_plus(packet))
    plain = compact(decoded).upper()
    found.extend(k for k, q in QUESTIONS.items() if compact(q).upper() in plain)
    if re.search(r"FAKE-[TF]|(?<!\d)(?:54\.2[45]|7\.68|6\.30|18,?720|25,?560|11,?148|10,?860)(?!\d)", plain):
        found.append("收汇参数或结果")
    if re.search(r'(?:^|[?&,{"])(?:FIXED|CNY|RATE|FEE|ADVANCE|LATER|DEPOSIT)"?[=:]"?\d', plain):
        found.append("报价或实收字段")
    return found


def offline():
    if BASE != "http://127.0.0.1:8875/" or len(CASES) != len(set(CASES)):
        raise AssertionError("隔离地址或用例重复")
    refs = {k: oracle(k) for k in TRIALS}
    for key, profit, margin, meets in (
        ("T-received", "10,860.00", "11.78", False), ("T-converted", "11,148.00", "12.06", True),
        ("T-limit", "11,093.76", "12.00", True), ("T-over", "11,093.75", "12.00", False),
        ("T-fee", "11,048.00", "11.95", False), ("T-whole", "12,300.00", "13.14", True),
        ("T-replied", "10,760.00", "11.68", False),
        ("F-all", "-1,400.00", "-1.85", False), ("F-converted", "1,480.00", "1.89", False),
    ):
        row = refs[key]["rows"]["B"]
        if (row["profit"], row["margin"], row["meets"]) != (profit, margin, meets):
            raise AssertionError((key, row))
    for key, q in QUESTIONS.items():
        for body in (q, quote(q), json.dumps(q)):
            if key not in markers(BASE + "api/draft\n" + body):
                raise AssertionError(key)
    if any(markers(BASE + name + "?v=1.18.38") for name in ASSETS):
        raise AssertionError("静态资源误报")
    return dict(testSHA256=SHA, stories=STORIES, orders=ORDERS, receipts=RECEIPTS, questions=QUESTIONS,
                cases=CASES, trials={k: dict(zip(FIELDS,v)) for k,v in TRIALS.items()}, expected=refs)


def money_checks(text, key, route="B", *, answer=False):
    result = oracle(key)
    row = result["rows"][route]
    value = compact(text)
    if answer:
        value = next((line for line in value.split("。") if line.startswith("方案" + route)), "")
    profit, delta = row["profit"], result["delta"]
    direction = "亏损" if profit.startswith("-") else "毛利"
    change = ("少" if delta.startswith("-") else "多") + delta.lstrip("-") + "元"
    goal = "达到" if row["meets"] else ("未达到" if answer else "未达")
    target = result["target"] + "%目标" if answer else "目标" + result["target"] + ".00%"
    return {
        "路线与盈亏": "方案" + route in value and direction + profit.lstrip("-") + "元" in value,
        "毛利率": ("（" if answer else "毛利率") + row["margin"] + "%" in value,
        "达标按未舍入金额": "，" + goal + target in value,
        "相对原报价方向和金额": (("与原报价持平" if answer else "与报价时的毛利相同") if delta == "0.00"
                           else "比原报价" + change) in value,
    }


def saved(run):
    # Only read back the URL-selected fictional order after manual entry in this fresh context.
    return run.page.evaluate("""() => {
      const id=new URL(location.href).searchParams.get("order");
      const rows=JSON.parse(localStorage.getItem("hainan_trade_desk_v16")).orders.filter(o=>o.id===id);
      if(rows.length!==1)throw Error("订单编号不唯一");
      const o=rows[0];
      return {id,quote:o.exportQuote,receipt:o.exportReceivable??null,story:o.voyage.story};
    }""")


class ExchangeRun(CAL["CalendarRun"]):
    def mounted(self, url):
        super().mounted(url)
        self.fx = self.host.locator("#eq-exchange")
        self.entry = self.host.locator("#eq-breakdown #eq-check-fx")
        self.check("首次进入不展示试算", self.fx.is_visible() or self.entry.is_visible(), False)

    def unchanged(self, tag):
        self.identity(tag)
        self.check(tag + "已存报价与实收未改", saved(self), self.original)

    def receipt(self, record, save=False):
        UNIT["open_letter"](self)
        UNIT["letter"](self, "kind").select_option("receivable")
        UNIT["step"](self, "receivable")
        panel = self.host.locator("#eq-receivable")

        def control(key):
            return panel.locator(f'[data-ar-field="{key}"]')

        def action(name):
            return panel.locator(f'[data-ar-action="{name}"]')

        if save:
            for group in (("currency", "total", "ref"), ("basis", "date", "days"), ("asOf", "advance", "later")):
                for key in group:
                    if key in ("currency", "basis"):
                        control(key).select_option(record[key])
                    else:
                        control(key).fill(record[key])
                action("next").click()
            if {k: control(k).input_value() for k in record} != record:
                raise AssertionError("实收初值不匹配，不执行保存")
            action("save").click()
            expect(action("save")).to_be_hidden()
        else:
            self.check("实收页面逐栏回读", {k: control(k).input_value() for k in record}, record)
            for _ in range(3):
                if action("next").is_visible():
                    action("next").click()
        summary = panel.locator("[data-ar-summary]")
        expect(summary).to_be_visible()
        self.capture("原始实收" if save else "回读实收", summary=summary.inner_text(), record=record)
        self.contains("未收余额", summary.inner_text(), int(record["total"])-int(record["advance"]))
        self.check("实收无挂起修改", action("save").is_visible() or action("review").is_visible(), False)
        action("exit").click()
        expect(panel).to_be_hidden()
        self.field("back").click()
        expect(self.host).to_have_attribute("data-export-step", "home")
        self.go("result")

    def prepare(self, kind, receipt):
        self.new(STORIES[kind])
        self.turns = []
        self.check("新编号无上单报价", [self.field(k).input_value() for k in ("price", "fx", "qty")], [""]*3)
        self.fill(**ORDERS[kind])
        self.before = self.prices()
        expected = dict(labelA="", labelB="", scopeA="full", scopeB="full", funds="") | ORDERS[kind]
        self.check("原报价十九栏", self.before, expected)
        self.go("result")
        if receipt:
            self.receipt(receipt, save=True)
        self.original = saved(self)
        self.check("原话未改", self.original["story"], STORIES[kind])
        self.check("实收初值", self.original["receipt"], receipt)
        self.check("原报价已保存", bool(self.original.get("quote")), True)
        self.data.setdefault("originals", []).append(self.original)
        self.original_result = self.snapshot("原报价结果")
        self.unchanged("试算前")

    def finish(self):
        self.unchanged("操作结束")
        self.page.reload(wait_until="domcontentloaded")
        self.mounted(self.url)
        self.check("刷新后报价原样", self.snapshot("刷新后试算依据"), self.original_result)
        self.unchanged("刷新后")
        if self.original["receipt"]:
            self.receipt(self.original["receipt"])
            self.unchanged("再次退出实收")

    def click_visible(self, control, label):
        expect(control).to_be_visible()
        control.scroll_into_view_if_needed()
        geometry = control.evaluate(CAL["HIT"])
        self.capture(label, geometry=geometry)
        self.check(label + "九点命中", geometry["inside"] and geometry["hits"] == 9 and not geometry["disabled"], True)
        control.click()

    def action(self, key):
        return self.fx.locator(f'[data-fx-action="{key}"]')

    def input(self, key):
        return self.fx.locator(f'[data-fx-field="{key}"]')

    def screen(self, step, fields):
        expect(self.host).to_have_attribute("data-export-step", "exchange")
        expect(self.fx).to_have_attribute("data-fx-step", step)
        expect(self.fx).to_be_visible()
        keys = self.host.locator(":is(input,select,textarea):visible").evaluate_all("es=>es.map(e=>e.dataset.fxField)")
        self.check(step + "全页只问本组且至多两项", keys, fields)
        self.check(step + "没有横向滚动", self.page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), True)
        self.check(step + "原结果已收起", self.field("summary").is_visible(), False)
        if step != "result":
            self.check(step + "未确认前无结果", self.fx.locator(".eq-fx-row:visible").count(), 0)
        self.unchanged(step)
        values = {k: self.input(k).input_value() for k in fields}
        self.capture("收汇-" + step, fields=values, text=self.fx.inner_text())
        return values

    def history(self, label):
        panel = self.page.locator("#companion-panel")
        for kind in ("question", "answer"):
            actual = panel.locator(".companion-turn .companion-" + kind).all_text_contents()
            self.check(label + "同号保留历轮" + kind, list(map(compact, actual)), [compact(t[kind]) for t in self.turns])

    def question(self, key, confirm=False):
        row = self.ask(key, QUESTIONS[key])
        self.turns.append(row)
        self.history(key)
        self.unchanged(key)
        self.check(key + "本机回答", "本机" in row["source"], True)
        self.check(key + "未自动打开", self.fx.is_visible(), False)
        text = row["answer"]
        if key in TRIALS:
            for name, ok in money_checks(text, key, answer=True).items():
                self.check(key + name, ok, True)
            if key[0] == "T":
                self.check(key + "只到港的A不参与收汇", "方案A" not in compact(text), True)
            if not confirm:
                self.check(key + "费用未知仅条件试算", bool(re.search("暂不另计|暂不计|未另计", text)), True)
        else:
            question = {"T-unclear": "已换|换成|锁定|折算", "T-unknown": "费", "T-none": "汇率|折算|多少"}[key]
            self.check(key + "只问缺项", bool(re.search(question, text)) and len(re.findall("[？?]", text)) == 1, True)
            self.check(key + "不沿用其他单结果", not re.search(r"方案 *[AB]|毛利 *[\d,]+|7\.68|18,?720", text), True)
        if key == "T-fixed":
            self.check("锁定不当作到账", "锁定" in text and not re.search("已到账|已收款|可用资金", text), True)
        choices = self.page.locator("#companion-panel [data-trade-next]:visible")
        actions = choices.evaluate_all("es=>es.map(e=>e.dataset.tradeNext)")
        self.check(key + "仅确认费用后给本轮操作", actions, ["exchange"] if confirm else [])
        if not confirm:
            self.check(key + "不把未知费用认作零", not re.search(r"无额外手续费|手续费[为按]?[0零]|建议.{0,8}填0", compact(text)), True)
            return
        button = self.page.locator('#companion-panel button[data-trade-next="exchange"]:visible')
        expect(button).to_have_count(1)
        current = button.evaluate("""e=>{
          const turns=e.closest('#companion-panel').querySelectorAll('.companion-turn');
          return !e.closest('.companion-turn')||turns[turns.length-1].contains(e);
        }""")
        self.check(key + "不点上一轮操作", current, True)
        if not current:
            raise AssertionError("未找到本轮打开按钮")
        self.click_visible(button, "助手核对收汇入口")
        expect(self.fx).to_be_visible()
        self.close_chat()
        self.history("进入核对后")

    def open_manual(self):
        self.close_chat()
        expect(self.host).to_have_attribute("data-export-step", "result")
        details = self.field("breakdown")
        summary = details.locator(":scope > summary")
        if details.get_attribute("open") is not None:
            summary.click()
        self.check("明细折叠无常驻汇率按钮", self.entry.is_visible(), False)
        summary.click()
        self.click_visible(self.entry, "报价明细入口")

    def trial(self, key, *, assisted=False):
        fixed, cny, rate, fee = TRIALS[key]
        expected = oracle(key)
        if not assisted:
            self.open_manual()
        initial = self.screen("fixed", ["fixed", "cny"])
        self.check(key + "原币和人民币待人工核对", initial,
                   dict(fixed=fixed, cny=cny) if assisted else dict(fixed="", cny=""))
        self.check("本单总额及币种", expected["currency"]+expected["total"] in compact(self.fx.inner_text()), True)
        if not assisted and fixed == "0":
            self.action("all").click()
        else:
            if not assisted:
                self.input("fixed").fill(fixed)
                self.input("cny").fill(cny)
            self.action("next").click()
        fields = ["rate", "fee"] if rate else ["fee"]
        amounts = self.screen("rate", fields)
        required = {k: v if assisted else "" for k, v in zip(FIELDS[2:], (rate, fee)) if k in fields}
        self.check(key + "余款汇率和费用", amounts, required)
        if rate:
            self.check("仅未确定部分使用试算汇率",
                       expected["currency"]+expected["remaining"] in compact(self.fx.inner_text()), True)
            if not assisted:
                self.input("rate").fill(rate)
        else:
            self.check("全部确定无余款汇率", self.input("rate").count(), 0)
        if not assisted:
            self.action("next").click()
            expect(self.input("fee")).to_have_attribute("aria-invalid", "true")
            expect(self.input("fee")).to_be_focused()
            expect(self.fx.locator('[role="alert"]')).to_contain_text("费用")
            self.check("空费用仍未知", self.screen("rate", fields)["fee"], "")
            self.input("fee").fill(fee)
        self.action("next").click()
        self.screen("result", [])
        self.check_result(key, expected)
        if key == "T-whole":
            self.exit_trial()
            if assisted:
                self.history("全额确定退出后")
            return
        self.action("back").click()
        self.check("上一步保留本次输入", self.screen("rate", fields),
                   {k: v for k, v in zip(FIELDS[2:], (rate, fee)) if k in fields})
        self.action("back").click()
        self.check("再次返回核对折算额", self.screen("fixed", ["fixed", "cny"]), dict(fixed=fixed, cny=cny))
        self.exit_trial()
        if assisted:
            self.history("退出收汇后")

    def check_result(self, key, expected):
        text = compact(self.fx.inner_text())
        self.check(key + "整批新收入", "折合" + expected["revenue"] + "元" in text, True)
        blocks = self.fx.locator(".eq-fx-row:visible")
        self.check(key + "仅核全程路线", blocks.count(), len(expected["rows"]))
        for route, row in expected["rows"].items():
            block = blocks.filter(has=self.page.locator("h3", has_text=re.compile(r"方案\s*" + route)))
            expect(block).to_have_count(1)
            for label, ok in money_checks(block.inner_text(), key, route).items():
                self.check(key + route + label, ok, True)
            details = block.locator("details")
            if row["floor"] is None:
                self.check("全额已定不列保本或目标汇率", details.count(), 0)
                self.check("全额不展示伪门槛", bool(re.search("保本|至少按|0\\.000000", block.inner_text())), False)
            else:
                details.locator("summary").click()
                limits = compact(details.inner_text())
                self.check(key + route + "剩余保本汇率向上六位", "保本至少按"+row["floor"]+"。" in limits, True)
                self.check(key + route + "剩余目标汇率向上六位", "达到目标毛利率至少按"+row["target"]+"。" in limits, True)
            block.scroll_into_view_if_needed()
            self.capture(key + route + "整批毛利与门槛", output=block.inner_text())

    def exit_trial(self):
        self.action("exit").click()
        expect(self.host).to_have_attribute("data-export-step", "result")
        expect(self.fx).to_be_hidden()
        expect(self.field("summary")).to_be_visible()
        self.check("主动退出留在同一报价结果", self.snapshot("退出收汇后"), self.original_result)
        self.unchanged("主动退出")


def cross(run):
    # Identical prices on two IDs prevent a quote fingerprint alone from passing this check.
    run.prepare("T", RECEIPTS["T"])
    first = run.url, run.before, run.original, run.original_result
    run.question("T-fee", confirm=True)
    run.check("首单打开仍需确认", run.screen("fixed", ["fixed", "cny"]), dict(fixed="2400", cny="18720.00"))
    run.prepare("T", None)
    run.check("相同报价另有独立编号", run.url != first[0], True)
    run.question("T-none")
    run.open_manual()
    run.check("新单无旧单参数", run.screen("fixed", ["fixed", "cny"]), dict(fixed="", cny=""))
    run.action("all").click()
    run.check("新单无旧汇率或费用", run.screen("rate", ["rate", "fee"]), dict(rate="", fee=""))
    run.exit_trial()
    run.finish()
    url, run.before, run.original, run.original_result = first
    run.page.goto(url, wait_until="domcontentloaded")
    run.mounted(url)
    run.unchanged("切回首单")
    run.check("首单报价原样", run.snapshot("返回首单"), run.original_result)
    run.open_manual()
    run.check("重新打开不保存试算", run.screen("fixed", ["fixed", "cny"]), dict(fixed="", cny=""))
    run.exit_trial()
    run.finish()


def panel_followup(run):
    run.prepare("T", RECEIPTS["T"])
    run.open_manual()
    for step, keys in [("fixed", FIELDS[:2]), ("rate", FIELDS[2:])]:
        run.screen(step, list(keys))
        for name in keys:
            run.input(name).fill(TRIALS["T-fee"][FIELDS.index(name)])
        run.action("next").click()
    run.screen("result", [])
    run.check_result("T-fee", oracle("T-fee"))
    for code, rate in [("T-next", "7.66"), ("T-move", "7.56")]:
        row = run.ask(code, QUESTIONS[code])
        run.turns.append(row)
        run.history(code)
        body = compact(row["answer"]).replace(",", "")
        profit = Decimal("18720") + 9600 * Decimal(rate) - 81300 - 100
        run.check(code + "同一助手本机接续", "本机" in row["source"], True)
        run.check(code + "只折余款", all(v in body for v in ("18720", "9600", rate, "手续费100元", str(profit))), True)
        run.check(code + "不重开一份", run.page.locator("#companion-panel [data-trade-next]:visible").count(), 0)
        run.unchanged(code)
    run.close_chat()
    run.check("未将聊天试算写回表单", "11048.00" in compact(run.fx.inner_text()).replace(",", ""), True)
    run.exit_trial()
    row = run.ask("退出后只用报价", QUESTIONS["T-from-original"])
    body = compact(row["answer"]).replace(",", "")
    run.check("退出后基准仍为7.80", "7.70" in body and "11100" in body and "18720" not in body, True)
    run.close_chat()
    run.finish()


def scenario(run, case):
    if case == "T-follow":
        return panel_followup(run)
    if case == "cross":
        return cross(run)
    receipt = RECEIPTS[case[0]]
    if case == "T-fixed":
        receipt = dict(receipt, advance="0")
    elif case in ("T-whole", "T-unknown", "F-all"):
        receipt = None
    run.prepare(case[0], receipt)
    if case == "T-unknown":
        run.question(case)
        run.question("T-replied", confirm=True)
        run.trial("T-replied", assisted=True)
    elif case == "T-unclear":
        run.question(case)
        run.question("T-confirm")
        run.close_chat()
    elif case in ("T-fee", "T-whole"):
        run.question(case, confirm=True)
        run.trial(case, assisted=True)
        if case == "T-fee":
            run.question("T-zero", confirm=True)
            run.trial("T-zero", assisted=True)
    else:
        run.question(case)
        run.trial(case)
        if case == "T-fixed":
            # The same order still has zero receipts even if the entire amount is locked.
            run.trial("T-whole")
        if case == "T-converted":
            for follow in ("T-limit", "T-over"):
                run.question(follow, confirm=True)
                run.trial(follow, assisted=True)
    run.finish()


def exercise(browser, root, width, case, fingerprints):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, browser=browser.version, testSHA256=SHA, orders={}, steps=[],
                checks=[], assets={}, errors=[], privateAttempts=0, blockedAttempts={}, markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    QA["serial_assets"](ctx, data)
    run = ExchangeRun(page, folder, data)

    def observe(req):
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
    page.on("download", lambda _: data["errors"].append("非预期下载"))
    try:
        scenario(run, case)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        run.check("业务请求均被拦截", all(code == 503 for _, code in data["responses"]), True)
        run.check("本场原单号数量", len(data["orders"]), 2 if case == "cross" else 1)
        run.check("逐场关键脚本指纹与预检一致", {k:data["assets"].get("/"+k) for k in ASSETS}, fingerprints)
        run.check("无原话或询单外发尝试", data["privateAttempts"], 0)
        run.check("未请求外站", any("off-origin" in k for k in data["blockedAttempts"]), False)
        failed = [item["label"] for item in data["checks"] if not item["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, checks=len(data["checks"]),
                screenshots=len(data["steps"]), markers=data["markers"], orders=list(data["orders"]), file=folder.name + "/result.json")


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
        routes = (OPS.parent / "routes.html").read_text("utf-8-sig")
        for name in ASSETS:
            if name not in routes or "/" + name not in QUOTE["PUBLIC"] or not (OPS.parent / name).is_file():
                raise RuntimeError(name + " 尚未接入本机静态白名单或入口")
        index["pinned"] = {k: sha256((OPS.parent / k).read_bytes()).hexdigest() for k in ASSETS}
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
                    index["runs"].append(exercise(browser, root, width, case, index["pinned"]))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(ids) == sum(2 if row["case"] == "cross" else 1 for row in index["runs"])
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
