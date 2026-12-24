"""TASK-027 采购早询与复开改价。临时 Chrome，本机静态白名单，原生点击，不采用单据、不外发。"""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
AUTO = QA["QUOTE"]  # 原样使用 test-auto-quote-browser.py 的隔离器
BASE = "http://127.0.0.1:8875/"
NEXT = '#controls [data-action="next"]:visible'
AMOUNT = '#work [data-value="imported"]'
OPEN = '[data-offers-open]'
DIALOG = "dialog#supply-compare"
INQUIRE = "[data-offer-inquire]"
REQUEST = "从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。"
STORIES = {
    "quick": REQUEST + "只想向供应商补询，暂时还没有报价。",
    "early": REQUEST + "只想向供应商补询，暂时还没有报价。",
    "revise": REQUEST + "在海南组装成水泵，成品卖到广东。我有两张人民币到仓价，今天想知道哪家划算。",
}
BATCH = {"item": "6205-2RS密封轴承", "qty": "1200", "unit": "套"}
GOAL = {"place": "海口工厂收货区", "deadline": "20"}


def save(path, content):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(content, stream, ensure_ascii=False, indent=2)


def order_id(page):
    return parse_qs(urlsplit(page.url).query).get("order", [""])[0]


def in_view(node):
    return node.evaluate("""el => {
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }""")


