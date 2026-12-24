"""TASK-027. Cross-tab import quotes and stale adoption on the isolated local preview."""
import argparse
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_document_field


OPS = Path(__file__).resolve().parent
UI = runpy.run_path(str(OPS / "test-import-offers-browser.py"))
AUTO = UI["AUTO"]  # test-auto-quote-browser.py, including its original context-wide whitelist
QA = UI["QA"]
BASE = "http://127.0.0.1:8875/"
AMOUNT, OFFER, STEPS = UI["AMOUNT"], UI["OFFER"], UI["STEPS"]
OTHER = "从泰国进口密封圈，在海南组装水泵，成品卖到广东。"
PLACE = "三亚工厂收货区"
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()


def record(page, oid):
    # Only the chosen synthetic order. No app helpers, which could migrate or update the book.
    return page.evaluate("""id => {
      const book=JSON.parse(localStorage.getItem('hainan_trade_desk_v16'));
      const rows=book.orders.filter(o=>o.id===id);
      if(rows.length!==1) throw Error('编号不唯一或丢失');
      const o=rows[0], v=o.voyage;
      return {offers:o.importOffers||{},amount:v.imported||'',
        mode:JSON.parse(v.quoteModes||'{}').imported||'',
        lines:JSON.parse(v.lineDrafts||'{}').imported||[],
        materials:o.materials.filter(m=>m.kind==='import').map(m=>[m.voyageAggregate,m.amount])};
    }""", oid)


class Tab(UI["Offers"]):
    def bind(self, oid):
        expect(self.page.locator("body")).to_have_attribute("data-page", "2")
        expect(self.page.locator(AMOUNT)).to_be_visible()
        self.oid = oid
        self.check("核对页面订单编号", UI["order_id"](self.page), oid)

    def saved(self):
        return record(self.page, self.oid)

    def proof(self, name):
        self.check(name + "编号", UI["order_id"](self.page), self.oid)
        visible = self.dialog if self.dialog.is_visible() else self.page.locator("#work")
        self.capture(name, order=self.oid, saved=self.saved(), text=visible.inner_text()[:1600])

    def open_sheet(self, step):
        self.page.locator(UI["OPEN"]).click()
        self.step(step)

    def edit(self, step, **values):
        if self.dialog.get_attribute("data-offer-step") != step:
            self.jump(step)
        self.fill(step, values)
        current = self.saved()["offers"]
        for key, value in values.items():
            self.check("存储端 " + key, current.get(key), value)

    def obsolete(self, name, target):
        reload_button = self.dialog.locator("[data-offer-reload]")
        expect(reload_button).to_be_visible()
        expect(self.dialog.locator(".offer-status")).to_contain_text(re.compile("更新|更改|核对"))
        expect(self.dialog.locator("[data-offer-field], [data-offer-confirm]")).to_have_count(0)
        self.proof(name)
        reload_button.click()
        self.step(target)

    def preview(self, side, amount):
        self.step("result")
        docs = self.dialog.locator("[data-offer-docs]")
        if docs.get_attribute("open") is None:
            docs.locator("summary").click()
        self.dialog.locator(f'[data-offer-use="{side}"]').click()
        button = self.dialog.locator(f'[data-offer-confirm="{side}"]')
        expect(button).to_be_visible()
        self.check("待确认单据额 " + side, UI["money"](button.inner_text()) == {amount}, True)
        self.check("确认前未带入金额", self.saved()["amount"], "")
        self.proof("待确认" + side)
        return button

    def refresh(self):
        # Chrome releases the previous document's response bodies on reload.
        self.collect_assets()
        self.page.reload(wait_until="domcontentloaded")
        self.bind(self.oid)

    def line(self, field):
        control = self.page.locator(f'[data-line-num="0"][data-line-field="{field}"]')
        return show_document_field(control)


def new_order(tab, story):
    page = tab.page
    page.goto(BASE + "?journey=new", wait_until="domcontentloaded")
    QA["COMMON"]["skip_opening"](page)
    page.locator("#story").fill(story)
    expect(page.locator(UI["NEXT"])).to_contain_text("询价比价或逐项核对")
    page.locator(UI["NEXT"]).click()
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    page.locator(UI["NEXT"]).first.click()
    expect(page.locator(AMOUNT)).to_have_value("")
    tab.bind(UI["order_id"](page))
    tab.proof("首页新建进口单")
    tab.open_sheet("batch")


