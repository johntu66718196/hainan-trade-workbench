"""在隔离本机订单核对排除凭证与专业台明确措施的优先级。"""
import argparse
import re
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from route_step_ui import reveal_route_field, route_example

suite = runpy.run_path(str(Path(__file__).with_name("test-route-exclusion-browser.py")))
quote, common, fee, dest = [suite[k] for k in ("quote", "common", "fee", "dest")]
REFERENCE = "虚构验收单-11-001"
LOSS = re.compile(r"多花\s*1,000\s*元")
YEAR = re.compile(r"多花\s*24,000\s*元")
STALE = re.compile(r"35,000|840,000")


def measures(page, order):
    return page.evaluate("""id => HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11')
        .book.orders.find(o=>o.id===id).measures""", order)


def verify_blocked(values, assistant):
    result = values["headline"] + " " + values["follow"]
    assert re.search(r"四类贸易措施\s*不符", values["checks"]), values["checks"]
    assert "配额" in values["checks"], values["checks"]
    assert LOSS.search(result) and YEAR.search(result), result
    assert LOSS.search(assistant) and YEAR.search(assistant), assistant
    assert not STALE.search(result + assistant + values["ledger"]), values
    assert re.search(r"[−-]1,000", values["ledger"]), values["ledger"]


def run(browser, base, width, proof, conflict=False):
    errors = []
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-" + ("专业台记录冲突" if conflict else "明确配额")
    data = {}
    try:
        suite["answer"](page, "waived")
        suite["step"](page, 7)
        fee["cost_on_main"](page)
        page.locator('[data-value="baseline"]').fill("400000")
        fee["next_step"](page, 8)
        order = data["order"] = dest["order_id"](page.url)
        desk = suite["proof_form"](page, page.url)
        desk.on("pageerror", lambda exc: errors.append(str(exc)))
        suite["set_reference"](desk, REFERENCE)
        quota = desk.locator('[data-bind="measures.quota"]')
        quota.select_option("applies")
        m = data["measures"] = measures(desk, order)
        assert (m["additional"], m["additionalProof"], m["quota"]) == ("excluded", REFERENCE, "applies"), m
        if conflict:
            desk.locator('[data-bind="checks.exclusions"]').select_option("yes")
        desk.goto("about:blank", wait_until="load")
        page.reload(wait_until="domcontentloaded")
        verdict = page.locator("#quickConclDoc .concl-verdict")
        if conflict:
            expect(page.locator("#quickConclDoc")).to_contain_text("成本差额待算")
            expect(verdict).not_to_contain_text(LOSS)
            expect(verdict).not_to_contain_text(re.compile(r"整批(?:多赚|少赚)"))
        else:
            expect(verdict).to_contain_text("少赚 1,000 元")
        data["report"] = suite["record"](page, proof, name + "-主报告", "#quickConclDoc .concl-verdict")
        common["routes"](page)
        assert dest["order_id"](page.url) == order
        dest["fill_trial"](page)
        if conflict:
            check_conflict(page, order, data, name, proof, errors)
            return
        data["route"] = suite["read_route"](page)
        for key in ("headline", "checks", "ledger"):
            suite["record"](page, proof, name + "-" + key, "#" + key)
        # 手机账表可左右滑动。把未享惠列移入视口，使其合计也能在截图中查到。
        suite["record"](page, proof, name + "-未享惠合计", "#ledger tr.total td:last-child")
        data["assistant"] = suite["ask"](page)
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#headline")).to_be_visible()
        data["reload"] = suite["read_route"](page)
        assert data["route"] == data["reload"], data
        verify_blocked(data["reload"], data["assistant"])
        total = page.locator("#ledger tr.total td")
        expect(total.last).to_have_text(re.compile(r"^[−-]1,000$"))
        duty_row = page.locator("#ledger tbody tr").filter(has=page.locator('th', has_text="进口关税"))
        expect(duty_row.locator("td").last).to_contain_text("36,000")
        route_example(page, "clove")
        expect(page.locator("#imported")).to_have_value("400000")
        reveal_route_field(page, "checks")
        expect(page.locator("#checks")).to_contain_text("教学示例")
        expect(page.locator("[data-route-check]")).to_be_hidden()
        data["teaching"] = suite["read_route"](page)
        data["teaching"]["assistant"] = suite["ask"](page)
        assert "教学示例" in data["teaching"]["assistant"], data["teaching"]
        assert "配额" not in data["teaching"]["checks"] + data["teaching"]["assistant"], data["teaching"]
        reveal_route_field(page, "tariffRate").fill("21")
        route_example(page, "own")
        values = data["backFromTeaching"] = suite["read_route"](page)
        verify_blocked(values, suite["ask"](page))
        page.locator("[data-route-check]").click()
        expect(page.locator("body")).to_have_attribute("data-page", "6")
        assert dest["order_id"](page.url) == order
        assert measures(page, order) == m
        assert common["order_values"](page, page.url, ["flow", "regime", "rate", "extra"]) == ["mainland", "bonded", "12", "1000"]
        expect(page.locator('[data-condition="exceptions"][data-answer="waived"]')).to_have_attribute("aria-pressed", "true")
        explicit = re.compile(r"专业台.{0,30}关税配额|关税配额.{0,20}(本批适用|已标|已记)", re.S)
        row = page.locator('[data-condition-row="exceptions"]')
        alert = row.locator('.condition-alert')
        if not row.is_visible():
            reveal_condition(page, "exceptions")
        expect(alert).to_be_visible()
        expect(alert).to_contain_text(explicit)
        data["returnCondition"] = suite["record"](page, proof, name + "-返回条件行", '[data-condition-row="exceptions"] .condition-alert')
        suite["step"](page, 8)
        expect(verdict).to_contain_text("少赚 1,000 元")
        report_row = (page.locator("#quickConclDoc tr").filter(has_text="四类贸易措施")
                      .filter(has_text="关税配额管理").filter(has_text="本单专业台"))
        expect(report_row).to_have_count(1)
        expect(report_row).to_contain_text("本批不符")
        expect(report_row).to_contain_text("仅涉及加征且已全部获排除")
        data["reportCondition"] = report_row.inner_text()
        data["returnReport"] = suite["record"](page, proof, name + "-返回同单", "#quickConclDoc .concl-verdict")
        assert not errors, errors
    finally:
        suite["save"](proof, name, data)
        dest["close_page"](page)


