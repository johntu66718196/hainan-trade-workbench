"""在本机虚构内销单逐项核对主报告当页的年度输入、资金投入、口径与保存边界。"""
import argparse
import json
import re
from functools import partial
from hashlib import sha256
from pathlib import Path

from playwright.sync_api import expect

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field
import intake_browser as intake


POS = r"(?:多赚|多留|少花)\s*"
NEG = r"(?:少赚|少留|多花)\s*"
EVEN = r"持平|相同|差额为?\s*0|合计\s*0\s*元"
PAYBACK = r"第\s*[\d,]+\s*批.{0,6}回本|[\d,]+\s*批.{0,6}(?:收回|回本)"
NO_PAYBACK = r"(?:不能|无法|不会|不足以|不能靠|收不回|没有正差额|没有每批收益|没有可用).{0,24}(?:回本|收回|覆盖|抵)|(?:回本|收回).{0,10}(?:无望|不适用)|收不回"


def open_panel(page, panel):
    locator = page.locator("details[data-routes-" + panel + "]")
    expect(locator).to_be_visible()
    if not locator.evaluate("el=>el.open"):
        locator.locator("summary").click()
    return locator


def make_report(page, data, extra, mode="mainland", regime="paid"):
    q = intake.quote
    q["prepare_order"](page, intake.BASE)
    if regime != "bonded":
        page.locator("#progress button").nth(6).click()
        choice = page.locator(f'[data-condition="regime"][data-answer="{regime}"]')
        if not choice.is_visible():
            reveal_condition(page, "regime")
        choice.click()
        expect(choice).to_have_attribute("aria-pressed", "true")
        q["fee"]["next_step"](page, 7)
    q["fee"]["cost_on_main"](page)
    if mode == "island":
        reveal_quote_field(page, "compareMode").select_option("island")
        reveal_quote_field(page, "paid").fill("36000")
    fee = reveal_quote_field(page, "extra")
    fee.fill(extra)
    fee.press("Tab")
    baseline = reveal_quote_field(page, "baseline")
    baseline.fill("400000")
    baseline.press("Tab")
    q["fee"]["next_step"](page, 8)
    data.update(order=intake.dest["order_id"](page.url), steps=[], extra=extra, mode=mode, regime=regime)
    keys = ["regime", "compareMode", "extra", "baseline"]
    data["savedFacts"] = dict(zip(keys, intake.common["order_values"](page, page.url, keys)))
    assert data["savedFacts"] == dict(zip(keys, [regime, mode, extra, "400000"])), data


