"""在共享同一本地存储的两个页面核验逐栏报价与估算归属。"""
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

from quote_step_ui import reveal_quote_field

DUTY, FEE, COST = "quoteOrdinaryDuty", "quoteReliefCost", "quoteCommonCost"
BOUNDARY_CASES = {"quote-cleared-duty", "quote-manual-equal", "quote-clear-fee",
                  "quote-auto-sources", "quote-different-orders", "quote-dual-manual"}
SOURCE_TEXT = {DUTY: "基础进口关税已按", FEE: "享惠另需的费用沿用"}


def check_quote_screen(page, data, tag, duty, fee, cost, auto):
    readings = {"": "", "666": "", "1000": "合 0.1 万元", "5000": "合 0.5 万元",
                "24000": "合 2.4 万元", "27000": "合 2.7 万元", "36000": "合 3.6 万元",
                "410000": "合 41 万元", "440000": "合 44 万元"}
    note = page.locator("[data-quote-estimates]")
    text = page.locator("[data-quote-summary] [data-quote-outcome]")
    values = page.locator("[data-quote-summary] [data-quote-outcome] dd")
    snapshot = data[tag] = {"fields": {}, "readings": {}, "source": note.inner_text(), "summary": text.inner_text()}
    for key, v in ((DUTY, duty), (FEE, fee), (COST, cost)):
        editor, reading = page.locator(f'[data-value="{key}"]'), page.locator(f'[data-readback="{key}"]')
        snapshot["fields"][key] = editor.input_value()
        snapshot["readings"][key] = reading.inner_text()
        expect(editor).to_have_value(v)
        expect(reading).to_have_text(readings[v])
        if key in SOURCE_TEXT:
            if key in auto and v:
                expect(note).to_contain_text(SOURCE_TEXT[key])
            else:
                expect(note).not_to_contain_text(SOURCE_TEXT[key])
    expect(values).to_have_text(retained(duty, fee, cost))


def retained(duty, fee, cost):
    return [f"{500000-int(cost)-int(v):,} 元" if v else "待补" + label for v, label in
            ((duty, "普通纳税的基础进口关税"), (fee, "享惠另需的费用"))]