def check_conflict(page, order, data, name, proof, errors):
    for key in ("首次", "刷新"):
        if key == "刷新":
            page.reload(wait_until="domcontentloaded")
        reveal_route_field(page, "checks")
        expect(page.locator("#checks li").filter(has_text="四类贸易措施")).to_contain_text("待核")
        values = data[key] = suite["read_route"](page)
        reply = values["assistant"] = suite["ask"](page)
        both = values["headline"] + " " + values["follow"]
        for words in (both, reply):
            assert "配额" in words and re.search(r"冲突|矛盾|不一致|互相", words), words
            assert re.search(r"待算|暂不|暂时不|无法|待核", words), words
        assert not re.search(r"35,000|840,000|1,000|24,000", both + reply + values["ledger"]), values
        suite["record"](page, proof, name + "-" + key, "#headline")
    desk = suite["proof_form"](page, page.url)
    desk.on("pageerror", lambda exc: errors.append(str(exc)))
    desk.locator('[data-bind="checks.exclusions"]').select_option("unknown")
    page.bring_to_front()
    reveal_route_field(page, "checks")
    expect(page.locator("#checks li").filter(has_text="四类贸易措施")).to_contain_text("不符")
    values = data["取消总项符合"] = suite["read_route"](page)
    reply = values["assistant"] = suite["ask"](page)
    verify_blocked(values, reply)
    desk.goto("about:blank", wait_until="load")
    page.locator("#resume-journey").click()
    expect(page.locator("body")).to_have_attribute("data-page", "8")
    expect(page.locator("#quickConclDoc .concl-verdict")).to_contain_text("少赚 1,000 元")
    assert dest["order_id"](page.url) == order
    assert measures(page, order)["quota"] == "applies"
    assert not errors, errors


