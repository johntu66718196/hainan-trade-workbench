"""用同一笔虚构订单验证整批、分项、缺项和返回编辑，仅允许本机静态资源。"""
import argparse
import re
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from quote_step_ui import reveal_duty_field, reveal_quote_field
from route_step_ui import reveal_route_field

exclusion = runpy.run_path(str(Path(__file__).with_name("test-route-exclusion-browser.py")))
dest, quote, common, fee = (exclusion[k] for k in ("dest", "quote", "common", "fee"))
record, save = exclusion["record"], exclusion["save"]
KEYS = ["dutyMode", "dutyRows", "rate", "imported", "domestic", "sale", "extra", "flow", "regime"]


def choose_lines(page):
    fee["cost_on_main"](page)
    reveal_quote_field(page, "dutyMode").select_option("lines")
    for i, (name, amount, rate) in enumerate([("虚构部件甲", "100000", "5"), ("虚构部件乙", "200000", "10")]):
        if i:
            page.locator('[data-action="add-duty"]').click()
        for key, value in (("name", name), ("amount", amount), ("rate", rate)):
            reveal_duty_field(page, i, key).fill(value)
    expect(page.locator("[data-duty-status]")).to_contain_text("25,000")


def read_route(page):
    result = exclusion["read_route"](page)
    result["origin"] = dest["read_visible"](page, "#goods-what")
    # 核对条件后再看税率，避免把收起的整批税率误当成分项隐藏。
    rate_step = page.locator('[data-route-show="rate"]')
    if rate_step.is_visible() and rate_step.is_enabled():
        reveal_route_field(page, "tariffRate")
    result["rateShown"] = (page.locator("#tariffRate").input_value()
                           if page.locator("#tariffRate").is_visible() else None)
    return result


def verify_route(page, mode, proof, name, data, *, assistant=True):
    result = data[name] = read_route(page)
    record(page, proof, name + "-路线", "#headline")
    combined = result["headline"] + " " + result["follow"] + " " + result["ledger"]
    if mode == "single":
        dest["mainland_result"](page)
    elif mode == "restored":
        assert "23,000" in result["headline"] and "552,000" in result["follow"], result
        assert result["rateShown"] == "8", result
        expect(page.locator("#ledger tr.total td").nth(1)).to_have_text("+23,000")
    else:
        assert not re.search(r"35,000|840,000", combined), result
        assert result["rateShown"] in (None, ""), result
        if mode == "lines":
            assert re.search(r"少花\s*24,000", result["headline"]), result
            assert "576,000" in result["follow"] and "25,000" in result["ledger"], result
            expect(page.locator("#ledger tr.total td").nth(1)).to_have_text("+24,000")
        else:
            assert re.search(r"分项|料件", combined), result
            assert re.search(r"待|补|缺|核对|未填", combined), result
            assert not re.search(r"24,000|576,000", combined), result
    if assistant:
        result["assistant"] = exclusion["ask"](page)
        if mode == "lines":
            assert "24,000" in result["assistant"], result["assistant"]
        elif mode in ("single", "restored"):
            assert ("35,000" if mode == "single" else "23,000") in result["assistant"], result["assistant"]
        else:
            assert re.search(r"分项|料件", result["assistant"]), result["assistant"]
        if mode != "single":
            assert not re.search(r"35,000|840,000", result["assistant"]), result["assistant"]


def run(browser, base, width, proof):
    errors = []
    data = {}
    page = quote["fixture"](browser, base, width, errors)
    prefix = str(width) + "-"
    try:
        fee["cost_on_main"](page)
        reveal_quote_field(page, "baseline").fill("400000")
        fee["next_step"](page, 8)
        origin = dest["order_id"](page.url)
        data["order"] = origin
        for mode, label, report in [("single", "整批", "整批多赚 35,000 元"), ("lines", "分项", "整批多赚 24,000 元"),
                                    ("missing", "缺项", "成本差额待算"), ("restored", "恢复整批", "整批多赚 23,000 元")]:
            name = prefix + label
            expect(page.locator("#quickConclDoc")).to_contain_text(report)
            data[name + "-报告"] = record(page, proof, name + "-报告", "#quickConclDoc")
            common["routes"](page)
            assert dest["order_id"](page.url) == origin
            if label == "整批":
                dest["fill_trial"](page)
            saved = common["order_values"](page, page.url, KEYS)
            verify_route(page, mode, proof, name, data)
            if mode == "lines":
                dest["teaching"](page)
                verify_route(page, mode, proof, name + "-教学返回", data, assistant=False)
            page.reload(wait_until="domcontentloaded")
            verify_route(page, mode, proof, name + "-刷新", data, assistant=False)
            page.locator("#resume-journey").click()
            assert dest["order_id"](page.url) == origin
            expect(page.locator("body")).to_have_attribute("data-page", "8")
            expect(page.locator("#quickConclDoc")).to_contain_text(report)
            assert common["order_values"](page, page.url, KEYS) == saved
            if label == "整批":
                choose_lines(page)
            elif label == "分项":
                fee["cost_on_main"](page)
                reveal_duty_field(page, 1, "rate").fill("")
                expect(page.locator("[data-duty-status]")).to_contain_text("核对")
            elif label == "缺项":
                fee["cost_on_main"](page)
                reveal_quote_field(page, "dutyMode").select_option("single")
                reveal_quote_field(page, "rate").fill("8")
            else:
                break
            fee["next_step"](page, 8)
        assert not errors, errors
    finally:
        save(proof, prefix + "读数", data)
        dest["close_page"](page)


