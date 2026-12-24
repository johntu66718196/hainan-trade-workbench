"""只用虚构订单，在隔离的本机 Chrome 验证单税率往返与边界。"""
import argparse
import re
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field
from route_step_ui import reveal_route_field

fee = runpy.run_path(str(Path(__file__).with_name("test-route-fee-browser.py")))
common = fee["common"]


def run(browser, base, width, proof):
    errors = []
    page = fee["target"]["isolated_page"](browser, width, base, errors)
    rate = page.locator("#tariffRate")
    ledger = page.locator("#ledger tbody tr").filter(has_text="进口关税").locator("td").first
    verdict = page.locator("#quickConclDoc .concl-verdict")

    def shot(name, subject):
        if proof:
            subject.scroll_into_view_if_needed()
            page.screenshot(path=proof / f"{width}-{name}.png", animations="disabled")

    def report(duty):
        expect(page.locator("body")).to_have_attribute("data-page", "8")
        expect(verdict).to_contain_text(re.compile(r"整批多赚\s*" + re.escape(duty) + r"\s*元"))

    def submit_report():
        page.locator("[data-route-check]").click()
        expect(page.locator("body")).to_have_attribute("data-page", "8")

    def route_result(value, duty):
        expect(rate).to_have_value(value)
        expect(rate).to_have_attribute("aria-invalid", "false")
        expect(ledger).to_have_text(duty)

    try:
        # 通过现有表单造单。先用 500% 确认基线，再在主单填写虚构的 600%。
        url = common["new_order"](page, base, common["STORY"])
        for key, value in (("imported", "300000"), ("domestic", "0"), ("sale", "500000"), ("tariffRate", "500")):
            reveal_route_field(page, key).fill(value)
        route_result("500", "1,500,000")
        common["submit"](page)
        for key, value in (("legal", "yes"), ("industry", "yes"), ("filing", "yes"),
                           ("process", "make"), ("exceptions", "clear"), ("regime", "bonded")):
            if not page.locator(f'[data-condition-row="{key}"]').is_visible():
                reveal_condition(page, key)
            page.locator(f'[data-condition="{key}"][data-answer="{value}"]').click()
        fee["next_step"](page, 7)
        fee["cost_on_main"](page).fill("0")
        page.locator('[data-value="baseline"]').fill("3000000")
        main_rate = page.locator('[data-value="rate"]')
        main_rate.fill("600")
        assert main_rate.evaluate("el => el.validity.valid")
        fee["next_step"](page, 8)
        report("1,800,000")
        common["routes"](page)
        reveal_route_field(page, "tariffRate")
        observed = rate.input_value()
        if observed != "600":
            shot("修前600税率空白", rate)
            raise AssertionError(f"主单税率 600%、报告 1,800,000 元，路线税率却为 {observed!r}")
        route_result("600", "1,800,000")
        reveal_route_field(page, "fundRate").fill("0")
        shot("600税率路线结果", ledger)
        page.reload(wait_until="domcontentloaded")
        route_result("600", "1,800,000")
        page.locator("#resume-journey").click()
        report("1,800,000")
        common["routes"](page)
        submit_report()
        report("1,800,000")
        assert common["order_values"](page, url, ["rate"]) == ["600"]

        # 既覆盖整数上限，也用六位小数取证。零资金成本、零每批差额时，两边的整批差额应等于税款。
        for entered, duty in (("500", "1,500,000"), ("600.123456", "1,800,370.37"),
                              ("1000", "3,000,000"), ("0", "0")):
            common["routes"](page)
            reveal_route_field(page, "tariffRate")
            rate.fill(entered)
            route_result(entered, duty)
            page.reload(wait_until="domcontentloaded")
            route_result(entered, duty)
            if entered == "600.123456":
                expect(page.locator("#headline")).to_contain_text(duty)
                shot("六位小数试算", ledger)
            submit_report()
            assert common["order_values"](page, url, ["rate"]) == [entered]
            if duty != "0":
                report(duty)
            if entered == "600.123456":
                shot("六位小数返回报告", verdict)
            page.reload(wait_until="domcontentloaded")
            common["main_value"](page, 7, "rate")
            fee["cost_on_main"](page)
            expect(main_rate).to_have_value(entered)
            assert main_rate.evaluate("el => el.validity.valid")

        common["routes"](page)
        for invalid in ("1000.000001", "12.1234567", "-1", "1e2"):
            reveal_route_field(page, "tariffRate")
            rate.fill(invalid)
            expect(rate).to_have_attribute("aria-invalid", "true")
            expect(page.locator("#ledger table")).to_have_count(0)
            page.locator("[data-route-check]").click()
            expect(page).to_have_url(url)
            expect(rate).to_be_focused()
            expect(page.locator("#bad-tariffRate")).to_be_visible()
            expect(page.locator("#handoff-status")).to_contain_text("关税税率")
            assert common["order_values"](page, url, ["rate"]) == ["0"]
            if invalid == "1000.000001":
                expect(page.locator("#bad-tariffRate")).to_contain_text(re.compile(r"1,?000"))
                shot("超限禁止试算和返回", rate)
            page.reload(wait_until="domcontentloaded")
            expect(rate).to_have_value(invalid)
            expect(page.locator("#ledger table")).to_have_count(0)
        reveal_route_field(page, "tariffRate")
        rate.fill("")
        expect(page.locator("#ledger table")).to_have_count(0)
        submit_report()
        assert common["order_values"](page, url, ["rate"]) == [""]
        assert not errors, errors
    finally:
        page.context.close()



