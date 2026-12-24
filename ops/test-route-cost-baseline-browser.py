"""在本机隔离 Chrome 核对同一笔单的整批成本基准、路线和报价。"""
import argparse
from pathlib import Path
import re
import runpy

from playwright.sync_api import expect, sync_playwright

from route_step_ui import reveal_route_field, route_example

suite = runpy.run_path(str(Path(__file__).with_name("test-route-exclusion-browser.py")))
quote, common, fee, dest = [suite[k] for k in ("quote", "common", "fee", "dest")]
BASE = "http://127.0.0.1:8875/"
CONFLICT = "基础关税超过现行整批综合成本"
STALE = re.compile(r"35,000|840,000")


def edit_basis(page, value):
    fee["cost_on_main"](page)
    field = page.locator('[data-value="baseline"]')
    field.fill(value)
    field.press("Tab")
    assert common["order_values"](page, page.url, ["baseline"]) == [value]


def report(page, order, value, proof, name):
    doc = page.locator("#quickConclDoc")
    expect(doc).to_be_visible()
    assert dest["order_id"](page.url) == order
    cost = doc.locator("tr").filter(has_text="整批成本变化").locator("td")
    quote_summary = doc.locator("[data-quote-outcome] + .journey-notes")
    result = {"cost": cost.inner_text(), "quote": quote_summary.inner_text(),
              "verdict": doc.locator(".concl-verdict").inner_text()}
    assert "如果这项优惠办下来" in result["quote"] and "774 元" in result["quote"], result
    if value == "10000":
        assert "成本差额待算" in result["cost"], result
        expect(doc).to_contain_text(CONFLICT)
        assert not STALE.search(result["verdict"]), result
    else:
        assert "35,000" in result["cost"], result
        if value == "400000":
            assert "8.75%" in result["verdict"], result
        elif value == "":
            expect(doc.locator("tr").filter(has_text="相对现行方案")).to_contain_text("待算")
    suite["record"](page, proof, name, "#quickConclDoc tr:has-text('整批成本变化')")
    return result


def route(page, proof, name, data, conflict, blank=False):
    expect(page.locator("#headline")).to_be_visible()
    values = data[name] = suite["read_route"](page)
    reply = values["assistant"] = suite["ask"](page)
    suite["record"](page, proof, name, "#headline")
    text = values["headline"] + " " + values["follow"]
    if conflict:
        assert not STALE.search(text + values["ledger"] + reply), (name, text, values["ledger"], reply)
        for part in (text, reply):
            assert CONFLICT in part, part
        assert not re.search(r"预计(?:少|多)花\s*[\d,]+\s*元", text + reply), (name, text, reply)
        expect(page.locator("#line")).to_contain_text("66.67%")
        assert "774" not in text + values["ledger"] + reply, values
    else:
        dest["mainland_result"](page)
        assert "35,000" in reply and "840,000" in reply, reply
        if blank:
            for part in (text, reply):
                assert re.search(r"整批(?:综合|总)?成本|成本基准", part) and re.search(r"降幅|百分比", part), part


def run(browser, width, proof):
    errors, data = [], {}
    name = f"{width}-基准"
    page = quote["fixture"](browser, BASE, width, errors)
    try:
        # 另给手工报价，两份结论即使数值不同也要各自保留正确的口径。
        quote["field"](page, quote["DUTY"]).fill("1774")
        edit_basis(page, "10000")
        fee["next_step"](page, 8)
        report_url = page.url
        order = data["order"] = dest["order_id"](page.url)
        data["初次报告"] = report(page, order, "10000", proof, name + "-低基准报告")
        common["routes"](page)
        assert dest["order_id"](page.url) == order
        expect(common["cost_field"](page)).to_have_value("1000")
        for k, v in [("fundRate", "0"), ("batches", "24"), ("oneOff", "0")]:
            reveal_route_field(page, k).fill(v)
        route(page, proof, name + "-首次路线", data, True)
        page.reload(wait_until="domcontentloaded")
        route(page, proof, name + "-刷新路线", data, True)
        suite["record"](page, proof, name + "-矛盾账表", "#ledger")
        route_example(page, "clove")
        expect(page.locator("#ledger table")).to_be_visible()
        expect(page.locator("#imported")).to_have_value("400000")
        expect(page.locator("[data-route-check]")).to_be_hidden()
        teaching = data["教学示例"] = suite["read_route"](page)
        teaching["assistant"] = suite["ask"](page)
        assert "教学示例" in teaching["assistant"] and CONFLICT not in str(teaching), teaching
        suite["record"](page, proof, name + "-教学示例", "#headline")
        reveal_route_field(page, "tariffRate").fill("21")
        route_example(page, "own")
        route(page, proof, name + "-退出教学", data, True)
        expect(page.locator("#tariffRate")).to_have_value("12")

        other = page.context.new_page()
        other.on("pageerror", lambda exc: errors.append(str(exc)))
        other.goto(report_url, wait_until="domcontentloaded")
        assert dest["order_id"](other.url) == order
        for value, label in [("400000", "更正"), ("10000", "改低"), ("", "清空"), ("400000", "再更正")]:
            other.bring_to_front()
            edit_basis(other, value)
            fee["next_step"](other, 8)
            data[label + "报告"] = report(other, order, value, proof, name + "-" + label + "报告")
            page.bring_to_front()
            # 路线应自行响应另一标签的保存；不能靠手动刷新使断言通过。
            if value == "10000":
                expect(page.locator("#follow")).to_contain_text(CONFLICT)
            else:
                dest["mainland_result"](page)
            assert dest["order_id"](page.url) == order
            route(page, proof, name + "-跨标签" + label, data, value == "10000", blank=value == "")
        page.reload(wait_until="domcontentloaded")
        route(page, proof, name + "-更正后刷新", data, False)
        other.goto("about:blank", wait_until="load")
        page.locator("#resume-journey").click()
        data["返回原单"] = report(page, order, "400000", proof, name + "-返回报告")
        keys = ["dutyMode", "flow", "compareMode", "imported", "domestic", "sale", "rate", "extra", "baseline", "quoteOrdinaryDuty"]
        stored = data["返回原单字段"] = dict(zip(keys, common["order_values"](page, page.url, keys)))
        assert list(stored.values()) == ["single", "mainland", "mainland", "300000", "0", "500000", "12", "1000", "400000", "1774"], stored
        assert not errors, errors
    finally:
        suite["save"](proof, name, data)
        dest["close_page"](page)


