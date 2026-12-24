"""用隔离的本机虚构订单检验自动报价、人工金额与报告往返。"""
import argparse
import ast
from pathlib import Path
import runpy
from urllib.parse import urlsplit

from playwright.sync_api import Error as PlaywrightError, expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field
from route_step_ui import reveal_route_field

fee = runpy.run_path(str(Path(__file__).with_name("test-route-fee-browser.py")))
common = fee["common"]
DUTY, FEE = "quoteOrdinaryDuty", "quoteReliefCost"


def public_paths():
    tree = ast.parse((Path(__file__).resolve().parents[1] / "server.py").read_text("utf-8-sig"))
    assets = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
                  and any(getattr(t, "id", None) == "STATIC" for t in n.targets))
    return {"/", "/pages-mode.js", "/pages-leads.json", *("/" + name for name in assets)}


PUBLIC = public_paths()


def isolated_page(browser, width, base, errors):
    origin = urlsplit(base)
    if origin.scheme != "http" or origin.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise ValueError("仅允许本机 HTTP 预览")
    def handle(route):
        target = urlsplit(route.request.url)
        if (target.scheme, target.netloc) != (origin.scheme, origin.netloc):
            return route.abort("blockedbyclient")
        if route.request.method not in {"GET", "HEAD"} or target.path not in PUBLIC:
            return route.fulfill(status=503, json={"error": "离线验收"})
        # 静态资源若意外改为重定向，避免浏览器自动访问目标。
        response = route.fetch(max_redirects=0)
        try:
            if 300 <= response.status < 400 and response.headers.get("location"):
                return route.fulfill(status=503, json={"error": "离线验收不跟随重定向"})
            return route.fulfill(response=response)
        finally:
            response.dispose()
    def local_static(route):
        try:
            return handle(route)
        except PlaywrightError as exc:
            # 关闭临时上下文会同时释放仍在传送的媒体响应；其余拦截错误必须使验收失败。
            if page.is_closed() and "has been closed" in str(exc):
                return
            errors.append(str(exc))
            raise
    ctx = browser.new_context(viewport={"width": width, "height": 844}, locale="zh-CN",
                              has_touch=width < 600, reduced_motion="reduce", service_workers="block")
    ctx.route("**/*", local_static)
    ctx.route_web_socket("**/*", lambda route: route.close())
    page = ctx.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    return page


def fixture(browser, base, width, errors):
    page = isolated_page(browser, width, base, errors)
    prepare_order(page, base)
    return page


def prepare_order(page, base, story=None):
    order_url = common["new_order"](page, base, story or common["STORY"])
    for key, value in (("imported", "300000"), ("domestic", "0"), ("sale", "500000"), ("tariffRate", "12")):
        reveal_route_field(page, key).fill(value)
    reveal_route_field(page, "extraPerBatch").fill("1000")
    common["submit"](page)
    for key, value in (("legal", "yes"), ("industry", "yes"), ("filing", "yes"),
                       ("process", "make"), ("exceptions", "clear"), ("regime", "bonded")):
        if not page.locator(f'[data-condition-row="{key}"]').is_visible():
            reveal_condition(page, key)
        page.locator(f'[data-condition="{key}"][data-answer="{value}"]').click()
    fee["next_step"](page, 7)
    reveal_quote_field(page, "quoteCommonCost").fill("400000")
    expect(field(page, DUTY)).to_have_value("36000")
    expect(field(page, FEE)).to_have_value("1000")
    check_labels(page, "36000", "1000", {DUTY, FEE})
    return order_url


def field(page, key):
    return page.locator(f'[data-value="{key}"]')


def edit_sources(page, rate, extra):
    reveal_quote_field(page, "rate").fill(rate)
    expect(field(page, "rate")).to_be_focused()
    reveal_quote_field(page, "extra").fill(extra)
    expect(field(page, "extra")).to_be_focused()


def check_labels(page, duty, extra, auto):
    note = page.locator("[data-quote-estimates]")
    readings = {"36000": "合 3.6 万元", "24000": "合 2.4 万元", "1000": "合 0.1 万元",
                "5000": "合 0.5 万元", "777": "", "0": "", "": ""}
    for key, value, source in ((DUTY, duty, "基础进口关税已按进口料件 × 税率估算"),
                               (FEE, extra, "享惠另需的费用沿用")):
        expect(page.locator(f'[data-readback="{key}"]')).to_have_text(readings[value])
        if key in auto and value != "":
            expect(note).to_contain_text(source)
        else:
            expect(note).not_to_contain_text(source)


