"""路线页改税率后按住助手两帧，松开一次即可提问。仅使用本机白名单和虚构单。"""
import argparse
from pathlib import Path
import runpy

from playwright.sync_api import expect

import intake_browser as intake
from route_step_ui import reveal_route_field

suite = runpy.run_path(str(Path(intake.__file__).with_name("test-open-route-rate-boundaries-browser.py")))
CASE = "清空试算后单击助手"


def exercise(main, data, prefix):
    oid, url = suite["start"](main)
    data["订单"] = oid
    with main.context.new_page() as route:
        suite["open_route"](route, url, data)
        reveal_route_field(route, "tariffRate").fill("")
        suite["inspect"](route, data, prefix, "人工试算", oid, "")
        suite["changed"](main, route, "8")
        before = data["改后原单"] = suite["record"](main, oid)
        assert before["rate"] == "8" and before["duty"] == "24000", before
        expect(route.locator("#rate-hint")).to_contain_text("8%")
        suite["inspect"](route, data, prefix, "原单改后", oid, "")

        button = route.locator("[data-companion-toggle]")
        panel = route.locator("#companion-panel")
        expect(panel).to_be_hidden()
        expect(button).to_be_visible()
        expect(route.locator("#tariffRate")).to_be_focused()
        box = data["按下前"] = button.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        route.mouse.move(x, y)
        route.mouse.down()
        try:
            # 失焦产生的 change 会在下一帧更新提示。固定指针，给页面两帧再释放。
            data["按住时"] = button.evaluate("""(el, [x,y]) => new Promise(resolve =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve({
                top:el.getBoundingClientRect().top,
                hit:el.contains(document.elementFromPoint(x,y))
              }))))""", [x, y])
        finally:
            route.mouse.up()
        intake.shot(route, prefix, "单次松开")
        assert data["按住时"]["hit"], data["按住时"]
        expect(button).to_have_attribute("aria-expanded", "true")
        question = panel.locator("#companion-question")
        expect(question).to_be_visible()
        expect(question).to_be_editable()
        suite["ask"](route, data, prefix, "原单改后助手", "内地进口税率")
        answer = data["原单改后助手"]["text"]
        assert all(t in answer for t in ("8%", "试算", "重新填写")), answer
        assert suite["record"](route, oid) == before


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    if args.proof_dir.exists():
        parser.error("使用全新的证据目录")
    intake.CASES[CASE] = exercise
    intake.run_suite(intake.quote["isolated_page"], args.widths, [CASE], args.proof_dir, intake.BASE)