def independent(browser, width, proof):
    errors, data = [], {}
    name = f"{width}-独立"
    page = quote["isolated_page"](browser, width, BASE, errors)
    try:
        page.goto(BASE + "routes.html", wait_until="domcontentloaded")
        expect(page.locator("#imported")).to_have_value("")
        dest["fill_trial"](page)
        dest["mainland_result"](page)
        state = data[name] = suite["read_route"](page)
        state["assistant"] = suite["ask"](page)
        assert "独立" in state["headline"] and "35,000" in state["assistant"] and CONFLICT not in str(state), data
        suite["record"](page, proof, name, "#headline")
        page.reload(wait_until="domcontentloaded")
        dest["mainland_result"](page)
        assert not errors, errors
    finally:
        suite["save"](proof, name, data)
        dest["close_page"](page)


def related_basis(browser, width, proof, *, itemized):
    errors, data = [], {}
    name = f"{width}-" + ("分项" if itemized else "明确配额")
    page = quote["fixture"](browser, BASE, width, errors)
    try:
        if itemized:
            lines = runpy.run_path(str(Path(__file__).with_name("test-route-line-duty-browser.py")))
            lines["choose_lines"](page)
        else:
            suite["answer"](page, "waived")
            desk = suite["proof_form"](page, page.url)
            desk.on("pageerror", lambda exc: errors.append(str(exc)))
            suite["set_reference"](desk, "虚构本机核对-12-001")
            desk.locator('[data-bind="measures.quota"]').select_option("applies")
            desk.goto("about:blank", wait_until="load")
            page.reload(wait_until="domcontentloaded")
        order = data["order"] = dest["order_id"](page.url)
        for value in ("10000", "400000"):
            edit_basis(page, value)
            fee["next_step"](page, 8)
            doc = page.locator("#quickConclDoc")
            cost = doc.locator("tr").filter(has_text="整批成本变化")
            valid_cost = "少花 24,000 元" if itemized else "多花 1,000 元"
            expect(cost).to_contain_text("成本差额待算" if value == "10000" else valid_cost)
            data[value + "-报告"] = suite["record"](page, proof, name + "-" + value + "-报告", "#quickConclDoc tr:has-text('整批成本变化')")
            if value == "10000":
                expect(doc).to_contain_text(CONFLICT)
            common["routes"](page)
            expect(common["cost_field"](page)).to_have_value("1000")
            for key, val in [("fundRate", "0"), ("oneOff", "0"), ("batches", "24")]:
                reveal_route_field(page, key).fill(val)
            values = data[value + "-路线"] = suite["read_route"](page)
            reply = values["assistant"] = suite["ask"](page)
            evidence = " ".join([values["headline"], values["follow"], values["ledger"], reply])
            if value == "10000":
                assert CONFLICT in values["follow"] and CONFLICT in reply, values
                assert re.search(r"待算|暂不", evidence), values
                assert not re.search(r"35,000|840,000|24,000|576,000", evidence), values
                expect(page.locator("#ledger tr.total")).to_have_count(0)
            elif itemized:
                assert "24,000" in values["headline"] and "576,000" in values["follow"], values
                assert "25,000" in values["ledger"] and "24,000" in reply, values
            else:
                explicit = runpy.run_path(str(Path(__file__).with_name("test-route-measures-browser.py")))
                explicit["verify_blocked"](values, reply)
            suite["record"](page, proof, name + "-" + value + "-路线", "#headline")
            page.locator("#resume-journey").click()
            assert dest["order_id"](page.url) == order
            expect(cost).to_contain_text("成本差额待算" if value == "10000" else valid_cost)
        assert not errors, errors
    finally:
        suite["save"](proof, name, data)
        dest["close_page"](page)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", choices=[BASE], default=BASE)
    parser.add_argument("--widths", nargs="+", type=int, choices=[1440, 390], default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    cases = {"order": run, "independent": independent,
             "lines": lambda *args: related_basis(*args, itemized=True),
             "quota": lambda *args: related_basis(*args, itemized=False)}
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    opts = parser.parse_args()
    opts.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as player:
        browser = player.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for n in opts.widths:
            for key in opts.cases:
                cases[key](browser, n, opts.proof_dir)
                print(f"PASS {n}px {key}", flush=True)
        browser.close()