def concurrent(browser, base, width, proof):
    errors = []
    data = {}
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-跨标签"
    try:
        fee["cost_on_main"](page)
        reveal_quote_field(page, "baseline").fill("400000")
        common["routes"](page)
        dest["fill_trial"](page)
        dest["mainland_result"](page)
        url = page.url
        origin = dest["order_id"](url)
        main = page.context.new_page()
        main.on("pageerror", lambda e: errors.append(str(e)))
        main.goto(page.locator("#resume-journey").get_attribute("href"), wait_until="domcontentloaded")
        assert dest["order_id"](main.url) == origin
        choose_lines(main)
        reveal_duty_field(main, 1, "rate").press("Tab")
        page.bring_to_front()
        try:
            expect(page.locator("#headline")).to_contain_text("24,000")
        finally:
            data["首次跨标签分项"] = read_route(page)
            data["首次跨标签原单"] = dict(zip(KEYS, common["order_values"](main, url, KEYS)))

        verify_route(page, "lines", proof, name + "-改分项", data)
        # 对旧税率草稿仍有效的标签，另一页只改一项分项税率也必须同步。
        reveal_duty_field(main, 1, "rate").fill("")
        reveal_duty_field(main, 1, "rate").press("Tab")
        expect(main.locator("[data-duty-status]")).to_contain_text("核对")
        page.bring_to_front()
        expect(page.locator("#headline")).not_to_contain_text("24,000")
        verify_route(page, "missing", proof, name + "-清税率", data)
        reveal_duty_field(main, 1, "rate").fill("10")
        reveal_duty_field(main, 1, "rate").press("Tab")
        expect(main.locator("[data-duty-status]")).to_contain_text("25,000")
        page.bring_to_front()
        expect(page.locator("#headline")).to_contain_text("24,000")
        # 老版本在此编号留下了可被接收的整批税率和进口总额；只用于临时虚构订单。
        saved = common["order_values"](page, url, KEYS)
        page.evaluate("""([id,rate,imported])=>localStorage.setItem('hainan-route-pending-v1.'+id,
            JSON.stringify({values:{rate:'17',imported:'700000'},base:{rate,imported},at:Date.now()}))""",
            [origin, saved[2], saved[3]])
        page.reload(wait_until="domcontentloaded")
        verify_route(page, "lines", proof, name + "-旧待交接", data)
        # 遗留记录也可能在最后一刻由旧标签写入。合法的待交接售价应保留。
        page.evaluate("""([id,rate,imported,sale])=>localStorage.setItem('hainan-route-pending-v1.'+id,
            JSON.stringify({values:{rate:'17',imported:'700000',sale:'510000'},base:{rate,imported,sale},at:Date.now()}))""",
            [origin, saved[2], saved[3], saved[5]])
        page.goto(page.locator("#resume-journey").get_attribute("href"), wait_until="domcontentloaded")
        expect(page.locator("body")).to_have_attribute("data-page", "7")
        assert dest["order_id"](page.url) == origin
        restored = common["order_values"](page, url, KEYS)
        data["待交接后原单"] = dict(zip(KEYS, restored))
        expected = list(saved)
        expected[KEYS.index("sale")] = "510000"
        assert restored == expected, (expected, restored)
        main.goto("about:blank", wait_until="load")
        fee["next_step"](page, 8)
        expect(page.locator("#quickConclDoc")).to_contain_text("整批多赚 24,000 元")
        common["routes"](page)
        page.locator("[data-route-check]").click()
        expect(page.locator("body")).to_have_attribute("data-page", "8")
        assert dest["order_id"](page.url) == origin
        expect(page.locator("#quickConclDoc")).to_contain_text("整批多赚 24,000 元")
        assert not errors, errors
    finally:
        save(proof, name + "-读数", data)
        dest["close_page"](page)


