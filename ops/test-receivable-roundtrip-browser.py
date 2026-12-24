"""TASK-027. Export receivables, actual desk backup and isolated Chrome restore."""
import argparse
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROUND = runpy.run_path(str(OPS / "test-export-roundtrip-browser.py"))
UI = ROUND["TEST"]
BASE = "http://127.0.0.1:8875/"
GROUPS = (("currency", "total", "ref"), ("basis", "date", "days"), ("asOf", "advance", "later"))
CONTRACT = dict(currency="EUR", total="12000", ref="QA-AR-74", basis="acceptance",
                date="2027-03-20", days="45", asOf="2027-05-10", advance="2400", later="3000")
NEWER = {**CONTRACT, "asOf": "2027-05-11", "later": "3600"}
SECOND = {**CONTRACT, "currency": "USD", "total": "8900", "ref": "QA-AR-98",
          "advance": "0", "later": "100"}
# The quote and its hypothetical 25% deposit deliberately differ from the EUR contract.
OFFER = dict(qty="100", unit="只", currency="USD", price="115", fx="7.10", feeA="3000", deposit="25")


def raw(page):
    return page.evaluate("localStorage.getItem('hainan_trade_desk_v16')")


def book(page):
    return json.loads(raw(page))


def find(current, oid):
    [row] = [o for o in current["orders"] if o["id"] == oid]
    return row


class Tab(UI["ExportRun"]):
    def pause_prompts(self):
        # A modal import confirmation makes the assistant behind it inert.
        # Only click the visible pause button when the page can receive input.
        if self.data["width"] < 600:
            pause = self.page.locator(
                'body:not(:has(dialog[open])) #tariff-companion .companion-invitation:visible [data-pause]:visible'
            )
            self.page.add_locator_handler(pause, lambda: pause.click())

    def sibling(self):
        page = self.page.context.new_page()
        page.on("pageerror", lambda error: self.data["errors"].append(str(error)))
        return Tab(page, self.folder, self.data)

    def visit(self, url):
        self.page.goto(url, wait_until="domcontentloaded")
        self.mounted(url)

    def begin(self):
        url = self.new()
        self.fill(**OFFER)
        oid = ROUND["order_id"](url)
        initial = book(self.page)
        row = find(initial, oid)
        self.check("原单美元报价和试算预收", row.get("exportQuote"), OFFER)
        self.check("新单还没有回款", "exportReceivable" in row, False)
        self.data["initial"] = initial
        return url, oid

    def unchanged(self, label, before):
        # A byte-for-byte check also catches unrelated rewrites and timestamp changes.
        after = raw(self.page)
        self.check(label, after, before)

    def action(self, name):
        return self.page.locator(f'#eq-receivable [data-ar-action="{name}"]')

    def control(self, name):
        return self.page.locator(f'#eq-receivable [data-ar-field="{name}"]')

    def start(self, expected=None):
        p = self.page
        task = p.locator('[data-eq-task="letter"]')
        if not task.is_visible():
            home = p.locator("#eq-home")
            (home if home.is_visible() else p.locator("#eq-back")).click()
        expect(task).to_contain_text("准备对外回复")
        task.click()
        p.locator("#letter-kind").select_option("receivable")
        p.locator("#eq-next").click()
        expect(p.locator("#eq-receivable")).to_be_visible()
        self.read_start(expected)

    def read_start(self, expected):
        expect(self.control("currency")).to_be_visible()
        if expected:
            expect(self.page.locator("#eq-receivable .ar-snapshot")).to_contain_text(expected["asOf"])
        else:
            expect(self.page.locator("#eq-receivable .ar-snapshot")).to_be_hidden()
        for group in GROUPS:
            for key in group:
                expect(self.control(key)).to_have_value(expected[key] if expected else "")

    def group(self, index, record, *, verify=False):
        for key in GROUPS[index]:
            field = self.control(key)
            expect(field).to_be_visible()
            if not verify and field.input_value() != record[key]:
                if key in {"basis", "currency"}:
                    field.select_option(record[key])
                else:
                    field.fill(record[key])
            expect(field).to_have_value(record[key])

    def enter(self, record, *, verify=False, pause=False):
        for index in range(len(GROUPS)):
            self.group(index, record, verify=verify)
            if pause and index == 2:
                return
            self.action("next").click()
        expect(self.page.locator("[data-ar-summary]")).to_be_visible()

    def summary(self, tag, expected):
        # These independent fixtures are original-currency totals, not the test quote.
        summary = self.page.locator("[data-ar-summary]")
        expect(summary).to_be_visible()
        expect(summary).to_have_attribute("data-state", "late")
        text = summary.inner_text()
        for part in expected:
            self.check(tag + "含" + part, part in text, True)
        self.capture(tag, summary=text)

    def review(self, before):
        expect(self.action("save")).to_be_hidden()
        expect(self.action("review")).to_have_text("已核对变更")
        self.action("review").click()
        expect(self.action("save")).to_be_visible()
        self.unchanged("已核对变更尚未点记在本单", before)

    def save(self, oid, record, before, tag):
        self.unchanged(tag + "点击保存前未写入", before)
        expected = json.loads(before)
        find(expected, oid)["exportReceivable"] = record
        expect(self.action("save")).to_have_text("记在本单")
        self.action("save").click()
        expect(self.page.locator("#eq-ar-status")).to_contain_text("已记在本机这笔订单中")
        expect(self.action("save")).to_be_hidden()
        actual = book(self.page)
        self.check(tag + "整簿只变本单回款", actual, expected)
        self.capture(tag, oid=oid, record=find(actual, oid).get("exportReceivable"))

    def discard(self):
        prompts = []

        def confirm(dialog):
            prompts.append(dialog.message)
            dialog.accept()

        self.page.once("dialog", confirm)
        self.action("exit").click()
        expect(self.page.locator("#eq-receivable")).to_be_hidden()
        self.check("退出前确认放弃本次未保存草稿", len(prompts) == 1 and "尚未保存" in prompts[0], True)


