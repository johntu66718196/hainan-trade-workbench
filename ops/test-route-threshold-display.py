"""人民币分、元边界的路线读数、图表可访问标签与原始输入。无实际请求。"""
import argparse
import json
from datetime import datetime
from pathlib import Path
import runpy

from playwright.sync_api import expect, sync_playwright
from isolated_browser_cleanup import close_isolated_context
from route_step_ui import reveal_route_field

helper = runpy.run_path(str(Path(__file__).with_name("test-companion-edit-review.py")))
qa = helper["qa"]
CASES = (
    ("2599999", "259.9999", "29.99995%", False),
    ("2599999.99", "259.999999", "29.9999995%", False),
    ("2600000", "260", "30%", True),
    ("2600000.01", "260.000001", "30.0000005%", True),
    ("2600001", "260.0001", "30.00005%", True),
)


def exercise(page, folder, data):
    qa["COMMON"]["new_order"](page, qa["BASE"], qa["STORY_A"])
    for key, value in (("imported", "1000000"), ("domestic", "1000000"), ("tariffRate", "20")):
        reveal_route_field(page, key).fill(value)
    for sale, wan, rate, passed in CASES:
        amount = reveal_route_field(page, "sale")
        amount.fill(sale)
        amount.press("Tab")
        read = page.locator("#reading-sale")
        text = page.locator("#line .now")
        chart = page.locator("#line [data-pass]")
        expect(read).to_have_text(f"合 {wan} 万元")
        expect(text).to_have_text(rate)
        expect(chart).to_have_attribute("aria-label", f"增值率 {rate}，门槛 30%")
        expect(chart).to_have_attribute("data-pass", str(passed).lower())
        expect(amount).to_have_value(sale)
        if not passed:
            gap = "0.01" if sale.endswith(".99") else "1"
            expect(page.locator("#line")).to_contain_text(f"还差 {gap} 元")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        data["records"].append(dict(sale=sale, reading=read.inner_text(), ratio=text.inner_text(),
                                    chart=chart.get_attribute("aria-label"), passed=passed))
        for key, el in (("金额", read), ("比例", text)):
            el.scroll_into_view_if_needed()
            page.screenshot(path=folder/f"{sale}-{key}.png", animations="disabled")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    dest = args.proof_dir / datetime.now().strftime("threshold-%Y%m%d-%H%M%S%f")
    print(dest, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in args.widths:
                folder = dest / str(width)
                folder.mkdir(parents=True)
                data = dict(width=width, records=[], errors=[], passed=False)
                page = qa["QUOTE"]["isolated_page"](browser, width, qa["BASE"], data["errors"])
                page.context.route("**/*", helper["local"])
                page.set_default_timeout(6500)
                try:
                    exercise(page, folder, data)
                    data["passed"] = True
                except Exception:
                    page.screenshot(path=folder/"failure.png")
                    raise
                finally:
                    close_isolated_context(page.context, data["errors"])
                    data["passed"] = data["passed"] and not data["errors"]
                    (folder/"checks.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
                assert data["passed"], data["errors"]
                print(width, len(data["records"]), "passed", flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
