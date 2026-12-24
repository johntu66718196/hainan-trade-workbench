"""实际在同一虚构单的专业台下拉框改答，然后回到问卷明确改回，核对重进和报告。"""
import argparse
from functools import partial
from pathlib import Path
import runpy

from playwright.sync_api import expect

from condition_step_ui import reveal_condition
import intake_browser as intake


previous = runpy.run_path(str(Path(__file__).with_name("test-cross-tab-filing-browser.py")))


def run_case(page, data, prefix, via_assistant=False):
    oid = data["order"] = previous["start"](page)
    read = lambda: previous["read_filing"](page, oid, [oid])
    data["starting"] = read()
    assert data["starting"]["filing"] == data["starting"]["deskFiling"] == "yes"
    # 专业台和问卷两个标签都指向刚建的编号。问卷留在条件页，避开切换页时额外的保存。
    previous["step"](page, 6)
    if via_assistant:
        reveal_condition(page, "filing")
        page.locator('[data-condition-row="filing"] h3').click()
    with page.context.new_page() as desk:
        desk.on("pageerror", lambda e: data["errors"].append(str(e)))
        url = page.evaluate("id=>HainanOrderNavigation.deskUrl('calc',id)", oid)
        desk.goto(url, wait_until="domcontentloaded")
        field = desk.locator('select[data-bind="checks.filing"]')
        expect(field).to_have_value("yes")
        if not field.is_visible():
            desk.get_by_role("button", name="查看左侧表单").click()
        expect(field).to_be_visible()
        field.select_option("no")
        expect(field).to_have_value("no")
        data["deskEdit"] = read()
        assert data["deskEdit"]["deskFiling"] == "no" and data["deskEdit"]["confirmation"] is None, data["deskEdit"]
        field.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        intake.shot(desk, prefix, "专业台下拉框改为未备案")
    if via_assistant:
        expect(previous["answer"](page, "yes")).to_have_attribute("aria-pressed", "true")
        data["atConditions"] = read()
        data["reply"] = intake.export_checks["ask"](page, "已备案", prefix, "原问卷助手主动重答")
        assert "已记下" in data["reply"]["text"] or "自述记录" in data["reply"]["text"], data["reply"]
    else:
        page.reload(wait_until="domcontentloaded")
        expect(previous["answer"](page, "no")).to_have_attribute("aria-pressed", "true")
        data["atConditions"] = read()
        reveal_condition(page, "filing")
        previous["answer"](page, "yes").click()
    selected = lambda: page.locator('[data-condition="filing"][aria-pressed="true"]').get_attribute("data-answer")
    data["immediate"] = {"selected": selected(), "store": read()}
    reveal_condition(page, "filing")
    previous["capture"](page, prefix, '[data-condition-row="filing"]', "问卷主动重答已备案")
    page.reload(wait_until="domcontentloaded")
    reveal_condition(page, "filing")
    expect(page.locator('[data-condition-row="filing"]')).to_be_visible()
    data["refreshed"] = {"selected": selected(), "store": read()}
    previous["capture"](page, prefix, '[data-condition-row="filing"]', "同号刷新")
    intake.quote["fee"]["next_step"](page, 7)
    intake.quote["fee"]["next_step"](page, 8)
    data["report"] = previous["capture"](page, prefix, "#quickConclDoc .concl-verdict", "同号报告")
    data["reportStore"] = read()
    assert intake.dest["order_id"](page.url) == oid
    for key in ("immediate", "refreshed"):
        r = data[key]
        assert (r["selected"], r["store"]["filing"], r["store"]["deskFiling"]) == ("yes", "yes", "yes"), r
    assert "整批多赚 35,000 元" in data["report"], data["report"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(1440, 390), nargs="+", default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    cases = {"助手在原页重答": partial(run_case, via_assistant=True), "重进条件页再改答": run_case}
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    args = parser.parse_args()
    intake.CASES.update(cases)
    intake.run_suite(intake.quote["isolated_page"], args.widths, args.cases, args.proof_dir, intake.BASE)
