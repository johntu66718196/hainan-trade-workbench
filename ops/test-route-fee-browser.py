"""在本机临时 Chrome 用同一笔虚构订单核对有符号的每批费用。"""
import argparse
import re
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field
from route_step_ui import reveal_route_field

common = runpy.run_path(str(Path(__file__).with_name("test-route-handoff-browser.py")))
target = runpy.run_path(str(Path(__file__).with_name("test-route-target-browser.py")))


def cost_on_main(page):
    field = common["main_value"](page, 7, "extra")
    reveal_quote_field(page, "compareMode").select_option("mainland")
    reveal_quote_field(page, "extra")
    return field


def next_step(page, step):
    page.locator('#controls [data-action="next"]:visible').first.click()
    expect(page.locator("body")).to_have_attribute("data-page", str(step))


def run(browser, base, size, proof):
    errors = []
    page = target["isolated_page"](browser, size, base, errors)
    route_fee = lambda: reveal_route_field(page, "extraPerBatch")

    def shot(name):
        if proof:
            page.screenshot(path=proof / f"{size}-{name}.png", animations="disabled")

    try:
        url = common["new_order"](page, base, common["STORY"])
        for key, value in (("imported", "300000"), ("domestic", "0"), ("sale", "350000"), ("tariffRate", "12")):
            reveal_route_field(page, key).fill(value)
        common["submit"](page)
        next_step(page, 7)
        cost_on_main(page).fill("-2000")
        common["routes"](page)

        # 未触碰任何路线输入框时，点核对也可能改写已确认的主单。
        shown = route_fee().input_value()
        if shown != "-2000":
            shot("修前费用被替换")
        common["submit"](page)
        returned = common["order_values"](page, url, ["extra"])[0]
        assert (shown, returned) == ("-2000", "-2000"), (
            f"主线写入 -2000 元，路线显示 {shown} 元，未修改点核对后原单为 {returned} 元"
        )

        common["routes"](page)
        page.reload(wait_until="domcontentloaded")
        expect(route_fee()).to_have_value("-2000")
        page.locator("#resume-journey").click()
        expect(page.locator("body")).to_have_attribute("data-page", "6")
        assert common["order_values"](page, url, ["extra"]) == ["-2000"]
        common["routes"](page)
        route_fee()
        reveal_route_field(page, "fundRate").fill("0")
        totals = page.locator("#ledger tr.total td")
        expect(totals.nth(1)).to_have_text("+38,000")
        expect(totals.nth(2)).to_have_text("+2,000")
        expect(page.locator("#headline")).to_contain_text(re.compile(r"少花\s*2,000"))
        expect(page.locator("#follow")).to_contain_text(re.compile(r"费用少花\s*2,000\s*元"))
        fee_row = page.locator("#ledger tbody tr").filter(has_text="运输、仓储")
        expect(fee_row.locator("td").nth(2)).to_have_text("+2,000")
        expect(page.locator("#follow")).not_to_contain_text("晚缴税节省资金成本")
        shot("未达标仍少花两千元")
        common["submit"](page)
        next_step(page, 7)
        next_step(page, 8)
        verdict = page.locator("#quickConclDoc .concl-verdict")
        expect(verdict).to_contain_text(re.compile(r"整批多赚\s*2,000"))
        page.reload(wait_until="domcontentloaded")
        expect(verdict).to_contain_text(re.compile(r"整批多赚\s*2,000"))
        shot("未达标报告多赚两千元")

        # 选用实际成交价达到门槛，主线和路线对照税额 36,000 再加费用节省 2,000。
        sale = common["main_value"](page, 4, "sale")
        page.locator("[data-sale-basis]").select_option("agreed")
        sale.fill("500000")
        common["routes"](page)
        expect(page.locator("#headline")).to_contain_text(re.compile(r"少花\s*38,000"))
        common["submit"](page)
        for key, value in (("legal", "yes"), ("industry", "yes"), ("filing", "yes"),
                           ("process", "make"), ("exceptions", "clear"), ("regime", "bonded")):
            if not page.locator(f'[data-condition-row="{key}"]').is_visible():
                reveal_condition(page, key)
            page.locator(f'[data-condition="{key}"][data-answer="{value}"]').click()
        next_step(page, 7)
        next_step(page, 8)
        expect(verdict).to_contain_text(re.compile(r"整批多赚\s*38,000"))
        shot("达标报告多赚三万八千元")

        # 合法编辑进草稿，刷新后保留，核对把新数带回；0 元和未填写分别处理。
        for entered, stored, total in (("-0.31 万元", "-3100", "+39,100"),
                                       ("500", "500", "+35,500"), ("0", "0", "+36,000"), ("", "", None)):
            common["routes"](page)
            route_fee().fill(entered)
            page.reload(wait_until="domcontentloaded")
            expect(route_fee()).to_have_value(stored)
            if total is None:
                expect(page.locator("#ledger table")).to_have_count(0)
            else:
                expect(totals.nth(1)).to_have_text(total)
            page.locator("[data-route-check]").click()
            expect(page.locator("body")).to_have_attribute("data-page", "8")
            assert common["order_values"](page, url, ["extra"]) == [stored]
            page.reload(wait_until="domcontentloaded")
            expect(cost_on_main(page)).to_have_value(stored)
        assert not errors, errors
    finally:
        page.context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440, 390):
            run(browser, args.url, width, args.proof_dir)
            print(f"PASS {width}px")
        browser.close()
