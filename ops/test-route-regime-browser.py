"""在隔离 Chrome 中核对已缴税款的订单，以及其他监管状态和独立试算。"""
import argparse
import json
from pathlib import Path
import re
import runpy

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from route_step_ui import reveal_route_field, route_example

quote = runpy.run_path(str(Path(__file__).with_name("test-auto-quote-browser.py")))
common, fee = quote["common"], quote["fee"]
CASE_VALUES = {"imported": "300000", "domestic": "0", "sale": "500000", "tariffRate": "12",
               "extraPerBatch": "1000", "oneOff": "0", "fundRate": "10", "days": "90", "batches": "24"}


def enter_amounts(page):
    for key, value in CASE_VALUES.items():
        reveal_route_field(page, key).fill(value)


def paid_result(page):
    heading = page.locator("#headline").inner_text()
    explanation = page.locator("#follow").inner_text()
    text = heading + " " + explanation
    assert re.search(r"每批[^。]*多花\s*1,000\s*元", text), text
    assert re.search(r"(?:全年|一年|年度)[^。]*多花\s*24,000\s*元", text), text
    assert re.search(r"已.*缴|已完税", text), text
    assert not re.search(r"1,964\.71|964\.71|23,153\.04", text), text
    ledger = page.locator("#ledger")
    assert not re.search(r"进内地时补缴|\+1,077\.04|\+1,964\.71|\+36,077\.04", ledger.inner_text())
    reveal_route_field(page, "checks")
    expect(page.locator("#onList")).to_be_hidden()
    cells = ledger.locator("tr.total td")
    expect(cells.nth(1)).to_have_text(re.compile(r"^\s*[—–-]\s*$"))
    expect(cells.last).to_contain_text(re.compile(r"[-−]1,000"))
    expect(row(page, "进口关税").last).to_contain_text("36,000")
    expect(row(page, "晚缴|少占用|延期|资金").last).to_have_text("0")


def row(page, label):
    return page.locator("#ledger tbody tr").filter(has=page.locator("th", has_text=re.compile(label))).locator("td")


def snapshot(page, proof, width, case):
    if not proof:
        return
    reveal_route_field(page, "checks")
    rendered = {k: page.locator("#" + k).inner_text() for k in ("headline", "follow", "checks", "ledger")}
    (proof / f"{width}-{case}.json").write_text(json.dumps(rendered, ensure_ascii=False, indent=2), encoding="utf-8")
    page.locator("#headline").scroll_into_view_if_needed()
    page.screenshot(path=proof / f"{width}-{case}.png", animations="disabled")


def check_assumption(page):
    text = page.locator("#headline").inner_text() + page.locator("#follow").inner_text()
    assert re.search(r"假设|先按|如果|若|暂按", text), text


def expect_trial(page, entry):
    methods = row(page, "试算的进口方式|进口方式|监管状态")
    for idx in (1, 2):
        expect(methods.nth(idx)).to_contain_text(entry)
    expect(row(page, "资金").last).to_have_text("+1,964.71")
    expect(page.locator("#ledger tr.total td").nth(1)).to_have_text("+36,077.04")
    expect(page.locator("#ledger tr.total td").last).to_have_text("+964.71")


def choose_regime(page, regime):
    if not page.locator('[data-condition-row="regime"]').is_visible():
        reveal_condition(page, "regime")
    page.locator(f'[data-condition="regime"][data-answer="{regime}"]').click()
    common["routes"](page)
    expect(page.locator("#ledger table")).to_be_visible()


def standalone(browser, base, width, proof):
    errors = []
    page = quote["isolated_page"](browser, width, base, errors)
    try:
        page.goto(base.rstrip("/") + "/routes.html", wait_until="domcontentloaded")
        expect(page.locator("#imported")).to_have_value("")
        enter_amounts(page)
        for selected, label in ((False, "零关税进口"), (True, "保税进口")):
            reveal_route_field(page, "onList")
            page.locator("#onList").set_checked(selected)
            expect_trial(page, label)
            check_assumption(page)
        page.reload(wait_until="domcontentloaded")
        reveal_route_field(page, "onList")
        expect(page.locator("#onList")).to_be_checked()
        expect_trial(page, "保税进口")
        snapshot(page, proof, width, "独立试算")
        assert not errors, errors
    finally:
        page.context.close()