class Case:
    def __init__(self, page, folder, evidence):
        self.p, self.folder, self.log = page, folder, evidence
        self.box = page.locator(DIALOG)

    def check(self, label, ok):
        self.log["checks"].append({"label": label, "ok": bool(ok)})
        if not ok:
            raise AssertionError(label)

    def stage(self):
        return self.box.get_attribute("data-offer-step") if self.box.is_visible() else None

    def capture(self, label):
        p = self.p
        p.wait_for_timeout(220)
        panel = self.box if self.box.is_visible() else p.locator("body")
        fields = panel.locator("[data-offer-field]:visible").evaluate_all(
            "els => Object.fromEntries(els.map(e => [e.dataset.offerField,e.value]))")
        name = f"{len(self.log['screens']):02d}-{label}.png"
        p.screenshot(path=self.folder / name)
        self.log["screens"].append(dict(png=name, stage=self.stage(), fields=fields, text=panel.inner_text(),
                                        clicks=len(self.log["clicks"]), order=order_id(p)))
        if self.stage():
            self.check(label + " 最多三个报价输入项", len(fields) <= 3)
            self.check(label + " 沿用同号", order_id(p) == self.log["order"])

    def click(self, selector):
        node = self.p.locator(selector).first
        expect(node).to_be_visible()
        self.log["clicks"].append(dict(text=node.inner_text().strip(), selector=selector, inView=in_view(node)))
        node.click()

    def enter(self, case):
        p = self.p
        p.goto(BASE + "?journey=new", wait_until="domcontentloaded")
        QA["COMMON"]["skip_opening"](p)
        p.locator("#story").fill(STORIES[case])
        self.capture("story")
        self.click('#controls [data-action="routes"]:visible' if case=="quick" else NEXT)
        expect(p.locator("body")).to_have_attribute("data-page", "1")
        self.capture("destination")
        if case=="quick":
            self.log["order"]=order_id(p)
            self.check("工厂收货不等于岛内销售", not p.locator('[data-flow-date]:visible').count())
            self.check("入口不同时索要两份料件资料", not p.locator('#work [data-public]:visible').count())
            self.check("准备页允许先问价", p.locator(OPEN).is_visible())
            self.targets()
            self.click(OPEN)
            expect(self.box).to_be_visible()
            return
        flow = "unknown" if case == "early" else "mainland"
        target = f'[data-flow="{flow}"]'
        if not p.locator(target).is_visible() and p.locator('#work details:has([data-flow])').count():
            self.click('#work details:has([data-flow]) > summary')
        if p.locator(target).is_visible() and p.locator(target).get_attribute("aria-pressed") != "true":
            self.click(target)
        self.capture(flow)
        if p.locator(target).is_visible():
            self.check("去向已确认 " + flow, p.locator(target).get_attribute("aria-pressed") == "true")
        if p.locator("body").get_attribute("data-page") == "1":
            self.click(NEXT)
        expect(p.locator(AMOUNT)).to_be_visible()
        self.log["order"] = order_id(p)
        self.capture("entry")
        self.check("新订单有编号且进口金额未填写", self.log["order"] and p.locator(AMOUNT).input_value() == "")
        self.check(flow + " 在进口料件页有采购入口 [data-offers-open]", p.locator(OPEN).is_visible())
        self.click(OPEN)
        expect(self.box).to_be_visible()

    def targets(self):
        taps=self.p.locator('#title:visible, #intro:visible, #work [data-offers-open]:visible, #work [data-flow]:visible, #work summary:visible').evaluate_all("""
        rows=>rows.map(el=>{
            const r=el.getBoundingClientRect();
            const inside=r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth;
            let n=0;
            for(const x of [.12,.5,.88])for(const y of [.12,.5,.88]){
                if(el.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height*y)))n++;
            }
            return {name:el.innerText,inside,n};
        })
        """)
        self.log["targets"]=taps
        self.check("询价入口不重复", self.p.locator('#work .lead-actions:visible').count()==0)
        self.check("主要选择在首屏且九点无遮挡", len(taps)>0 and all(x['inside'] and x['n']==9 for x in taps))

    def edit(self, stage, values, advance=True):
        self.check("当前页 " + stage, self.stage() == stage)
        for key, value in values.items():
            field = self.box.locator(f'[data-offer-field="{key}"]')
            before = field.input_value()
            self.log["fields"].append(dict(stage=stage, field=key, before=before, expected=value))
            if before == "":  # 原话若已带入，只核对，不清空或覆盖已有值
                if key == "scope":
                    field.select_option(value)
                else:
                    field.fill(value)
            self.check(key + " 已确认", field.input_value().strip() == value)
        self.capture(stage)
        if advance:
            self.click("[data-offer-next]")

    def inquiry(self, side):
        expect(self.box.locator("#offer-preview")).to_be_visible()
        self.capture("letter-"+side)
        text = self.box.locator("#offer-preview").inner_text()
        compact = re.sub(r"\s+", "", text)
        self.check("本单规格、数量、单位、地点和期限", all(x in compact for x in
                   (BATCH["item"], "1200套", GOAL["place"], "20个自然日")))
        # 询单只有规格、批量、期限可带数字。移去这些事实再检查，避免把数量误当成 1,200 元差价。
        rest = compact.replace(BATCH["item"], "").replace("1200套", "").replace("20个自然日", "")
        self.check("无甲乙、A/B、成本、差价及内部金额", not re.search(
            r"甲|乙|[AB]|\d|人民币|CNY|元|￥|成本|预算|利润|毛利|差价|垫资|底价|汇率", rest, re.I))
        if side == "A":
            self.check("无报价时补问单价、币种和费用", all(x in text for x in ("单价", "币种", "运费", "税费")))
        else:
            self.check("乙晚交需单列加急费", "加急费" in text)
        self.check("草稿未进入采用确认", not self.box.locator("[data-offer-confirm]:visible").count())
        self.click("[data-offers-close]")
        self.capture("closed")
        if self.log.get('quick'):
            self.check("仍在原单准备页", order_id(self.p)==self.log["order"] and self.p.locator(OPEN).is_visible())
            self.check("从首页到预览四次点击", len(self.log["clicks"])==5)
            self.click(OPEN)
            for key, value in BATCH.items():
                self.check("本页重开沿用"+key,self.box.locator(f'[data-offer-field="{key}"]').input_value()==value)
            self.click("[data-offers-close]")
            self.capture("restored")
            return
        self.check("退出后本单未自动采用进口单据", order_id(self.p) == self.log["order"]
                   and self.p.locator(AMOUNT).input_value() == "")

    def early(self):
        self.edit("batch", BATCH)
        self.edit("goal", GOAL, advance=False)
        self.check("第二页直接生成补询", self.box.locator(INQUIRE).is_visible())
        self.click(INQUIRE)
        self.check("无需经过任一家价格、范围或结果页", self.stage() == "letterA")
        self.inquiry("A")

    def jump(self, target):
        selector = f'[data-offer-go="{target}"]:visible'
        if not self.box.locator(selector).count():
            self.click("[data-offer-jump] > summary")
        self.click(selector)

    def totals(self, second, saving):
        self.check("回到比价结论", self.stage() == "result")
        row = self.box.locator("tbody tr").filter(has_text="到厂合计")
        amounts = [re.sub(r"[\s,，元]", "", t) for t in row.locator("td").all_inner_texts()]
        self.check("甲乙整批总价 " + second, amounts == ["74400", second])
        text = re.sub(r"[\s,，]", "", self.box.inner_text())
        self.check("甲按期，乙便宜 " + saving + " 元但晚两天",
                   "只有甲" in text and "晚2天" in text and saving+"元" in text)

    def to_result(self):
        # locator.click() 会隐式滚动。把屏外目标单列为一次移动，保留两次点击的独立结果。
        events = self.log["afterTax"] = []

        def press(node):
            expect(node).to_be_visible()
            if not in_view(node):
                start = self.box.evaluate("el => el.scrollTop")
                top = node.bounding_box()["y"]
                node.scroll_into_view_if_needed()
                self.capture("scroll-to-result")
                end = self.box.evaluate("el => el.scrollTop")
                events.append(dict(kind="scroll", targetY=top, topBefore=start, topAfter=end))
            event = dict(kind="click", text=node.inner_text().strip(), inView=in_view(node))
            events.append(event)
            self.log["clicks"].append(event)
            node.click()

        if self.stage() == "result":
            return
        direct = self.box.locator('[data-offer-go="result"]:visible')
        shortcut = self.box.get_by_role("button", name=re.compile(r"(看|回|查|比较|更新).*(结果|结论)"))
        if direct.count():
            press(direct.first)
        elif shortcut.count() == 1:
            press(shortcut)
        else:
            press(self.box.locator("[data-offer-jump] > summary"))
            self.capture("result-menu")
            press(direct.first)

    def revise(self):
        self.edit("batch", BATCH)
        self.edit("goal", dict(GOAL, common="0"))
        for side, price, days, advance in [("A", "62", "18", "30"), ("B", "61", "22", "50")]:
            for step, fields in [
                ("price", {"price": price}),
                ("carriage", {"freight": "0", "insurance": "0"}),
                ("port", {"port": "0", "truck": "0", "tax": "0"}),
                ("terms", {"days": days, "advance": advance}),
            ]:
                self.edit(step + side, {key+side: value for key, value in fields.items()})
        self.edit("scope", {"scope": "same"})
        self.capture("original")
        self.totals("73200", "1200")
        self.click("[data-offers-close]")
        self.check("建样后尚未采用", self.p.locator(AMOUNT).input_value() == "")
        self.click(OPEN)
        self.capture("reopened")
        self.totals("73200", "1200")
        self.jump("portB")
        self.capture("before-tax")
        field = self.box.locator('[data-offer-field="taxB"]')
        self.check("复开沿用乙税款 0", field.input_value() == "0")
        field.fill("350")
        self.check("只改乙税款为 350", field.input_value() == "350")
        self.capture("updated-tax")
        self.to_result()
        self.capture("updated-result")
        self.check("改税后至多两次点击", sum(e["kind"] == "click" for e in self.log["afterTax"]) <= 2)
        self.totals("73550", "850")
        self.check("向乙补询首屏可点", in_view(self.box.locator('[data-offer-letter="B"]')))
        self.click('[data-offer-letter="B"]')
        self.inquiry("B")
        self.check("改税后至多两个操作回到结论（含必要滚动）", len(self.log["afterTax"]) <= 2)


