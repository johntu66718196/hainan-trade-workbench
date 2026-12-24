"""同一笔已完税内销单，核对主报告和路线页按实际批数显示的年度费用差额。"""
import argparse
from functools import partial
from pathlib import Path
import re

from playwright.sync_api import expect

from condition_step_ui import reveal_condition
from route_step_ui import reveal_route_field
import intake_browser as intake


CASES = {"每批多花一千": 1000, "每批费用相同": 0, "每批少花一千": -1000}
KEYS = ["regime", "extra", "baseline", "rate", "imported", "domestic", "sale", "flow", "filingStatus"]


def annual_report(page, prefix, label):
    panel = page.locator("details[data-routes-year]")
    expect(panel).to_be_visible()
    if not panel.evaluate("el => el.open"):
        panel.locator("summary").click()
    batches = panel.locator("[data-routes-batches]")
    batches.fill("24")
    expect(batches).to_have_value("24")
    expect(panel.locator("[data-routes-once]")).to_have_value("")
    output = panel.locator("[data-routes-result]")
    # 手机底部的助手也会占用屏幕，年度结论留在视口中间便于复核。
    output.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")
    intake.shot(page, prefix, label)
    return {"url": page.url, "annualSection": panel.locator("summary").inner_text(),
            "instructions": panel.locator(".concl-small").inner_text(),
            "perBatch": page.locator("[data-routes-answer]").inner_text(),
            "annual": output.inner_text(), "batches": batches.input_value(),
            "verdict": page.locator("#quickConclDoc .concl-verdict").inner_text()}


def route(page, prefix, label):
    headline = page.locator("#headline")
    expect(headline).to_be_visible()
    headline.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")
    intake.shot(page, prefix, label)
    return {"url": page.url, "headline": headline.inner_text(), "follow": page.locator("#follow").inner_text(),
            "ledger": page.locator("#ledger").inner_text(), "batches": page.locator("#batches").input_value()}


def compare(page, data, prefix, extra):
    q, common, dest = intake.quote, intake.common, intake.dest
    q["prepare_order"](page, intake.BASE)
    page.locator("#progress button").nth(6).click()
    paid = page.locator('[data-condition="regime"][data-answer="paid"]')
    if not paid.is_visible():
        reveal_condition(page, "regime")
    paid.click()
    expect(paid).to_have_attribute("aria-pressed", "true")
    q["fee"]["next_step"](page, 7)
    fee = q["fee"]["cost_on_main"](page)
    fee.fill(str(extra))
    fee.press("Tab")
    q["field"](page, "baseline").fill("400000")
    q["field"](page, "baseline").press("Tab")
    q["fee"]["next_step"](page, 8)
    url, oid = page.url, dest["order_id"](page.url)
    data.update(order=oid, declaredExtra=extra, expectedSignedYear=-24 * extra)
    keys = common["order_values"](page, url, KEYS)
    data["saved"] = dict(zip(KEYS, keys))
    assert keys == ["paid", str(extra), "400000", "12", "300000", "0", "500000", "mainland", "yes"], keys
    data["report"] = annual_report(page, prefix, "原单年度试算")
    page.reload(wait_until="domcontentloaded")
    # 这组报告输入明示只在页面试算，刷新和返回后重新填同样的批数。
    data["refreshed"] = annual_report(page, prefix, "刷新再填24批")
    assert dest["order_id"](page.url) == oid
    common["routes"](page)
    assert dest["order_id"](page.url) == oid
    expect(common["cost_field"](page)).to_have_value(str(extra))
    for key, value in (("fundRate", "0"), ("batches", "24"), ("oneOff", "0")):
        reveal_route_field(page, key).fill(value)
    data["route"] = route(page, prefix, "同单路线每批与全年")
    page.reload(wait_until="domcontentloaded")
    data["routeRefreshed"] = route(page, prefix, "刷新路线")
    page.locator("#resume-journey").click()
    assert dest["order_id"](page.url) == oid
    data["returned"] = annual_report(page, prefix, "返回主报告再填24批")
    assert common["order_values"](page, url, KEYS) == keys
    per_batch = {1000: r"少赚\s*1,000\s*元", 0: r"一样|持平|相同", -1000: r"多赚\s*1,000\s*元"}[extra]
    route_year = {1000: r"多花\s*24,000\s*元", 0: r"成本相同|持平|差额为?\s*0",
                  -1000: r"少花\s*24,000\s*元"}[extra]
    report_year = {1000: r"(?:少赚|多花|少留)\s*24,000\s*元", 0: r"持平|成本相同|差额为?\s*0|合计\s*0\s*元",
                   -1000: r"(?:多赚|少花|多留)\s*24,000\s*元"}[extra]
    for key in ("route", "routeRefreshed"):
        r = data[key]
        assert r["batches"] == "24" and re.search(r"一年\s*24\s*批", r["follow"]) and re.search(route_year, r["follow"]), r
    for key in ("report", "refreshed", "returned"):
        r = data[key]
        assert r["batches"] == "24" and re.search(per_batch, r["perBatch"]), r
    for key in ("report", "refreshed", "returned"):
        assert re.search(report_year, data[key]["annual"]), (
            f"报告填写24批后显示“{data[key]['annual']}”，同号路线显示“{data['route']['follow']}”")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    for case, extra in CASES.items():
        intake.CASES[case] = partial(compare, extra=extra)
    intake.run_suite(intake.quote["isolated_page"], args.widths, list(CASES), args.proof_dir, intake.BASE)
