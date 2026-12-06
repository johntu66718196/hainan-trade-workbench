"""首页案例选择：把每个示例从首页走到参考结论，逐页检查数已带入、没有空栏，结论与示例自带的核算一致。

    python ops/test-example-cases.py --url http://127.0.0.1:8765/ [--proof-dir 截图目录] [--only 示例编号]
不花模型额度：公开资料查证的请求在测试里直接返回“暂不可用”。
"""
import argparse
import json
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from example_picker_ui import choose_case, open_picker

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((ROOT / "industry-cases.json").read_text("utf-8"))["cases"]
FIELDS = {"legal": "legal", "industry": "industry", "filing": "filingStatus", "process": "process",
          "exceptions": "exceptions", "regime": "regime"}
# 这几栏示例不带：海南自产货物的供应商（第 4 页，只有买了海南自产货物才填）；
# 结论页里“三条路对比”“按一年算”的试算小工具（名字以 routes 开头，不保存，完整的在路线比较页，下面单独检查）。
OPTIONAL = ("supplierField", "routes", "question-field")
EMPTY = """() => [...document.querySelectorAll('#work input, #work select, #work textarea')]
  .filter(e => e.type !== 'range' && e.type !== 'hidden' && !String(e.value).trim())
  .map(e => e.dataset.value || e.dataset.public || e.dataset.supplier || Object.keys(e.dataset)[0] || e.id || e.name || e.type)"""


def figure(value):
    text = f"{abs(Decimal(str(value))):,.2f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


