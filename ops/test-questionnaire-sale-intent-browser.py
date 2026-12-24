"""两标签都停在内销价问卷时，区分用户没动价格、明确重报，以及切换口径。"""
import argparse
from functools import partial
from pathlib import Path
import runpy

from playwright.sync_api import expect

import intake_browser as intake


shared = runpy.run_path(str(Path(__file__).with_name("test-cross-tab-agreed-sale-browser.py")))
step = runpy.run_path(str(Path(__file__).with_name("test-cross-tab-filing-browser.py")))["step"]


def exercise(page, data, prefix, action):
    q = intake.quote
    q["prepare_order"](page, intake.BASE)
    oid = data["order"] = intake.dest["order_id"](page.url)
    read = lambda: shared["snapshot"](page, oid)
    step(page, 4)
    with page.context.new_page() as other:
        other.on("pageerror", lambda e: data["errors"].append(str(e)))
        other.goto(intake.BASE + "?order=" + oid, wait_until="domcontentloaded")
        price = q["field"](other, "sale")
        expect(price).to_have_value("500000")
        expect(other.locator("[data-sale-basis]")).to_have_value("agreed")
        first = q["field"](page, "sale")
        first.fill("360000")
        first.press("Tab")
        data["afterFirst"] = read()
        assert data["afterFirst"]["sale"] == data["afterFirst"]["deskSale"] == "360000", data["afterFirst"]
        if action == "reenter":
            # 屏幕原来显示 500000，这次用户重输“50万”，与其原屏等值，却是对新成交价的主动更正。
            price.fill("50万")
            price.press("Tab")
            wanted = ("500000", "500000", "agreed")
        elif action == "target":
            other.locator("[data-sale-basis]").select_option("target")
            price.fill("470000")
            price.press("Tab")
            wanted = ("470000", "360000", "target")
        else:
            # 不动价格，直接离开售价页。仅翻页不应把屏幕旧值送回订单。
            step(other, 7)
            wanted = ("360000", "360000", "agreed")
        data["afterSecond"] = read()
        if action == "leave":
            shared["capture"](other, prefix, "直接翻页后报价", "[data-quote-summary]")
        else:
            shared["capture"](other, prefix, "问卷明确重报或切换", "[data-sale-basis]")
        other.reload(wait_until="domcontentloaded")
        step(other, 4)
        data["afterReload"] = read()
        data["fieldAfterReload"] = price.input_value()
        data["basisAfterReload"] = other.locator("[data-sale-basis]").input_value()
        shared["capture"](other, prefix, "同号重新打开售价", "[data-sale-basis]")
        for label in ("afterSecond", "afterReload"):
            record = data[label]
            assert (record["sale"], str(record["deskSale"]), record["saleBasis"]) == wanted, (label, record, wanted)
        assert (data["fieldAfterReload"], data["basisAfterReload"]) == (wanted[0], wanted[2])
        if action == "target":
            other.locator("[data-sale-basis]").select_option("agreed")
            expect(price).to_have_value("360000")
            assert read()["sale"] == str(read()["deskSale"]) == "360000"
            other.locator("[data-sale-basis]").select_option("target")
            expect(price).to_have_value("470000")
            data["targetRestored"] = read()
            assert data["targetRestored"]["sale"] == "470000" and str(data["targetRestored"]["deskSale"]) == "360000"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    cases = {"旧售价页只翻页": "leave", "旧售价页明确重报50万": "reenter", "旧售价页改目标价再切回": "target"}
    intake.CASES.update({name: partial(exercise, action=action) for name, action in cases.items()})
    intake.run_suite(intake.quote["isolated_page"], args.widths, list(cases), args.proof_dir, intake.BASE)
