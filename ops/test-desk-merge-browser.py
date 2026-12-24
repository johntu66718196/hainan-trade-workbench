"""TASK-027. Real desk UI and synthetic orders on the isolated 8875 preview only."""
import argparse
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
UI = runpy.run_path(str(OPS / "test-export-decision-browser.py"))
BASE = "http://127.0.0.1:8875/"
CASES = ("control", "separate", "conflict", "other")
LOCAL, REMOTE, RECOVER = "虚构甲修改", "虚构乙页已核对", "虚构甲页复核后"
SPEC = "虚构样件第二次编辑"
QUOTE = {"price": "120", "feeA": "3000"}

# Only the receiving desk holds notifications. All writes, including the first
# order, come from visible application controls. Re-dispatch changes isTrusted,
# so the decisive storage read is taken BEFORE release of the original objects.
TIMING = r"""(() => {
  const queue = [];
  let held = false, latest;
  const native = [];
  window.addEventListener('storage', event => {
    if (event.key !== 'hainan_trade_desk_v16' || !event.isTrusted) return;
    latest = event.newValue;
    native.push({held, path:new URL(event.url).pathname});
    if (held) {
      event.stopImmediatePropagation();
      queue.push(event);
    }
  }, true);
  window.__deskTiming = {
    hold() { held = true; },
    caughtUp() { return latest !== undefined && latest === localStorage.getItem('hainan_trade_desk_v16'); },
    pending() { return queue.length; },
    observations() { return native; },
    release() {
      held = false;
      const batch = queue.splice(0);
      for (const event of batch) window.dispatchEvent(event);
      return batch.length;
    }
  };
})();"""


def workbook(page):
    return page.evaluate("JSON.parse(localStorage.getItem('hainan_trade_desk_v16'))")


def order(book, oid):
    [row] = [row for row in book["orders"] if row["id"] == oid]
    return row


def form(page):
    company = page.locator('#draftFormColumn [data-bind="company"]')
    expect(company).to_be_attached()
    if not company.is_visible():
        page.get_by_role("button", name="查看左侧表单").click()
    expect(company).to_be_visible()
    return company


def open_desk(run, oid, receive=False):
    page = run.page.context.new_page()
    page.on("pageerror", lambda error: run.data["errors"].append(str(error)))
    if receive:
        page.add_init_script(script=TIMING)
    desk = UI["ExportRun"](page, run.folder, run.data)
    page.goto(BASE + "desk.html?" + urlencode({"order": oid}) + "#calc", wait_until="domcontentloaded")
    form(page)
    return desk