ORIGINAL_RESULT = ("2027-05-10", "EUR 5,400.00", "EUR 6,600.00", "2027-05-04", "逾期 6 天")
NEW_RESULT = ("2027-05-11", "EUR 6,000.00", "2027-05-04", "逾期 7 天")


def backup(pw, folder, data):
    with session(pw, folder, data) as source:
        p = source.page
        url, oid = source.begin()
        before = raw(p)
        source.start()
        source.enter(CONTRACT)
        source.summary("未保存的核对结果", ORIGINAL_RESULT)
        source.unchanged("进入核对和查看结果均不自动保存", before)
        source.discard()
        source.unchanged("退出不改原簿", before)
        p.reload(wait_until="domcontentloaded")
        source.mounted(url)
        source.start()
        source.enter(CONTRACT)
        source.save(oid, CONTRACT, before, "明确保存原单")
        p.goto(BASE + "desk.html?" + urlencode({"order": oid}) + "#orders", wait_until="domcontentloaded")
        expect(p.locator("#orderItems")).to_be_visible()
        original = raw(p)
        path = folder / "desk-backup.json"
        exported = ROUND["desk_export"](p, path)
        payload = json.loads(path.read_text("utf-8-sig"))
        source.check("下载格式", payload["format"], "hainan-trade-workbook")
        source.check("下载的是原编号整单", exported, find(json.loads(original), oid))
        source.check("下载保留回款", exported.get("exportReceivable"), CONTRACT)
        source.check("下载保留原报价", exported.get("exportQuote"), OFFER)
        source.unchanged("下载不改专业台原单", original)
        data["backupSHA256"] = sha256(path.read_bytes()).hexdigest()
        source.capture("专业台下载", oid=oid)

    # Close the original Chrome process first. The fresh process gets exactly
    # the file downloaded above, via the visible desk import button.
    with session(pw, folder, data) as restored:
        p = restored.page
        p.goto(BASE + "desk.html#orders", wait_until="domcontentloaded")
        expect(p.locator("#orderItems")).to_be_visible()
        restored.check("新进程导入前本机簿为空", raw(p), None)
        with p.expect_file_chooser() as chooser:
            p.locator('[data-act="import"]').click()
        chooser.value.set_files(path)
        expect(p.locator("#okImport")).to_have_text("确认导入")
        restored.capture("新进程确认导入")
        p.locator("#okImport").click()
        p.wait_for_url("**#calc")
        expect(p.locator("#draftFormColumn")).to_be_attached()
        current = book(p)
        imported = find(current, oid)
        restored.check("导入未改原编号", current["active"], oid)
        restored.check("导入回款逐项一致", imported.get("exportReceivable"), CONTRACT)
        restored.check("导入保留美元原报价", imported.get("exportQuote"), OFFER)
        restored.check("导入保留同一问卷", imported.get("voyage"), exported.get("voyage"))
        restored.check("未改动下载文件", sha256(path.read_bytes()).hexdigest(), data["backupSHA256"])
        data["restored"] = current
        restored.visit(url)
        p.reload(wait_until="domcontentloaded")
        restored.mounted(url)
        before = raw(p)
        restored.start(CONTRACT)
        restored.enter(CONTRACT, verify=True)
        restored.summary("新进程再次打开核对", ORIGINAL_RESULT)
        expect(restored.action("save")).to_be_hidden()
        restored.unchanged("只读查看不重写回款", before)