def fresh(browser, base, errors, mobile):
    """每个示例用一个全新的浏览器环境，互不带数。公开资料查证的请求直接返回“暂不可用”。"""
    context = browser.new_context(viewport={"width": 390 if mobile else 1440, "height": 844 if mobile else 900}, locale="zh-CN", reduced_motion="reduce", is_mobile=mobile, has_touch=mobile)
    page = context.new_page()
    skip=page.locator("#opening-skip")
    page.add_locator_handler(skip,lambda:skip.click())
    page.set_default_timeout(20000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    for path in ("**/api/draft", "**/api/research", "**/api/assist", "**/api/assistant/turn", "**/api/company*", "**/api/filing*"):
        page.route(path, lambda r: r.fulfill(status=503, json={"error": "离线验收"}))
    page.goto(base, wait_until="domcontentloaded")
    return context, page


def walk(page, case, proof):
    choose_case(page, case)
    expect(page.locator("#story")).to_have_value("模拟询单｜" + case["story"])
    expect(page.locator(".role-picker-status")).to_contain_text("已填入案例数据")
    page.locator("#controls").get_by_role("button", name="先算走海南能多赚多少").click()
    for step in range(1, 9):
        expect(page.locator("body")).to_have_attribute("data-page", str(step), timeout=30000)
        for summary in page.locator("#work details:not([open]) > summary").all():
            if summary.is_visible():
                summary.click()
        empty = [name for name in page.evaluate(EMPTY) if not name.startswith(OPTIONAL)]
        assert not empty, (case["id"], step, empty)
        if step == 1:
            expect(page.locator('[data-public="company"]')).to_have_value(case["company"])
        if step in (2, 3, 4):
            key = ("imported", "domestic", "sale")[step - 2]
            expect(page.locator(f'[data-value="{key}"]').first).to_have_value(figure(case["quotes"][key]["value"]).replace(",", ""))
            if key=="domestic":
                expect(page.locator("[data-role-cue]")).to_contain_text(case["quotes"][key]["label"])
        if step==5:
            imported,domestic,sale=[Decimal(str(case["quotes"][k]["value"])) for k in ("imported","domestic","sale")]
            exact=(sale-imported-domestic)*100/(imported+domestic)
            rate=exact.quantize(Decimal(".01"),rounding=ROUND_HALF_UP)
            # The displayed precision must not change the result near the statutory threshold.
            if rate==30 and exact<30:
                label="略低于 30%"
            elif rate==30 and exact>30:
                label="略高于 30%"
            else:
                label=f"{rate:f}".rstrip("0").rstrip(".")+"%"
            expect(page.locator("#work .report-metrics dd").first).to_have_text(label)
        if step == 6:
            for name, answer in case["answers"].items():
                expect(page.locator(f'button[data-condition="{name}"][data-answer="{answer}"]')).to_have_attribute("aria-pressed", "true")
        if step == 7:
            cost = case["cost"]
            expect(page.locator("[data-compare-mode]")).to_have_value(cost["mode"])
            for key in ("rate", "paid", "extra", "baseline"):
                if key in cost:
                    expect(page.locator(f'[data-value="{key}"]').first).to_have_value(figure(cost[key]).replace(",", ""))
        if step < 8:
            page.locator('button[data-action="next"]:visible').first.click()
    verdict = page.locator("#quickConclDoc .concl-verdict")
    expect(verdict).to_be_visible(timeout=20000)
    text = verdict.inner_text()
    # 示例数算出来的结论只算试算，不显示正式通过。
    assert "模拟询单" in text, (case["id"], text)
    assert verdict.get_attribute("data-tone") != "ok", (case["id"], "示例不显示正式通过")
    check = case.get("check")
    if check:
        if check["status"] == "可享惠":
            net = Decimal(check["net"])
            assert ("多赚 " if net >= 0 else "少赚 ") + figure(net) + " 元" in text, (case["id"], text)
        elif check["status"] == "不能享惠":
            assert "少赚 " + figure(check["net"]) + " 元" in text, (case["id"], text)
            assert "不适用" in text or "未达到" in text or "不到" in text or "低于" in text, (case["id"], text)
        else:
            assert "待核" in text or "核对" in text or "不确定" in text, (case["id"], text)
    if proof:
        page.screenshot(path=proof / f"{case['id']}-结论.png", full_page=True)
    return text.replace("\n", " ")


def inspect_picker(page, proof, mobile):
    trigger = page.locator("#role-select")
    panel = open_picker(page)
    expect(panel.get_by_role("group")).to_have_count(len({case["group"] for case in CASES}))
    expect(panel.locator("button[data-role-case]")).to_have_count(len(CASES))
    for case in CASES:
        item = panel.locator(f'button[data-role-case="{case["id"]}"]')
        expect(item.locator("strong")).to_have_text(case["role"])
        expect(item.locator("span")).to_have_text(case["shows"])
    box = panel.bounding_box()
    assert box and box["x"] >= 0 and box["x"] + box["width"] <= page.viewport_size["width"] + 1
    assert box["height"] < page.viewport_size["height"]
    assert panel.evaluate("(e) => e.scrollHeight > e.clientHeight"), "list should scroll within the panel"
    if proof:
        page.screenshot(path=proof / ("手机-展开选择.png" if mobile else "桌面-展开选择.png"))
    page.keyboard.press("End")
    expect(panel.locator("button").last).to_be_focused()
    page.keyboard.press("Escape")
    expect(panel).to_be_hidden()
    expect(trigger).to_be_focused()
    for case in CASES[:3]:
        choose_case(page, case)
    if mobile:
        box = page.locator("#story").bounding_box()
        assert box and box["y"] >= 0 and box["y"] + box["height"] <= page.viewport_size["height"], box
    if proof:
        page.screenshot(path=proof / ("手机-选后回填.png" if mobile else "桌面-选后回填.png"))


def check_route(page, case):
    choose_case(page, case)
    page.locator("#controls").get_by_role("button", name="先算走海南能多赚多少").click()
    expect(page.locator("body")).to_have_attribute("data-page","1")
    expect(page.locator('[data-public="company"]')).to_have_value(case["company"])
    page.get_by_role("link", name="路线比较", exact=True).click()
    page.wait_for_url("**/routes.html?order=*", timeout=30000)
    for key in ("imported", "domestic", "sale"):
        assert Decimal(page.locator("#" + key).input_value()) == Decimal(str(case["quotes"][key]["value"])), (case["id"], key)
    rate = Decimal(page.locator("#tariffRate").input_value())
    cost = case["cost"]
    expected = Decimal(str(cost["rate"])) if "rate" in cost else Decimal(str(cost["paid"])) * 100 / Decimal(str(case["quotes"]["imported"]["value"]))
    assert abs(expected - rate) < Decimal(".001"), (case["id"], rate, expected)
    if cost["mode"] == "mainland":
        assert Decimal(page.locator("#extraPerBatch").input_value()) == Decimal(str(cost["extra"]))
    for key in ("oneOff", "batches", "days", "fundRate", "vatRate"):
        assert page.locator("#" + key).input_value().strip(), (case["id"], key)
    return {"rate":str(rate), "mode":cost["mode"]}


def check_restore(page, base):
    case = CASES[8]
    choose_case(page, case)
    page.route("**/industry-cases.json", lambda r: (page.wait_for_timeout(500), r.continue_()), times=1)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#story")).to_have_value("模拟询单｜" + case["story"])
    expect(page.locator("#role-select")).to_have_attribute("aria-expanded", "false")
    page.locator("#story").press("Enter")
    expect(page.locator('[data-public="company"]')).to_have_value(case["company"], timeout=15000)
    revised="模拟企业 · 修改后的生产方"
    page.locator('[data-public="company"]').fill(revised)
    page.locator('[data-public="company"]').press("Tab")
    page.locator('button[data-action="next"]:visible').first.click()
    expect(page.locator('[data-value="imported"]').first).to_have_value(str(case["quotes"]["imported"]["value"]))
    page.locator('#progress [data-step="0"]').click()
    expect(page.locator("#story")).to_have_value("模拟询单｜" + case["story"])
    page.reload(wait_until="domcontentloaded")
    page.locator("#controls").get_by_role("button", name="先算走海南能多赚多少").click()
    expect(page.locator('[data-public="company"]')).to_have_value(revised)


def check_restored_case_description(page):
    case = next(c for c in CASES if c["id"] == "practice-p1")
    page.locator("#story").fill("模拟询单｜" + case["story"])
    page.reload(wait_until="domcontentloaded")
    page.locator("#controls").get_by_role("button", name="先算走海南能多赚多少").click()
    expect(page.locator('[data-public="company"]')).to_have_value(case["company"])
    page.locator('#controls [data-action="next"]').click()
    expect(page.locator('[data-value="imported"]').first).to_have_value(str(case["quotes"]["imported"]["value"]))


def check_own_draft(page):
    story = "进口越南腰果，在海南烘烤调味成坚果零食，再卖到河南"
    page.locator("#story").fill(story)
    choose_case(page, CASES[0])
    previous = page.get_by_role("link", name="回到刚才填写的业务")
    expect(previous).to_be_visible()
    previous.click()
    expect(page.locator("#story")).to_have_value(story)
    choose_case(page, CASES[0])
    page.get_by_role("link", name="我的测算", exact=True).click()
    page.locator("#orderSearch").fill("越南腰果")
    saved = page.locator("#orderItems .orderrow").filter(has_text=story)
    expect(saved).to_have_count(1)
    saved.click()
    expect(page.locator("#story")).to_have_value(story)
    choose_case(page, CASES[0])
    page.locator("#story").fill("进口泰国芒果，在海南制成果干，再运到昆明交货")
    page.locator('#controls [data-action="next"]').click()
    expect(page.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
    page.locator('button[data-action="next"]:visible').first.click()
    expect(page.locator('[data-value="imported"]').first).to_have_value("")


def run(base, proof, only, suite):
    cases = [c for c in CASES if only is None or c["id"] == only]
    assert cases, "案例编号不存在"
    mobile = suite == "mobile"
    result = {"suite":suite, "url":base, "cases":[], "extra":[]}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        errors = []
        context, page = fresh(browser, base, errors, mobile)
        try:
            inspect_picker(page, proof, mobile)
            result["extra"].append(f"{len({case['group'] for case in CASES})}组{len(CASES)}题清单、快速连续换例、键盘与小屏边界通过")
        finally:
            context.close()

        for case in cases:
            context, page = fresh(browser, base, errors, mobile)
            try:
                details = walk(page, case, proof if case == cases[0] else None)
                if mobile:
                    page.locator('#progress [data-step="0"]').click()
                    details={"report":details,"route":check_route(page,case)}
                print(case["id"], details, flush=True)
                result["cases"].append({"id":case["id"],"result":details})
            finally:
                context.close()
        if not mobile:
            for check in (lambda p: check_restore(p, base), check_restored_case_description, check_own_draft):
                context, page = fresh(browser, base, errors, False)
                try:
                    check(page)
                finally:
                    context.close()
            result["extra"].append("真实草稿可找回、手工修改业务后没有继承案例金额、刷新与返回首页通过")
        else:
            result["extra"].append("手机逐例核对进口料件、境内采购、内销价、税率和费用")
        assert not errors, errors
        browser.close()
    if proof:
        (proof / "验收.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print("PASS", suite, len(cases), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--only")
    parser.add_argument("--suite", choices=("desktop","mobile","both"), default="both")
    args = parser.parse_args()
    for suite in (("desktop","mobile") if args.suite == "both" else (args.suite,)):
        proof = args.proof_dir
        if proof:
            if args.suite == "both":
                proof = proof / suite
            proof.mkdir(parents=True, exist_ok=True)
        run(args.url, proof, args.only, suite)