def scope(browser, base, width, proof):
    errors, data = [], {}
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-范围"
    try:
        choose_lines(page)
        reveal_quote_field(page, "baseline").fill("400000")
        fee["next_step"](page, 8)
        common["routes"](page)
        origin = dest["order_id"](page.url)
        for key, value in (("fundRate", "0"), ("batches", "24"), ("days", "45"), ("oneOff", "0")):
            reveal_route_field(page, key).fill(value)
        verify_route(page, "lines", proof, name + "-零资金利率", data)
        reveal_route_field(page, "fundRate").fill("8")
        result = data["需要分项增值税依据"] = read_route(page)
        record(page, proof, name + "-节息待算", "#headline")
        result["assistant"] = exclusion["ask"](page)
        for value in (result["headline"] + result["follow"] + result["ledger"], result["assistant"]):
            assert re.search(r"增值税", value) and re.search(r"待算|不能|缺|暂不|未|范围|暂只|不支持", value), value
            assert not re.search(r"(?:少花|多花)\s*[\d,]+", value), value
        reveal_route_field(page, "fundRate").fill("0")
        verify_route(page, "lines", proof, name + "-恢复零利率", data, assistant=False)
        page.locator("#resume-journey").click()
        fee["cost_on_main"](page)
        reveal_quote_field(page, "baseline").fill("10000")
        fee["next_step"](page, 8)
        doc = data["低基准报告"] = record(page, proof, name + "-低基准报告", "#quickConclDoc")
        assert "成本差额待算" in doc or "基础关税超过" in doc, doc
        common["routes"](page)
        assert dest["order_id"](page.url) == origin
        result = data["低基准路线"] = read_route(page)
        result["assistant"] = exclusion["ask"](page)
        record(page, proof, name + "-低基准路线", "#headline")
        for value in (result["headline"] + result["follow"] + result["ledger"], result["assistant"]):
            assert "基础关税超过现行整批综合成本" in value, value
            assert not re.search(r"(?:少花|多花)\s*[\d,]+", value), value
        assert not errors, errors
    finally:
        save(proof, name + "-读数", data)
        dest["close_page"](page)


def stale_progress(browser, base, width, proof):
    errors, data = [], {}
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-旧页面进度"
    try:
        choose_lines(page)
        reveal_quote_field(page, "baseline").fill("400000")
        fee["next_step"](page, 8)
        common["routes"](page)
        url = page.url
        saved = common["order_values"](page, url, KEYS)
        assert saved[0] == "lines"
        # 仅临时虚构编号的旧进度。模拟仍打开的旧页在离开时写回旧整批口径，订单簿未变。
        page.evaluate("""id=>{
            const key='hainan-trade-voyage-v20', state=JSON.parse(localStorage.getItem(key));
            if(state.orderId!==id || state.dutyMode!=='lines') throw Error('测试订单与进度不符');
            localStorage.setItem(key, JSON.stringify({...state,dutyMode:'single',rate:'17',imported:'700000',dutyRows:'[]'}));
        }""", dest["order_id"](url))
        page.locator("#resume-journey").click()
        assert dest["order_id"](page.url) == dest["order_id"](url)
        expect(page.locator("#quickConclDoc")).to_contain_text("整批多赚 24,000 元")
        data["报告"] = record(page, proof, name + "-返回报告", "#quickConclDoc")
        restored = common["order_values"](page, url, KEYS)
        data["原单"] = dict(zip(KEYS, restored))
        assert restored == saved, (saved, restored)
        assert not errors, errors
    finally:
        save(proof, name + "-读数", data)
        dest["close_page"](page)


def desk_amount(browser, base, width, proof):
    errors, data = [], {}
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-专业台进口额"
    try:
        choose_lines(page)
        reveal_quote_field(page, "baseline").fill("400000")
        fee["next_step"](page, 8)
        common["routes"](page)
        url = page.url
        for key, value in (("fundRate", "0"), ("oneOff", "0"), ("batches", "24")):
            reveal_route_field(page, key).fill(value)
        verify_route(page, "lines", proof, name + "-原单", data, assistant=False)
        desk = exclusion["proof_form"](page, url)
        desk.on("pageerror", lambda exc: errors.append(str(exc)))
        row = desk.locator('.matrow').filter(has=desk.locator('select[data-bind$=".kind"] option[value="import"]:checked')).first
        field = row.locator('input[data-bind$=".amount"]')
        expect(field).to_have_value("300000")
        for value, label in (("450000", "总额不符"), ("300000", "恢复原额")):
            field.fill(value)
            field.press("Tab")
            data[label + "进口栏"] = {"字段": field.get_attribute("data-bind"), "金额": field.input_value()}
            page.bring_to_front()
            if value == "450000":
                try:
                    expect(page.locator("#headline")).not_to_contain_text("24,000")
                finally:
                    data[label] = read_route(page)
                verify_route(page, "missing", proof, name + "-" + label, data)
                assert re.search(r"不一致|须与|合计|金额之和|总额", data[label]["follow"]), data[label]
            else:
                expect(page.locator("#headline")).to_contain_text("24,000")
                verify_route(page, "lines", proof, name + "-" + label, data)
        assert dest["order_id"](page.url) == dest["order_id"](desk.url)
        desk.goto("about:blank", wait_until="load")
        assert not errors, errors
    finally:
        save(proof, name + "-读数", data)
        dest["close_page"](page)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", type=int, nargs="+", default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=["journey", "concurrent", "scope", "stale", "desk"], default=["journey", "concurrent", "scope", "stale", "desk"])
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            for case in args.cases:
                {"journey": run, "concurrent": concurrent, "scope": scope, "stale": stale_progress, "desk": desk_amount}[case](browser, args.url, width, args.proof_dir)
                print(f"PASS {width}px {case}", flush=True)
        browser.close()