def tabs(run):
    url, oid = run.begin()
    p = run.page
    peer = run.sibling()
    peer.visit(url)
    before = raw(p)
    run.start()
    run.enter(CONTRACT)
    run.unchanged("未保存核对表不改订单", before)
    peer.fill(feeA="3750")
    latest = raw(p)
    expected = json.loads(before)
    find(expected, oid)["exportQuote"]["feeA"] = "3750"
    run.check("另一页先只改本单运费", json.loads(latest), expected)
    run.summary("收到运费变化仍保留核对", ORIGINAL_RESULT)
    run.save(oid, CONTRACT, latest, "保留新运费并记在本单")

    # Two visible forms share this order. Never synthesize a storage event.
    peer.start(CONTRACT)
    pending = {**CONTRACT, "asOf": "2027-05-12", "later": "3333"}
    peer.enter(pending, pause=True)
    peer.capture("旧页未提交的手填实收", record=pending)
    first = raw(p)
    run.action("back").click()
    run.group(2, NEWER)
    run.action("next").click()
    run.summary("新页核对结清金额", NEW_RESULT)
    run.review(first)
    run.save(oid, NEWER, first, "新页复核后保存")
    winner = raw(p)
    peer.page.bring_to_front()
    status = peer.page.locator("#eq-ar-status")
    expect(status).to_contain_text("另一页")
    expect(status).to_contain_text("重新读取")
    peer.group(2, pending, verify=True)
    for key in ("save", "review", "next"):
        expect(peer.action(key)).to_be_hidden()
    expect(peer.action("reload")).to_be_visible()
    peer.capture("同号冲突保留手填", message=status.inner_text())
    peer.unchanged("旧页收到冲突不覆盖新记录", winner)
    peer.action("reload").click()
    peer.read_start(NEWER)
    peer.enter(NEWER, verify=True)
    peer.summary("旧页明确重新读取", NEW_RESULT)

    peer.action("back").click()
    earlier = {**NEWER, "asOf": "2027-05-09"}
    peer.group(2, earlier)
    peer.action("next").click()
    peer.review(winner)
    peer.action("save").click()
    expect(status).to_contain_text("不能早于")
    peer.unchanged("拒绝回退核对日并保留新报价", winner)
    peer.capture("早于上次核对日被拒绝", message=status.inner_text())
    peer.action("back").click()
    peer.group(2, earlier, verify=True)
    peer.discard()
    peer.page.reload(wait_until="domcontentloaded")
    peer.mounted(url)
    peer.start(NEWER)
    peer.enter(NEWER, verify=True)
    peer.summary("退回日期失败后刷新", NEW_RESULT)
    peer.unchanged("刷新仍是较新记录", winner)


