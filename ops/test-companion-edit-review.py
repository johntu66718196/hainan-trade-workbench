"""同单修改、取消和失效。仅临时 Chrome，自仓库白名单读静态文件，所有接口离线。"""
import argparse
from datetime import datetime
import json
import mimetypes
from pathlib import Path
import runpy
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from isolated_browser_cleanup import close_isolated_context

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
qa = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
common = qa["COMMON"]
keys = ["imported", "domestic", "sale", "quoteModes", "lineDrafts", "saleBasis", "process", "processDetail"]
confirm = '[data-order-edit="confirm"]'
cancel = '[data-order-edit="cancel"]'


def local(route):
    req = route.request
    url = urlsplit(req.url)
    if not req.url.startswith(qa["BASE"]):
        return route.abort("blockedbyclient")
    if req.method not in {"GET", "HEAD"} or url.path not in qa["QUOTE"]["PUBLIC"]:
        return route.fulfill(status=503, json={"error":"离线验收"})
    name = url.path[1:] or "index.html"
    asset = ROOT / name
    if not asset.is_file():
        return route.fulfill(status=404, body="")
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return route.fulfill(status=200, body=asset.read_bytes(), content_type=mime)


def exercise(run):
    p = run.page
    run.start()
    url = p.url
    def read():
        return common["order_values"](p, url, keys)

    def send(text, review=True):
        before = read()
        panel = p.locator("#companion-panel")
        if not panel.is_visible():
            p.locator("[data-companion-toggle]").click()
        turns = panel.locator(".companion-turn")
        count = turns.count()
        p.locator("#companion-question").fill(text)
        p.locator("[data-companion-send]").click()
        expect(turns).to_have_count(count+1)
        answer = turns.last.locator(".companion-answer")
        expect(answer).not_to_have_text("")
        if review:
            expect(p.locator(confirm), answer.inner_text()).to_be_visible()
            expect(p.locator(cancel)).to_be_visible()
        else:
            expect(p.locator(confirm)).to_have_count(0)
        assert before == read(), text
        return answer

    edit = "请把本票境内料件从十万元改为九万元。"
    start = read()
    send("把进口料件改为 300000 元，境内料件改为 140000 元，内销价改为 800000 元")
    p.locator(cancel).click()
    assert read() == start
    process = "请把本票工序改为仅简单处理。"
    send(process)
    p.locator(cancel).click()
    assert read() == start
    send(process)
    p.locator(confirm).click()
    assert read()[6] == "pack"
    send("不要把工序改成另有生产加工。", False)
    send("如果把工序改为另有生产加工呢？", False)
    answer = send("我更正一下，这票实际另有加工，请把工序改为另有生产加工。")
    run.capture("核对加工工序")
    p.locator(confirm).click()
    expect(answer).to_contain_text("本票工序已改为")
    assert read()[6] == "make"
    start = read()
    answer = send(edit)
    run.capture("待确认")
    p.locator(cancel).click()
    expect(answer).to_contain_text("已取消")
    assert read() == start
    send(edit)
    run.close_chat()
    assert read() == start
    expect(p.locator(confirm)).to_have_count(0)
    answer = send(edit)
    p.locator(confirm).click()
    expect(answer).to_contain_text("已更新")
    expect(p.locator(confirm)).to_have_count(0)
    assert read()[:3] == ["400000", "90000", "700000"]
    run.capture("明确同意")
    send(edit, False)
    send("如果把内销成交价改为 120000 元，有什么影响？", False)
    run.close_chat()
    common["main_value"](p,2,"imported")
    send("进口料件35万元，能免关税吗？", False)
    send("请把进口料件改为 -380000 元", False)
    send("请把进口料件改为人民币 360,000 元")
    p.locator(confirm).click()
    assert read()[0] == "360000"
    run.close_chat()
    common["main_value"](p,3,"domestic")
    vat = "把境内采购料件改为11.3万元，含税13%，运保费已含。"
    answer = send(vat)
    p.locator(cancel).click()
    assert read()[1] == "90000"
    answer = send(vat)
    p.locator(confirm).click()
    expect(answer).to_contain_text("已按境内采购单据")
    assert read()[1] == "100000.00"
    assert json.loads(read()[3])["domestic"] == "lines"
    run.capture("含税单据经确认")
    send("把境内采购料件改为9万元，不含增值税。",False)
    before = read()
    send("如果把运费改为 500 元，会怎样？",False)
    send("把运费改为 500 元")
    p.locator(cancel).click()
    assert before == read()
    answer = send("把运费改为 500 元")
    p.locator(confirm).click()
    expect(answer).to_contain_text("运费改为")
    assert json.loads(read()[4])["domestic"][0]["freightAmount"] == "500"
    run.capture("运费确认")
    run.close_chat()
    common["main_value"](p,4,"sale")
    change = "把内销成交价改为 750000"
    send(change)
    p.locator('[data-step="5"]').click()
    expect(p.locator(confirm)).to_have_count(0)
    assert read()[2] == "700000"
    run.close_chat()
    common["main_value"](p,4,"sale")
    send(change)
    p.reload(wait_until="domcontentloaded")
    expect(p.locator(confirm)).to_have_count(0)
    assert read()[2] == "700000"
    answer = send(change)
    other = p.context.new_page()
    other.goto(url,wait_until="domcontentloaded")
    sale = common["main_value"](other,4,"sale")
    sale.fill("760000")
    sale.press("Tab")
    assert read()[2] == "760000"
    p.bring_to_front()
    p.locator(confirm).click()
    expect(answer).to_contain_text("变化")
    assert read()[2] == "760000"
    run.capture("另一页已改成交价")
    send(change, False)
    p.reload(wait_until="domcontentloaded")
    common["main_value"](p,4,"sale")
    send(change)
    p.goto(qa["BASE"]+"?journey=new", wait_until="domcontentloaded")
    expect(p.locator(confirm)).to_have_count(0)
    assert read()[2] == "760000"
    run.capture("新单未继承确认")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--proof-dir", type=Path, required=True)
    parser.add_argument("--widths", type=int, nargs="+", default=[1440,390])
    args = parser.parse_args()
    dest = args.proof_dir / datetime.now().strftime("run-%Y%m%d-%H%M%S%f")
    dest.mkdir(parents=True)
    print(dest, flush=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome", args=["--disable-background-networking","--disable-sync"])
        try:
            for width in args.widths:
                folder=dest/str(width)
                folder.mkdir()
                data=dict(width=width,steps=[],checks=[],orders=[],errors=[],passed=False)
                page=qa["QUOTE"]["isolated_page"](browser,width,qa["BASE"],data["errors"])
                page.context.route("**/*",local)
                page.set_default_timeout(6500)
                try:
                    exercise(qa["Run"](page, folder, data))
                    assert all(check["ok"] for check in data["checks"])
                    data["passed"]=True
                except Exception:
                    page.screenshot(path=folder/"failure.png")
                    raise
                finally:
                    close_isolated_context(page.context,data["errors"])
                    data["passed"]=data["passed"] and not data["errors"]
                    (folder/"checks.json").write_text(json.dumps(data,ensure_ascii=False,indent=2),"utf-8")
                assert data["passed"],data["errors"]
                print(width, "passed",flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