def prepare(old, peer):
    new_order(old, UI["STORY"])
    for step in STEPS:
        if step == "result":
            break
        old.step(step)
        old.fill(step, OFFER)
        old.dialog.locator("[data-offer-next]").click()
    old.step("result")
    old.amounts("初始", "到厂合计", ("75000", "73860"))
    old.check("29 栏逐页录入", old.saved()["offers"], OFFER)
    old.proof("初始报价")
    peer.page.goto(old.page.url, wait_until="domcontentloaded")
    peer.bind(old.oid)
    peer.check("同编号第二页回读原始报价", peer.saved(), old.saved())


def protect(old, peer, case):
    # Leave the first tab at the final confirmation while the other tab fills the order.
    button = old.preview("A", 69600)
    p = peer.page
    if case == "manual":
        amount, row = "48765.43", {}
        p.locator(AMOUNT).fill(amount)
        p.locator(AMOUNT).press("Tab")
    elif case == "invoice":
        amount = "43210.56"
        p.locator('[data-document-mode="total"]').click()
        row = dict(currency="CNY", documentTotal=amount, freightStatus="included", insuranceStatus="included")
        peer.line("documentTotal").fill(amount)
        for key in ("freightStatus", "insuranceStatus"):
            peer.line(key).select_option(row[key])
    elif case == "pending":
        # The order's RMB amount is empty, but a colleague already entered an invoice.
        amount = ""
        p.locator('[data-document-mode="total"]').click()
        row = dict(currency="JPY", documentTotal="1789500", freightStatus="included", insuranceStatus="included")
        peer.line("currency").select_option("JPY")
        peer.line("documentTotal").fill(row["documentTotal"])
        expect(peer.line("exchange")).to_have_value("")
        for key in ("freightStatus", "insuranceStatus"):
            peer.line(key).select_option(row[key])
    else:
        amount = "68160"
        row = dict(currency="USD", unitPrice="8", exchange="7.10", quantity="1200",
                   freightStatus="extra", insuranceStatus="extra", freightAmount="0", insuranceAmount="0")
        peer.open_sheet("result")
        peer.preview("B", 68160).click()
        expect(peer.dialog).to_be_hidden()
    expect(p.locator(AMOUNT)).to_have_value(re.compile(r"^" + re.escape(amount) + r"(?:\.00)?$") if amount else "")
    occupied = peer.saved()
    peer.check("第二页整批金额已保存", UI["same_value"](occupied["amount"], amount), True)
    peer.check("第二页单据行数", len(occupied["lines"]), int(bool(row)))
    if row:
        # rememberLines uses pending until the exchange rate is known.
        peer.check("第二页明细口径", occupied["mode"], "pending" if case == "pending" else "lines")
        for field, value in row.items():
            peer.check("第二页明细 " + field, occupied["lines"][0].get(field), value)
    peer.proof("第二页已存进口金额")
    old.check("旧页点击前可读到最新单据", old.saved(), occupied)
    button.click()
    old.check("拒绝采用后保留整份单据与原报价", old.saved(), occupied)
    old.proof("旧页确认后的回执")
    expect(old.dialog.locator(".offer-status")).to_contain_text(re.compile("保留|未带入|已变化"))
    old.dialog.locator("[data-offers-close]").click()
    if case == "pending":
        old.proof("关闭后未刷新原页")
        old.page.locator(UI["NEXT"]).first.click()
        old.check("旧页点下一步保留待核单据", old.saved(), occupied)
        old.proof("旧页下一步")
        if old.page.locator("body").get_attribute("data-page") != "2":
            old.page.locator('#progress [data-step="2"]').click()
            old.bind(old.oid)
        old.check("返回进口料件保留待核单据", old.saved(), occupied)
        old.proof("回到进口料件")
    for tab in (old, peer):
        tab.refresh()
        tab.check("刷新后整份单据与原报价不变", tab.saved(), occupied)
        tab.check("刷新后金额", UI["same_value"](tab.page.locator(AMOUNT).input_value(), amount), True)
        for field, value in row.items():
            tab.check("刷新后显示 " + field, UI["same_value"](tab.line(field).input_value(), value), True)
        if case == "pending":
            expect(tab.line("exchange")).to_have_value("")
        tab.proof("两页刷新回读")