def conflicting_records(browser, base, width, proof):
    run(browser, base, width, proof, conflict=True)


def concurrent(browser, base, width, proof):
    errors = []
    page = quote["fixture"](browser, base, width, errors)
    name = f"{width}-跨标签"
    data = {}
    try:
        suite["answer"](page, "waived")
        suite["step"](page, 7)
        fee["cost_on_main"](page)
        page.locator('[data-value="baseline"]').fill("400000")
        fee["next_step"](page, 8)
        common["routes"](page)
        order = data["order"] = dest["order_id"](page.url)
        dest["fill_trial"](page)
        desk = suite["proof_form"](page, page.url)
        desk.on("pageerror", lambda exc: errors.append(str(exc)))
        quota = desk.locator('[data-bind="measures.quota"]')

        def observe(key, status):
            page.bring_to_front()
            reveal_route_field(page, "checks")
            expect(page.locator("#checks li").filter(has_text="四类贸易措施")).to_contain_text(status)
            state = data[key] = suite["read_route"](page)
            reply = state["assistant"] = suite["ask"](page)
            state["measures"] = measures(page, order)
            assert dest["order_id"](page.url) == order
            if status == "不符":
                verify_blocked(state, reply)
            elif status == "待核":
                suite["check_pending"](state)
                assert "凭证" in reply and not STALE.search(reply), reply
            else:
                dest["mainland_result"](page)
                assert "35,000" in reply and "840,000" in reply, reply
            suite["record"](page, proof, name + "-" + key, "#checks")
            return state

        observe("仅缺凭证", "待核")
        suite["set_reference"](desk, REFERENCE)
        observe("已登记", "符合")
        quota.select_option("applies")
        observe("已登记且配额适用", "不符")
        suite["set_reference"](desk, "")
        reveal_route_field(page, "checks")
        expect(page.locator("#checks")).to_contain_text(re.compile(r"凭证.{0,10}(待核|待补|不齐|缺失)|还需.{0,10}凭证"))
        observe("清凭证仍有配额", "不符")
        quota.select_option("clear")
        observe("解除配额后仍缺凭证", "待核")
        suite["set_reference"](desk, REFERENCE)
        observe("再登记", "符合")
        desk.goto("about:blank", wait_until="load")
        page.locator("[data-route-check]").click()
        expect(page.locator("body")).to_have_attribute("data-page", "8")
        expect(page.locator("#quickConclDoc .concl-verdict")).to_contain_text("整批多赚 35,000 元")
        assert dest["order_id"](page.url) == order
        assert measures(page, order)["quota"] == "clear"
        assert not errors, errors
    finally:
        suite["save"](proof, name, data)
        dest["close_page"](page)


def standalone(browser, base, width, proof):
    errors = []
    page = quote["isolated_page"](browser, width, base, errors)
    name = f"{width}-独立"
    try:
        page.goto(base.rstrip("/") + "/routes.html", wait_until="domcontentloaded")
        expect(page.locator("#imported")).to_have_value("")
        dest["fill_trial"](page)
        dest["mainland_result"](page)
        expect(page.locator(".verdict")).to_contain_text(re.compile(r"独立|假设"))
        dest["teaching"](page)
        page.reload(wait_until="domcontentloaded")
        dest["mainland_result"](page)
        state = suite["read_route"](page)
        state["assistant"] = suite["ask"](page)
        assert "35,000" in state["assistant"] and "关税配额" not in state["assistant"], state
        suite["record"](page, proof, name, "#headline")
        suite["save"](proof, name, state)
        assert not errors, errors
    finally:
        dest["close_page"](page)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    cases = {"quota": run, "concurrent": concurrent, "conflict": conflicting_records, "independent": standalone}
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    options = parser.parse_args()
    if options.proof_dir:
        options.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in options.widths:
            for case in options.cases:
                cases[case](browser, options.url, width, options.proof_dir)
                print(f"PASS {width}px {case}", flush=True)
        browser.close()