def order_hash(page, oid):
    # 只读正在测试的这张虚构工单，检查任何试算输入是否改写订单内容。
    record = page.evaluate("""id=>HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11')
        .book.orders.find(o=>o.id===id)""", oid)
    assert record and record["id"] == oid
    return sha256(json.dumps(record, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def observe(page, data, prefix, label, batches, once):
    panel = open_panel(page, "year")
    b, o = [panel.locator("[data-routes-" + key + "]") for key in ("batches", "once")]
    b.fill(batches)
    o.fill(once)
    assert b.input_value() == batches and o.input_value() == once
    answer = panel.locator("[data-routes-result]")
    answer.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    intake.shot(page, prefix, label)
    text = answer.inner_text()
    data["steps"].append({"label": label, "annual": text, "batches": batches, "once": once,
                          "perBatch": page.locator("[data-routes-answer]").inner_text()})
    return text


def positive(page, data, prefix):
    make_report(page, data, "-1000")
    before = data["orderBefore"] = order_hash(page, data["order"])
    reads = lambda label, b, o: observe(page, data, prefix, label, b, o)
    inside = reads("三批回本", "3", "2000.01")
    assert re.search(POS + r"3,000\s*元", inside) and re.search(r"第\s*3\s*批.{0,8}回本", inside), inside
    panel_words = open_panel(page, "year").inner_text()
    assert re.search(r"(?:未|没|不|尚未).{0,4}(?:扣|计入|含).{0,8}一次性投入|一次性投入.{0,10}(?:另算|单列|未扣|未计入)", panel_words), panel_words
    outside = reads("年内做两批", "2", "2000.01")
    assert re.search(POS + r"2,000\s*元", outside) and re.search(r"第\s*3\s*批.{0,8}回本", outside), outside
    assert re.search("超过一年|超过本年|年内.{0,8}(收不回|无法|不能)|一年内.{0,8}(无法|不能)", outside), outside
    for cost in ("", "0"):
        text = reads("不填投入" if not cost else "明确没有投入", "24", cost)
        assert re.search(POS + r"24,000\s*元", text) and not re.search(PAYBACK, text), text
    for i, bad in enumerate(("", "0", "-1", "1.5", "1e2", "100000")):
        text = reads(f"批数边界{i}", bad, "2000.01")
        assert "批" in text and not re.search(PAYBACK + r"|(?:合计|全年)\s*(多赚|少赚|持平)", text), text
    text = reads("批数上限", "99999", "0")
    assert re.search(POS + r"99,999,000\s*元", text), text
    for i, bad in enumerate(("-0.01", "1.001", "1e3", "1000000000000", "1234567890123.456")):
        text = reads(f"投入边界{i}", "24", bad)
        assert re.search("投入|金额|小数", text) and re.search(POS + r"24,000\s*元", text), text
        assert not re.search(PAYBACK, text), text
    text = reads("投入上限", "1", "999999999999.99")
    assert re.search(r"第\s*1,000,000,000\s*批.{0,8}回本", text), text

    # 已缴税按已填费用差比较；本组另行在报告选用相同所得税率验证税后口径。
    tax = open_panel(page, "tax")
    tax.locator("[data-routes-profit]").fill("50000")
    tax.locator("[data-routes-hainan]").fill("25")
    text = reads("税后全年差额", "24", "2000.01")
    assert "所得税" in text and re.search(POS + r"18,000\s*元", text) and re.search(r"第\s*3\s*批", text), text
    assert re.search(POS + r"750\s*元", data["steps"][-1]["perBatch"]), data["steps"][-1]
    data["orderAfterInputs"] = order_hash(page, data["order"])
    assert before == data["orderAfterInputs"]
    page.reload(wait_until="domcontentloaded")
    assert intake.dest["order_id"](page.url) == data["order"]
    panel = open_panel(page, "year")
    for key in ("batches", "once"):
        expect(panel.locator("[data-routes-" + key + "]")).to_have_value("")
    expect(open_panel(page, "tax").locator("[data-routes-profit]")).to_have_value("")
    text = reads("刷新重填恢复基础口径", "24", "2000.01")
    assert "所得税" not in text and re.search(POS + r"24,000\s*元", text), text


def nonpositive(page, data, prefix, extra, mode):
    make_report(page, data, extra, mode)
    before = order_hash(page, data["order"])
    text = observe(page, data, prefix, "有投入且无正差额", "24", "2000.01")
    assert re.search(NEG + r"24,000\s*元" if extra == "1000" else EVEN, text), text
    assert re.search(NO_PAYBACK, text) and not re.search(PAYBACK, text), text
    assert order_hash(page, data["order"]) == before


def funding_basis(page, data, prefix):
    make_report(page, data, "35000", regime="bonded")
    funding = open_panel(page, "fund")
    for key, value in (("vat", "13"), ("days", "365"), ("rate", "5")):
        funding.locator("[data-routes-" + key + "]").fill(value)
    # 此例按达标口径，关税节省已计在每批 1,000 元内，按既有资金试算仅叠加增值税垫款利息。
    # 336,000 × 13% × 5% × 365 / 365 = 2,184 元，再以相同的 25% 所得税率比较同价利润。
    text = observe(page, data, prefix, "含资金占用", "24", "5000")
    assert "资金占用" in text and re.search(POS + r"76,416\s*元", text), text
    assert re.search(POS + r"3,184\s*元", data["steps"][-1]["perBatch"]), data["steps"][-1]
    tax = open_panel(page, "tax")
    tax.locator("[data-routes-profit]").fill("50000")
    tax.locator("[data-routes-hainan]").fill("25")
    text = observe(page, data, prefix, "资金占用再算所得税", "24", "5000")
    assert "所得税" in text and re.search(POS + r"57,312\s*元", text), text
    assert re.search(POS + r"2,388\s*元", data["steps"][-1]["perBatch"]), data["steps"][-1]


def missing(page, data, prefix):
    make_report(page, data, "")
    for label in ("原单缺费用", "刷新仍缺费用"):
        panel = page.locator("[data-report-routes]")
        expect(panel).to_have_attribute("data-report-routes", "missing")
        expect(panel).to_contain_text("费用")
        expect(panel.locator("[data-routes-year],[data-routes-result],[data-routes-answer]")).to_have_count(0)
        panel.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        intake.shot(page, prefix, label)
        data["steps"].append({"label": label, "message": panel.inner_text()})
        if label == "原单缺费用":
            page.reload(wait_until="domcontentloaded")
            assert intake.dest["order_id"](page.url) == data["order"]


CASES = {"正差投入和输入边界": positive, "缺费用不出数": missing, "资金与所得税口径": funding_basis,
         **{m + s: partial(nonpositive, extra=e, mode=m) for m in ("mainland", "island")
            for s, e in (("少赚不能回本", "1000"), ("持平不能回本", "0"))}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    intake.CASES.update(CASES)
    intake.run_suite(intake.quote["isolated_page"], args.widths, list(CASES), args.proof_dir, intake.BASE)