def main_rate_case(browser, base, width, proof, case):
    errors = []
    page = fee["target"]["isolated_page"](browser, width, base, errors)
    try:
        common["new_order"](page, base, common["STORY"])
        for key, value in (("imported", "25"), ("domestic", "0"), ("sale", "50"), ("tariffRate", "1.14")):
            reveal_route_field(page, key).fill(value)
        reveal_route_field(page, "extraPerBatch").fill("0")
        reveal_route_field(page, "fundRate").fill("0")
        if case == "tiny":
            reveal_route_field(page, "tariffRate").fill("0.000001")
            expect(page.locator("#ledger tbody tr").filter(has_text="进口关税").locator("td").first).to_have_text("0")
            follow = page.locator("#follow")
            expect(follow).to_contain_text(re.compile(r"关税.*到分.*0\s*元"))
            expect(follow).not_to_contain_text(re.compile(r"税率为\s*0(?:%|。)"))
            if proof:
                follow.scroll_into_view_if_needed()
                page.screenshot(path=proof / f"{width}-非零税率关税取到零分.png", animations="disabled")
            reveal_route_field(page, "tariffRate").fill("0")
            expect(follow).to_contain_text(re.compile(r"税率为\s*0"))
            assert not errors, errors
            return
        common["submit"](page)
        fee["next_step"](page, 7)
        fee["cost_on_main"](page)
        main_rate = page.locator('[data-value="rate"]')
        if case == "main-invalid":
            for invalid in ("1e2", "12.1234567", "1000.000001"):
                main_rate.fill(invalid)
                page.locator('#controls [data-action="next"]:visible').first.click()
                expect(page.locator("body")).to_have_attribute("data-page", "7")
                expect(main_rate).to_have_value(invalid)
                assert not main_rate.evaluate("el => el.validity.valid")
            if proof:
                main_rate.scroll_into_view_if_needed()
                page.screenshot(path=proof / f"{width}-主单拒绝非法税率.png", animations="disabled")
            main_rate.fill("1.14")
            fee["next_step"](page, 8)
        else:
            duty = page.locator('[data-value="quoteOrdinaryDuty"]')
            expect(main_rate).to_have_value("1.14")
            expect(duty).to_have_value("0.29")
            if proof:
                reveal_quote_field(page, "quoteOrdinaryDuty")
                duty.scroll_into_view_if_needed()
                page.screenshot(path=proof / f"{width}-主单自动带出二角九分.png", animations="disabled")
            fee["next_step"](page, 8)
            expect(page.locator("#quickConclDoc tr").filter(has_text="整批完税价格 × 填报税率")).to_contain_text("0.29 元")
            common["routes"](page)
            expect(page.locator("#ledger tbody tr").filter(has_text="进口关税").locator("td").first).to_have_text("0.29")
        assert not errors, errors
    finally:
        page.context.close()

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    parser.add_argument("--case", choices=["all", "roundtrip", "main-invalid", "penny", "tiny"], default="all")
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in args.widths:
            if args.case in ("all", "roundtrip"):
                run(browser, args.url, width, args.proof_dir)
            for case in ("main-invalid", "penny", "tiny"):
                if args.case in ("all", case):
                    main_rate_case(browser, args.url, width, args.proof_dir, case)
            print(f"PASS {width}px", flush=True)
        browser.close()