def exchange(old, peer):
    peer.open_sheet("result")
    old.preview("A", 69600)
    peer.edit("priceA", priceA="1200")
    old.obsolete("旧单价不能采用", "result")
    old.preview("A", 75240)
    old.dialog.locator('[data-offer-go="result"]').click()
    old.edit("priceB", priceB="9")
    peer.obsolete("另一家改价后重新读取", "result")
    peer.jump("priceB")
    expect(peer.field("fxB")).to_have_value("7.10")
    peer.field("fxB").click()
    old.edit("priceB", currencyB="EUR")
    expect(old.field("fxB")).to_have_value("")
    peer.obsolete("旧页不能继续填美元汇率", "priceB")
    expect(peer.field("currencyB")).to_have_value("EUR")
    expect(peer.field("fxB")).to_have_value("")
    blank = dict(OFFER, priceA="1200", priceB="9", currencyB="EUR", fxB="")
    peer.check("只清乙方汇率", peer.saved()["offers"], blank)
    old.jump("result")
    old.dialog.locator("[data-offer-docs] > summary").click()
    expect(old.dialog.locator('[data-offer-use="A"]')).to_be_visible()
    expect(old.dialog.locator('[data-offer-use="B"]')).to_be_hidden()
    expect(old.dialog.locator('[data-offer-use="B"]')).to_have_count(0)
    old.check("缺汇率时乙不能计价", "待" in old.cells("到厂合计")[1], True)
    old.proof("换币后乙方待补")
    peer.edit("priceB", fxB="7.80")
    old.obsolete("欧元新汇率已保存", "result")
    old.amounts("同单两页分别改价后", "到厂合计", ("80640", "89940"))
    old.check("两份报价最新值", old.saved()["offers"], dict(blank, fxB="7.80"))
    old.check("比价未写主单", old.saved()["amount"], "")
    old.proof("欧元重新计价")
    old.refresh()
    old.open_sheet("result")
    old.amounts("刷新", "到厂合计", ("80640", "89940"))


def scope(old, peer):
    peer.open_sheet("result")
    old.jump("scope")
    for step, key, value in [("batch", "qty", "2400"), ("goal", "place", PLACE)]:
        expect(old.field("scope")).to_have_value("same")
        peer.edit(step, **{key: value})
        old.obsolete("旧范围确认已作废" + key, "scope")
        expect(old.field("scope")).to_have_value("")
        old.check(key + "修改已同步清空范围", old.saved()["offers"]["scope"], "")
        old.jump("result")
        expect(old.dialog.locator("#offer-title")).to_contain_text("核对")
        old.check("未重确认不报差额", 4980 not in UI["money"](old.dialog.locator(".offer-hint").inner_text()), True)
        old.proof("暂停比较" + key)
        old.jump(step)
        expect(old.field(key)).to_have_value(value)
        old.edit("scope", scope="same")
        peer.obsolete("重新确认最新条件" + key, "result")
        expect(peer.dialog.locator(".offer-hint")).to_contain_text(re.compile(r"甲.*4,?980"))
        peer.proof("核对后恢复比较" + key)
    old.check("新数量和地点保留其余报价", old.saved()["offers"], dict(OFFER, qty="2400", place=PLACE))


def separate(old, peer):
    new_order(old, UI["STORY"])
    old.edit("batch", item=OFFER["item"], qty="1200", unit="套")
    new_order(peer, OTHER)
    old.check("两个不同的本机编号", old.oid != peer.oid, True)
    peer.edit("batch", item="耐油密封圈", qty="300", unit="只")
    old.edit("priceA", currencyA="JPY", priceA="1100", fxA="0.047")
    peer.edit("priceA", currencyA="USD", priceA="2", fxA="7.10")
    for tab, expected in [
        (old, dict(item=OFFER["item"], qty="1200", unit="套", currencyA="JPY", priceA="1100", fxA="0.047")),
        (peer, dict(item="耐油密封圈", qty="300", unit="只", currencyA="USD", priceA="2", fxA="7.10")),
    ]:
        tab.check("异号存储独立", tab.saved()["offers"], expected)
        tab.refresh()
        tab.open_sheet("goal")
        for step in ("batch", "priceA"):
            tab.jump(step)
            for name in STEPS[step]:
                expect(tab.field(name)).to_have_value(expected[name])
            tab.proof("异号刷新" + step)
        tab.check("另一订单活跃时原编号未串单", tab.saved()["offers"], expected)