def check_roundtrip(page, width, case, duty, extra, summary, proof, headline=None, auto=(DUTY, FEE)):
    def shot(label, element):
        if proof:
            element.scroll_into_view_if_needed()
            page.screenshot(path=proof / f"{width}-{case}-{label}.png", animations="disabled")

    def inputs():
        return [field(page, k).input_value() for k in (DUTY, FEE)]

    def report_values():
        rows = page.locator("#quickConclDoc tr")
        return [rows.filter(has_text=label).locator("td").inner_text()
                for label in ("普通纳税的基础进口关税", "申请本项优惠另需的费用")]

    panel = page.locator("[data-quote-summary]")
    expected = [duty, extra]
    expected_report = ["待填" if v == "" else f"{int(v):,} 元" for v in expected]
    before = inputs()
    check_labels(page, duty, extra, auto)
    before_summary = panel.inner_text()
    shot("同页编辑", panel)
    # 先收集直接出报告及其刷新结果，不能用先回报价页的路径替代。
    fee["next_step"](page, 8)
    report = page.locator("#quickConclDoc")
    if headline:
        expect(report.locator(".concl-verdict")).to_contain_text(headline)
    direct = report_values()
    quote_section = report.locator("section").filter(has=page.locator("[data-quote-outcome]")).last
    direct_text = quote_section.inner_text()
    shot("直接报告", report.locator("[data-quote-outcome]"))
    page.reload(wait_until="domcontentloaded")
    if headline:
        expect(report.locator(".concl-verdict")).to_contain_text(headline)
    after_reload = report_values()
    reload_text = quote_section.inner_text()
    common["main_value"](page, 7, DUTY)
    returned = inputs()
    expect(field(page, "quoteCommonCost")).to_have_value("400000")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("body")).to_have_attribute("data-page", "7")
    reloaded_inputs = inputs()
    check_labels(page, duty, extra, auto)
    assert (before, direct, after_reload, returned, reloaded_inputs) == (
        expected, expected_report, expected_report, expected, expected
    ), (f"{width}px {case} 当前报价={before}，直接报告={direct}，刷新报告={after_reload}，"
        f"返回报价={returned}，刷新报价={reloaded_inputs}，预期={expected}")
    assert all(summary in s for s in (before_summary, direct_text, reload_text, panel.inner_text())), (
        f"{width}px {case} 报价和报告缺少 {summary}")


def run(browser, base, width, case, proof):
    errors = []
    page = fixture(browser, base, width, errors)
    try:
        if case == "auto":
            edit_sources(page, "8", "5000")
            check_roundtrip(page, width, case, "24000", "5000", "多留 19,000 元", proof, "整批多赚 19,000 元")
        elif case == "zero":
            edit_sources(page, "0", "0")
            check_roundtrip(page, width, case, "0", "0", "两种情况下留下的钱相同", proof)
        elif case == "blank":
            edit_sources(page, "", "")
            check_roundtrip(page, width, case, "", "", "待补普通纳税的基础进口关税", proof)
            edit_sources(page, "8", "5000")
            check_roundtrip(page, width, "重填来源", "24000", "5000", "多留 19,000 元", proof)
        elif case == "manual":
            # 人工报价可以和系统计算的值相同。用真实键盘动作重输，不靠值比较判断来源。
            editor = reveal_quote_field(page, DUTY)
            editor.fill("")
            editor.press_sequentially("36000")
            reveal_quote_field(page, FEE).fill("777")
            check_labels(page, "36000", "777", ())
            edit_sources(page, "8", "5000")
            check_roundtrip(page, width, case, "36000", "777", "多留 35,223 元", proof, "整批多赚 19,000 元", ())
        elif case == "cleared":
            reveal_quote_field(page, DUTY).fill("")
            check_labels(page, "", "1000", (FEE,))
            edit_sources(page, "8", "5000")
            check_roundtrip(page, width, case, "", "5000", "待补普通纳税的基础进口关税", proof, auto=(FEE,))
            reveal_quote_field(page, FEE).fill("0")
            check_labels(page, "", "0", ())
            edit_sources(page, "12", "1000")
            check_roundtrip(page, width, "手填零", "", "0", "待补普通纳税的基础进口关税", proof, auto=())
        elif case == "cleared-fee":
            reveal_quote_field(page, FEE).fill("")
            check_labels(page, "36000", "", (DUTY,))
            edit_sources(page, "8", "5000")
            check_roundtrip(page, width, case, "24000", "", "待补享惠另需的费用", proof, auto=(DUTY,))
        elif case == "route":
            fee["next_step"](page, 8)
            common["routes"](page)
            reveal_route_field(page, "tariffRate").fill("8")
            reveal_route_field(page, "extraPerBatch").fill("5000")
            page.locator("[data-route-check]").click()
            report = page.locator("#quickConclDoc")
            for reload in (False, True):
                if reload:
                    page.reload(wait_until="domcontentloaded")
                expect(page.locator("body")).to_have_attribute("data-page", "8")
                expect(report.locator(".concl-verdict")).to_contain_text("整批多赚 19,000 元")
                expect(report).to_contain_text("多留 19,000 元")
                for label, value in (("普通纳税的基础进口关税", "24,000 元"), ("申请本项优惠另需的费用", "5,000 元")):
                    expect(report.locator("tr").filter(has_text=label).locator("td")).to_have_text(value)
            if proof:
                report.locator("[data-quote-outcome]").scroll_into_view_if_needed()
                page.screenshot(path=proof / f"{width}-路线改值直接返回报告.png", animations="disabled")
            common["main_value"](page, 7, DUTY)
            expect(field(page, DUTY)).to_have_value("24000")
            expect(field(page, FEE)).to_have_value("5000")
        assert not errors, errors
    finally:
        # 先退出业务页再等本机静态响应处理完成，避免关闭 Chrome 时中断图标或媒体传输。
        page.goto("about:blank", wait_until="load")
        page.context.unroute_all(behavior="wait")
        page.context.close()
    assert not errors, errors


if __name__ == "__main__":
    cases = ["auto", "zero", "blank", "manual", "cleared", "cleared-fee", "route"]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=cases, default=cases)
    parser.add_argument("--intake-cases", nargs="+", help="验证一句业务选择进出口主线，限本机 8875")
    args = parser.parse_args()
    if args.intake_cases:
        from intake_browser import run_suite
        run_suite(isolated_page, args.widths, args.intake_cases, args.proof_dir, args.url)
        raise SystemExit(0)
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in args.widths:
            for case in args.cases:
                run(browser, args.url, width, case, args.proof_dir)
                print(f"PASS {width}px {case}", flush=True)
        browser.close()