def quote_boundary(first, data, prefix, quote, base, oid):
    case = data["case"]
    field, common = quote["field"], quote["common"]
    two = first.context.new_page()
    two.on("pageerror", lambda e: data["errors"].append(str(e)))
    url = base + "?order=" + oid
    data["firstOrder"] = oid

    def set_value(page, key, value):
        editor = reveal_quote_field(page, key)
        editor.fill(value)
        editor.press("Tab")

    def state(page, target):
        keys = [DUTY, FEE, COST, "quotePrefilled", "quoteAutoDone", "rate", "extra"]
        return dict(zip(keys, common["order_values"](page, target, keys)))

    def inspect_quote(page, target, tag, duty, fee, cost, automatic):
        observed = state(page, target)
        data[tag] = observed
        for key, expected in ((DUTY, duty), (FEE, fee), (COST, cost)):
            assert observed[key] == expected, (tag, key, expected, observed)
        auto = set(observed["quotePrefilled"].split(","))
        assert auto.intersection(SOURCE_TEXT) == automatic, (tag, automatic, observed)
        done = set(observed["quoteAutoDone"].split(","))
        assert {DUTY, FEE} <= done, (tag, observed)
        check_quote_screen(page, data, tag + "Screen", duty, fee, cost, automatic)

    def report_and_back(page, target, duty, fee, cost, auto):
        def text_for(value):
            return "待填" if value == "" else f"{int(value):,} 元"
        quote["fee"]["next_step"](page, 8)
        report = page.locator("#quickConclDoc")
        for stage in ("direct", "refreshed"):
            if stage == "refreshed":
                page.reload(wait_until="domcontentloaded")
            for label, expected in (("这批货的共同直接成本", cost),
                                    ("普通纳税的基础进口关税", duty), ("申请本项优惠另需的费用", fee)):
                expect(report.locator("tr").filter(has_text=label).locator("td")).to_have_text(text_for(expected))
            outcome = report.locator("[data-quote-outcome]").last
            expect(outcome).to_be_visible()
            expect(outcome.locator("dd")).to_have_text(retained(duty, fee, cost))
            data[stage + "Report"] = outcome.inner_text()
        outcome.scroll_into_view_if_needed()
        page.screenshot(path=prefix.with_name(prefix.name + "-报告.png"))
        expect(common["main_value"](page, 7, COST)).to_have_value(cost)
        page.reload(wait_until="domcontentloaded")
        assert parse_qs(urlsplit(page.url).query).get("order") == [oid], (page.url, target)
        inspect_quote(page, target, "returned", duty, fee, cost, auto)

    try:
        reveal_quote_field(first, COST).press("Tab")
        if case == "quote-different-orders":
            url2 = quote["prepare_order"](two, base, "进口越南咖啡豆，在海南加工烘焙，成品卖到广东。")
            assert parse_qs(urlsplit(url2).query)["order"] != [oid], (url, url2)
            data["secondOrderUrl"] = url2
            set_value(first, DUTY, "27000")
            set_value(two, FEE, "666")
            set_value(two, COST, "440000")
            set_value(first, COST, "410000")
            for page in (first, two):
                page.reload(wait_until="domcontentloaded")
            inspect_quote(first, url, "first", "27000", "1000", "410000", {FEE})
            inspect_quote(two, url2, "second", "36000", "666", "440000", {DUTY})
            report_and_back(first, url, "27000", "1000", "410000", {FEE})
            return

        two.goto(url, wait_until="domcontentloaded")
        expect(field(two, DUTY)).to_have_value("36000")
        expect(field(two, FEE)).to_have_value("1000")
        duty, fee, auto = "", "5000", {FEE}
        if case == "quote-cleared-duty":
            set_value(first, DUTY, "")
        elif case == "quote-clear-fee":
            set_value(first, FEE, "")
            duty, fee, auto = "24000", "", {DUTY}
        elif case == "quote-manual-equal":
            # Only the source changes. Continue with a new estimate to detect a lost manual marker.
            editor = reveal_quote_field(first, DUTY)
            editor.fill("")
            editor.press_sequentially("36000")
            editor.press("Tab")
            duty = "36000"
        elif case == "quote-dual-manual":
            editor = reveal_quote_field(first, FEE)
            editor.fill("")
            editor.press_sequentially("1000")
            editor.press("Tab")
            set_value(two, DUTY, "27000")
            duty, fee, auto = "27000", "1000", set()
        elif case == "quote-auto-sources":
            quote["edit_sources"](first, "8", "5000")
            reveal_quote_field(first, "extra").press("Tab")
            duty, fee, auto = "24000", "5000", {DUTY, FEE}
        data["afterFirst"] = state(first, url)
        set_value(two, COST, "410000")
        if case != "quote-auto-sources":
            quote["edit_sources"](two, "8", "5000")
            reveal_quote_field(two, "extra").press("Tab")
        inspect_quote(two, url, "afterOtherTab", duty, fee, "410000", auto)
        assert (data["afterOtherTab"]["rate"], data["afterOtherTab"]["extra"]) == ("8", "5000"), data
        reveal_quote_field(two, "rate")
        expect(field(two, "rate")).to_have_value("8")
        expect(field(two, "extra")).to_have_value("5000")
        expect(two.locator('[data-readback="extra"]')).to_have_text("合 0.5 万元")
        data["sourceScreen"] = {"rate": field(two, "rate").input_value(),
                                "extra": field(two, "extra").input_value()}
        reveal_quote_field(two, DUTY).scroll_into_view_if_needed()
        two.screenshot(path=prefix.with_name(prefix.name + "-报价.png"))
        report_and_back(two, url, duty, fee, "410000", auto)
    finally:
        two.close()