CASES = ("invoice", "manual", "pending", "adopted", "exchange", "scope", "separate")


def exercise(browser, root, width, case):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(case=case, width=width, height=844, browser=browser.version, started=datetime.now().isoformat(),
                steps=[], panels=[], checks=[], errors=[], blocked={}, console=[], assets={}, external=0, sensitive=0)
    first = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    context = first.context
    context.set_default_timeout(7500)
    other = context.new_page()
    other.on("pageerror", lambda error: data["errors"].append(str(error)))
    old, peer = [Tab(p, folder, data) for p in (first, other)]
    assets = []

    def request(req):
        path = urlsplit(req.url).path
        if not req.url.startswith(BASE):
            data["external"] += 1
        if req.method not in {"GET", "HEAD"} or path not in AUTO["PUBLIC"]:
            label = req.method + " " + path
            data["blocked"][label] = data["blocked"].get(label, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(s in packet or json.dumps(s)[1:-1] in packet for s in
               (UI["STORY"], OTHER, PLACE, OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"])):
            data["sensitive"] += 1

    def response(res):
        path = urlsplit(res.url).path
        if path not in AUTO["PUBLIC"] or not res.url.startswith(BASE):
            if res.status != 503:
                data["errors"].append(f"隔离异常 {path} HTTP {res.status}")
            return
        if res.status >= 300:
            data["errors"].append(f"{path} HTTP {res.status}")
        if path.endswith((".css", ".js")) or path in ("/", "/index.html"):
            assets.append((path, res))

    def console(msg):
        if msg.type in ("error", "warning"):
            path = urlsplit(msg.location["url"]).path
            data["console"].append([msg.type, msg.text[:260], path])
            if not (path.startswith("/api/") and "503" in msg.text):
                data["errors"].append(f"{path} {msg.text[:260]}")

    def collect_assets():
        while assets:
            path, res = assets.pop()
            try:
                digest = sha256(res.body()).hexdigest()
                if data["assets"].setdefault(path, digest) != digest:
                    data["errors"].append("两次加载的静态文件不同 " + path)
            except Exception as exc:
                data["errors"].append(f"{path} {exc}")

    old.collect_assets = peer.collect_assets = collect_assets
    context.on("request", request)
    context.on("response", response)
    context.on("console", console)
    try:
        if case == "separate":
            separate(old, peer)
        else:
            prepare(old, peer)
            if case == "exchange":
                exchange(old, peer)
            elif case == "scope":
                scope(old, peer)
            else:
                protect(old, peer, case)
    except Exception:
        data["errors"].append(traceback.format_exc())
        for label, tab in (("原页", old), ("另页", peer)):
            if not tab.page.is_closed():
                try:
                    tab.capture(label + "异常", body=tab.page.locator("body").inner_text()[:2000],
                                order=tab.saved() if hasattr(tab, "oid") else None)
                except Exception as exc:
                    data["errors"].append(str(exc))
    finally:
        collect_assets()
        context.close()
        old.check("没有站外请求尝试", data["external"], 0)
        old.check("没有外发业务原文", data["sensitive"], 0)
        old.check("加载了比价页面和存储模块", all(path in data["assets"] for path in
                  ("/import-offers-view.js", "/import-offers-store.js", "/voyage-data.js")), True)
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["orders"] = [getattr(t, "oid", None) for t in (old, peer)]
        data["finished"] = datetime.now().isoformat()
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        QA["save"](folder / "result.json", data)
    summary = dict(case=case, width=width, status=data["status"], failed=failed,
                   checks=len(data["checks"]), shots=len(data["steps"]), file=folder.name + "/result.json")
    print(summary, data["errors"][:1], flush=True)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=CASES, default=CASES)
    args = parser.parse_args()
    proof = OPS.parent / "artifacts" / datetime.now().strftime("task027-backend-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    index = dict(status="RUNNING", script=SCRIPT, fixture=UI["SCRIPT"], runs=[], base=BASE,
                 isolation=sha256((OPS / "test-auto-quote-browser.py").read_bytes()).hexdigest())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, proof, width, case))
                    QA["save"](proof / "index.json", index)
        finally:
            browser.close()
    index["status"] = "PASS" if all(r["status"] == "PASS" for r in index["runs"]) else "FAIL"
    QA["save"](proof / "index.json", index)
    return int(index["status"] != "PASS")


if __name__ == "__main__":
    raise SystemExit(main())