def other(run):
    _, a = run.begin()
    run.start()
    run.enter(CONTRACT)
    peer = run.sibling()
    b = ROUND["order_id"](peer.new(UI["TRANSIT"]))
    peer.fill(price="85", feeA="2100")
    peer.start()
    peer.enter(SECOND)
    shared = raw(peer.page)
    current = json.loads(shared)
    run.check("两单编号唯一", sorted(o["id"] for o in current["orders"]), sorted([a, b]))
    run.check("全簿活动编号是第二单", current["active"], b)
    run.check("两张草稿均未落盘", any("exportReceivable" in o for o in current["orders"]), False)
    run.save(a, CONTRACT, shared, "活动单为乙时明确保存甲")
    peer.summary("甲单变化未改乙单草稿", ("USD 100.00", "USD 8,800.00", "2027-05-04"))
    peer.save(b, SECOND, raw(peer.page), "独立保存乙单")
    final = raw(run.page)
    for tab, record in ((run, CONTRACT), (peer, SECOND)):
        url = tab.page.url
        tab.page.reload(wait_until="domcontentloaded")
        tab.mounted(url)
        tab.start(record)
        tab.enter(record, verify=True)
        tab.capture("重读" + record["ref"], summary=tab.page.locator("[data-ar-summary]").inner_text())
        tab.unchanged("重读" + record["ref"] + "不串单", final)


@contextmanager
def session(pw, folder, data):
    browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
    data["browsers"].append(browser.version)
    try:
        # The shared fixture blocks all non-static requests, redirects, service
        # workers and WebSockets before navigating any tab. Never log request bodies.
        page = UI["QUOTE"]["isolated_page"](browser, data["width"], BASE, data["errors"])
        ctx = page.context
        ctx.set_default_timeout(12000)
        UI["QA"]["serial_assets"](ctx, data)

        def observe(req):
            path = urlsplit(req.url).path
            if not req.url.startswith(BASE) or path not in UI["QUOTE"]["PUBLIC"] or req.method not in {"GET", "HEAD"}:
                key = req.method + " " + (path if req.url.startswith(BASE) else "off-origin")
                counts = data["blockedAttempts"]
                counts[key] = counts.get(key, 0) + 1

        def console(msg):
            if msg.type == "error":
                path = urlsplit(msg.location.get("url", "")).path
                if not (path.startswith("/api/") and "status of 503" in msg.text):
                    data["errors"].append(f"{path} {msg.text[:400]}")

        ctx.on("request", observe)
        ctx.on("console", console)
        try:
            yield Tab(page, folder, data)
        except Exception:
            for i, tab in enumerate(ctx.pages):
                try:
                    tab.screenshot(path=folder / f"error-{len(data['browsers'])}-{i}.png", animations="disabled")
                except Exception:
                    data["errors"].append(traceback.format_exc())
            raise
        finally:
            ctx.close()
    finally:
        browser.close()


def exercise(pw, folder, width, case):
    folder.mkdir()
    data = dict(case=case, width=width, orders={}, steps=[], checks=[], browsers=[], assets={},
                errors=[], blockedAttempts={})
    try:
        if case == "backup":
            backup(pw, folder, data)
        else:
            with session(pw, folder, data) as run:
                (tabs if case == "tabs" else other)(run)
        for name in ("export-receivable.js", "export-receivable-view.js", "export-receivable-store.js"):
            if "/" + name not in data["assets"]:
                data["errors"].append("未加载 " + name)
    except Exception:
        data["errors"].append(traceback.format_exc())
    failed = [c["label"] for c in data["checks"] if not c["ok"]]
    status = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
    data["status"] = status
    UI["SAVE"](folder / "result.json", data)
    print(width, case, status, failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=status, failed=failed, file=folder.name + "/result.json",
                checks=len(data["checks"]), screenshots=len(data["steps"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=(1440, 390))
    cases = ("backup", "tabs", "other")
    parser.add_argument("--cases", nargs="+", choices=cases, default=cases)
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-ops-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    result = dict(status="RUNNING", base=BASE, runs=[], test=sha256(Path(__file__).read_bytes()).hexdigest())
    with sync_playwright() as pw:
        for width in dict.fromkeys(args.widths):
            for case in dict.fromkeys(args.cases):
                result["runs"].append(exercise(pw, root / f"{width}-{case}", width, case))
                UI["SAVE"](root / "index.json", result)
    ok = all(run["status"] == "PASS" for run in result["runs"])
    result["status"] = "PASS" if ok else "FAIL"
    UI["SAVE"](root / "index.json", result)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