def compare(run, label, latest, oid, *, refreshed=False, **changes):
    """Compare the whole book including sequence, active order and unrelated rows."""
    actual = workbook(run.page)
    expected = deepcopy(latest)
    target = order(expected, oid)
    identifiers = [o["id"] for o in actual["orders"]]
    run.check(label + "编号和顺序", identifiers, [o["id"] for o in expected["orders"]])
    if changes and identifiers.count(oid) == 1:
        stamp = order(actual, oid)["updated"]
        run.check(label + "更新时间合法", bool(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", stamp)), True)
        target.update(changes, updated=stamp)
        # guide-ui.js records the focused field. Reopening re-seeds the guide
        # from this synthetic order's specification and original question.
        target["guide"]["focus"] = "spec" if "spec" in changes else "company"
        target["draftComposer"]["tab"] = "field"
        if refreshed and "spec" in changes:
            target["guide"]["seedText"] = SPEC + "。" + UI["PROCESS"]
    run.check(label + "整簿", actual, expected)
    return actual


def backup_conflict(desk, oid, base, latest):
    page = desk.page
    warning = page.locator("#deskSaveWarning")
    expect(warning).to_be_visible()
    expect(warning.locator("strong")).to_have_text("这页的修改尚未保存")
    expect(form(page)).to_have_value(LOCAL)
    button = warning.locator("#backupPending")
    expect(button).to_be_visible()
    button.scroll_into_view_if_needed()
    desk.capture("通知恢复后仍保留手工输入", warning=warning.inner_text(), company=form(page).input_value())
    raw = "localStorage.getItem('hainan_trade_desk_v16')"
    before = page.evaluate(raw)
    desk.check("备份前保留对页原簿", json.loads(before), latest)
    with page.expect_download() as event:
        button.click()
    path = desk.folder / "pending.json"
    event.value.save_as(path)
    payload = json.loads(path.read_text("utf-8-sig"))
    desk.data["backup"] = dict(file=path.name, sha256=sha256(path.read_bytes()).hexdigest())
    desk.check("备份格式", payload["format"], "hainan-trade-workbook")
    saved = payload["order"]
    desk.check("备份编号", saved["id"], oid)
    desk.check("备份保留本页手工输入", saved["company"], LOCAL)
    expected = deepcopy(order(base, oid))
    expected.update(company=LOCAL, updated=saved["updated"])
    desk.check("导出本页完整订单", saved, expected)
    desk.check("导出不改变订单簿原文", page.evaluate(raw), before)
    expect(form(page)).to_have_value(LOCAL)
    expect(warning).to_be_visible()


def exercise(run, case):
    source = run.page
    url = run.new()
    oid = UI["DEST"]["order_id"](url)
    desk = open_desk(run, oid, receive=True)
    tab = desk.page
    data = run.data
    # The real focusin handler also saves. Do this before starting the race,
    # so that the first stale write is the actual edit, not a change of tab.
    form(tab).click()
    base = data["base"] = workbook(tab)
    run.check("真实页面仅建一单", [o["id"] for o in base["orders"]], [oid])
    run.check("专业台已定位企业名", order(base, oid)["guide"].get("focus"), "company")
    expect(form(tab)).to_have_value("")
    if case != "control":
        tab.evaluate("__deskTiming.hold()")
    if case == "conflict":
        other = open_desk(run, oid)
        form(other.page).fill(REMOTE)
        expect(form(other.page)).to_have_value(REMOTE)
        other.capture("另一页先改同一企业名称")
    else:
        source.bring_to_front()
        if case == "other":
            url = run.new(UI["TRANSIT"])
        run.fill(**QUOTE)
        run.capture("另一页先填报价")
    tab.bring_to_front()
    tab.wait_for_function("__deskTiming.caughtUp()")
    latest = data["latest"] = workbook(tab)
    run.check("两页读取同一本最新簿", workbook(source), latest)
    run.check("订单集合", sorted(o["id"] for o in latest["orders"]), sorted(data["orders"]))
    if case == "conflict":
        run.check("对页企业名已保存", order(latest, oid)["company"], REMOTE)
    else:
        quoted_id = UI["DEST"]["order_id"](url)
        run.check("报价归属", quoted_id != oid, case == "other")
        run.check("报价已写入", order(latest, quoted_id).get("exportQuote"), QUOTE)

    data["events"] = tab.evaluate("__deskTiming.observations()")
    held = data["held"] = tab.evaluate("__deskTiming.pending()")
    run.check("观察到原生通知", len(data["events"]) > 0, True)
    run.check("仅受控场景暂缓通知", held, 0 if case == "control" else len(data["events"]))
    company = form(tab)
    expect(company).to_have_value("")
    company.scroll_into_view_if_needed()
    desk.capture("专业台保存前")
    run.check("输入前整簿仍是对页写入值", workbook(tab), latest)
    company.fill(LOCAL)
    warnings = tab.locator('#notice:visible, [role="alert"]:visible, dialog[open], #saved-book-warning:visible')
    message = data["message"] = "\n".join(warnings.all_inner_texts())
    if case == "conflict":
        run.check("同栏冲突可见提示", bool(re.search(r"冲突|刷新|核对|另一页|其他页面", message)), True)
    wanted = {} if case == "conflict" else {"company": LOCAL}
    data["beforeRelease"] = compare(desk, "通知恢复前", latest, oid, **wanted)
    desk.capture("专业台保存后", message=message, inputValue=company.input_value())

    released = data["released"] = tab.evaluate("__deskTiming.release()")
    run.check("按原顺序交回所有暂缓事件", released, held)
    compare(desk, "通知恢复后", latest, oid, **wanted)
    if case == "conflict":
        backup_conflict(desk, oid, base, latest)
    else:
        run.check("恢复通知不回退表单", form(tab).input_value(), LOCAL)
        tab.locator('#draftFormColumn [data-bind="spec"]').fill(SPEC)
        wanted["spec"] = SPEC
        compare(desk, "继续修改规格", latest, oid, **wanted)
    tab.reload(wait_until="domcontentloaded")
    field = form(tab)
    run.check("刷新仍在原单", UI["DEST"]["order_id"](tab.url), oid)
    run.check("刷新回读已保存企业名", field.input_value(), REMOTE if case == "conflict" else LOCAL)
    compare(desk, "刷新后", latest, oid, refreshed=True, **wanted)
    if case == "conflict":
        field.fill(RECOVER)
        wanted["company"] = RECOVER
        compare(desk, "刷新核对后重新填写", latest, oid, **wanted)
        tab.reload(wait_until="domcontentloaded")
        run.check("复核后的编辑可再次保存", form(tab).input_value(), RECOVER)
    data["final"] = compare(desk, "最终回读", latest, oid, refreshed=True, **wanted)
    form(tab).scroll_into_view_if_needed()
    desk.capture("刷新复核后")


def run_case(browser, root, width, case):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(case=case, width=width, controlled=case != "control", orders={}, steps=[],
                checks=[], assets={}, errors=[], blockedAttempts={}, console=[])
    # Reuse the existing context-wide, no-redirect STATIC whitelist. It blocks
    # business requests, non-loopback traffic, WebSockets and service workers.
    page = UI["QUOTE"]["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(12000)
    UI["QA"]["serial_assets"](ctx, data)

    def observe(req):
        target = urlsplit(req.url)
        if (not req.url.startswith(BASE) or target.path not in UI["QUOTE"]["PUBLIC"]
                or req.method not in {"GET", "HEAD"}):
            name = req.method + " " + (target.path if req.url.startswith(BASE) else "off-origin")
            counts = data["blockedAttempts"]
            counts[name] = counts.get(name, 0) + 1

    def console(msg):
        if msg.type in {"error", "warning"}:
            path = urlsplit(msg.location.get("url", "")).path
            offline = path.startswith("/api/") and "status of 503" in msg.text
            data["console"].append(dict(level=msg.type, text=msg.text[:400], path=path, offline=offline))
            if msg.type == "error" and not offline:
                data["errors"].append(f"{path} {msg.text[:400]}")

    ctx.on("request", observe)
    ctx.on("console", console)
    run = UI["ExportRun"](page, folder, data)
    try:
        exercise(run, case)
        run.check("实际加载专业台", "/app.js" in data["assets"], True)
    except Exception:
        data["errors"].append(traceback.format_exc())
        for i, tab in enumerate(ctx.pages):
            try:
                tab.screenshot(path=folder / f"error-{i}.png", animations="disabled")
            except Exception:
                data["errors"].append(traceback.format_exc())
    finally:
        ctx.close()
    failed = [c["label"] for c in data["checks"] if not c["ok"]]
    status = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
    data["status"] = status
    UI["SAVE"](folder / "result.json", data)
    print(width, case, status, failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=status, failed=failed, checks=len(data["checks"]),
                file=folder.name + "/result.json", app=data["assets"].get("/app.js"),
                merge=data["assets"].get("/desk-merge.js"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(1440, 390), nargs="+", default=(1440, 390))
    parser.add_argument("--cases", choices=CASES, nargs="+", default=CASES)
    args = parser.parse_args()
    root = OPS.parent / "artifacts" / datetime.now().strftime("task027-ops-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    results = dict(status="RUNNING", runs=[], base=BASE, script=sha256(Path(__file__).read_bytes()).hexdigest())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        results["browser"] = browser.version
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    results["runs"].append(run_case(browser, root, width, case))
                    UI["SAVE"](root / "index.json", results)
        finally:
            browser.close()
    ok = all(r["status"] == "PASS" for r in results["runs"])
    results["status"] = "PASS" if ok else "FAIL"
    UI["SAVE"](root / "index.json", results)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