def exercise(browser, root, width, name):
    folder = root / f"{width}-{name}"
    folder.mkdir()
    data = dict(story=STORIES[name], width=width, browser=browser.version, fields=[], screens=[], clicks=[],
                errors=[], checks=[], assets={}, blocked={}, external=0)
    page = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    QA["serial_assets"](page.context, data)
    page.set_default_timeout(6500)

    def observe(req):
        url = urlsplit(req.url)
        if not req.url.startswith(BASE):
            data["external"] += 1
        elif req.method not in {"GET", "HEAD"} or url.path not in AUTO["PUBLIC"]:
            key = req.method + " " + url.path
            data["blocked"][key] = data["blocked"].get(key, 0) + 1

    page.context.on("request", observe)
    case = Case(page, folder, data)
    try:
        case.enter(name)
        data['quick']=name=='quick'
        if name in ("early","quick"):
            case.early()
        else:
            case.revise()
    except AssertionError as exc:
        data["failure"] = str(exc)
        case.capture("failed")
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            case.capture("error")
    finally:
        try:
            page.goto("about:blank", wait_until="load")
            page.context.unroute_all(behavior="wait")
            page.context.close()
        except Exception:
            data["errors"].append(traceback.format_exc())
        data["status"] = "ERROR" if data["errors"] or data["external"] else "FAIL" if "failure" in data else "PASS"
        save(folder / "result.json", data)
    row = dict(case=folder.name, status=data["status"], shots=len(data["screens"]), checks=len(data["checks"]),
               failure=data.get("failure"), errors=data["errors"][:1], order=data.get("order"),
               blocked=data["blocked"], external=data["external"], afterTax=data.get("afterTax"))
    print(row, flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, nargs="+", choices=(390, 1440), default=[390, 1440])
    opts = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-product-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    index = dict(script=sha256(Path(__file__).read_bytes()).hexdigest(), runs=[])
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome")
        try:
            for width in dict.fromkeys(opts.widths):
                for name in STORIES:
                    index["runs"].append(exercise(browser, root, width, name))
        finally:
            browser.close()
            save(root / "index.json", index)
    return int(any(row["status"] != "PASS" for row in index["runs"]))


if __name__ == "__main__":
    raise SystemExit(main())