def run(browser, base, width, proof):
    errors = []
    page = quote["isolated_page"](browser, width, base, errors)
    try:
        route_url = common["new_order"](page, base, common["STORY"])
        enter_amounts(page)
        common["submit"](page)
        for key, value in (("legal", "yes"), ("industry", "yes"), ("filing", "yes"),
                           ("process", "make"), ("exceptions", "clear"), ("regime", "paid")):
            if not page.locator(f'[data-condition-row="{key}"]').is_visible():
                reveal_condition(page, key)
            page.locator(f'[data-condition="{key}"][data-answer="{value}"]').click()
        fee["next_step"](page, 7)
        fee["cost_on_main"](page)
        page.locator('[data-value="baseline"]').fill("400000")
        fee["next_step"](page, 8)
        verdict = page.locator("#quickConclDoc .concl-verdict")
        expect(verdict).to_contain_text("整批少赚 1,000 元")
        expect(page.locator("[data-routes-days]")).to_have_count(0)
        common["routes"](page)
        expect(page).to_have_url(route_url)
        for refresh in (False, True):
            if refresh:
                page.reload(wait_until="domcontentloaded")
            expect(page.locator("#ledger table")).to_be_visible()
            snapshot(page, proof, width, f"已完税-刷新{int(refresh)}")
            paid_result(page)
        reveal_route_field(page, "fundRate").fill("0")
        paid_result(page)
        reveal_route_field(page, "fundRate").fill("10")
        for amount, total in (("-1000", "+1,000"), ("0", "0")):
            reveal_route_field(page, "extraPerBatch").fill(amount)
            expect(page.locator("#ledger tr.total td").last).to_have_text(total)
            expect(row(page, "晚缴|少占用|延期|资金").last).to_have_text("0")
            if amount == "-1000":
                expect(page.locator(".verdict")).to_contain_text(re.compile(r"少花\s*24,000\s*元"))
        reveal_route_field(page, "extraPerBatch").fill("1000")
        paid_result(page)
        # 试算示例有独立的进货方式，已完税条件不会污染它，切回时仍核对原单。
        route_example(page, "clove")
        reveal_route_field(page, "onList")
        expect(page.locator("#onList")).to_be_visible()
        expect(page.locator("[data-route-check]")).to_be_hidden()
        expect(page.locator("#ledger")).not_to_contain_text("已全部缴清")
        route_example(page, "own")
        paid_result(page)
        page.locator("#resume-journey").click()
        expect(verdict).to_contain_text("整批少赚 1,000 元")
        expect(page.locator("[data-routes-days]")).to_have_count(0)
        common["routes"](page)
        common["submit"](page)
        expect(page.locator('[data-condition="regime"][data-answer="paid"]')).to_have_attribute("aria-pressed", "true")
        for case, label in (("bonded", "保税进口"), ("zero", "零关税进口"), ("unknown", "零关税进口")):
            choose_regime(page, case)
            reveal_route_field(page, "checks")
            expect_trial(page, label)
            if case == "unknown":
                check_assumption(page)
                expect(page.locator("#onList")).to_be_visible()
                expect(page.locator("#checks")).to_contain_text("待核")
                page.locator("#onList").check()
                expect_trial(page, "保税进口")
                check_assumption(page)
            else:
                expect(page.locator("#onList")).to_be_hidden()
                expect(page.locator("#headline")).to_contain_text("36,077.04")
                expect(page.locator("#follow")).to_contain_text("865,848.96")
            snapshot(page, proof, width, case)
            page.locator("#resume-journey").click()
            expect(page.locator("body")).to_have_attribute("data-page", "6")
            expect(page.locator(f'[data-condition="regime"][data-answer="{case}"]')).to_have_attribute("aria-pressed", "true")
        # 同一标签先试过“清单上”，明确选回完税后，不得再沿用这个草稿假设。
        choose_regime(page, "paid")
        paid_result(page)
        assert not errors, errors
    finally:
        page.context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            run(browser, args.url, width, args.proof_dir)
            standalone(browser, args.url, width, args.proof_dir)
            print(f"PASS {width}px 已完税（正、零利率）、刷新与返回、教学切换、保税、零关税、部分已缴或未知、独立试算", flush=True)
        browser.close()
