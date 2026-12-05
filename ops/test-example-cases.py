"""首页示例下拉框：把每个示例从首页走到参考结论，逐页检查数已带入、没有空栏，结论与示例自带的核算一致。

    python ops/test-example-cases.py --url http://127.0.0.1:8765/ [--proof-dir 截图目录] [--only 示例编号]
不花模型额度：公开资料查证的请求在测试里直接返回“暂不可用”。
"""
import argparse
import json
from decimal import Decimal
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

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


def fresh(browser, base, errors):
    """每个示例用一个全新的浏览器环境，互不带数。公开资料查证的请求直接返回“暂不可用”。"""
    context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN", reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(20000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    for path in ("**/api/draft", "**/api/research", "**/api/assist", "**/api/assistant/turn", "**/api/company*", "**/api/filing*"):
        page.route(path, lambda r: r.fulfill(status=503, json={"error": "离线验收"}))
    page.goto(base, wait_until="domcontentloaded")
    return context, page


def walk(page, case, proof):
    select = page.locator("#role-select")
    select.select_option(case["id"])
    expect(page.locator("#story")).to_have_value("模拟询单｜" + case["story"])
    expect(page.locator(".role-picker-status")).to_contain_text("每一页的数都已带入")
    page.locator('#controls [data-action="next"]').click()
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
    return text.replace("\n", " ")[:110]


def run(base, proof, only):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        errors = []
        context, page = fresh(browser, base, errors)

        # 下拉框：八个分组，二十个示例，每项写明名称和看点。
        groups = page.locator("#role-select optgroup")
        expect(groups).to_have_count(8)
        expect(page.locator("#role-select optgroup option")).to_have_count(len(CASES))
        expect(page.locator('label[for="role-select"]')).to_have_text("示例和练习题")
        for case in CASES:
            expect(page.locator(f'#role-select option[value="{case["id"]}"]')).to_have_text(case["role"] + " · " + case["shows"])
        if proof:
            page.locator("#role-select").scroll_into_view_if_needed()
            page.screenshot(path=proof / "首页-下拉框.png")

        # 输入框里已有自己写的描述时，换成示例要先问一句。
        page.locator("#story").fill("进口越南腰果，在海南烘烤调味成坚果零食，再卖到河南")
        page.locator("#role-select").select_option(CASES[0]["id"])
        expect(page.locator(".role-picker-status")).to_contain_text("要换成这个示例吗")
        page.get_by_role("button", name="保留当前描述").click()
        expect(page.locator("#story")).to_have_value("进口越南腰果，在海南烘烤调味成坚果零食，再卖到河南")
        expect(page.locator("#role-select")).to_have_value("")
        # 弹出确认时焦点留在下拉框上，用方向键可以接着换。
        page.locator("#role-select").select_option(CASES[1]["id"])
        expect(page.locator("#role-select")).to_be_focused()
        context.close()

        for case in CASES:
            if only and case["id"] != only:
                continue
            context, page = fresh(browser, base, errors)
            print(case["id"], "|", walk(page, case, proof))
            context.close()

        # 自己写的描述不受示例影响：没说卖到哪里，销售去向仍然空着等用户回答，金额也不带。
        context, page = fresh(browser, base, errors)
        page.locator("#story").fill("进口越南腰果，在海南烘烤调味成坚果零食")
        page.locator('#controls [data-action="next"]').click()
        expect(page.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
        own = page.evaluate("JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'))")
        assert own["flow"] == "" and not own["imported"] and not own["exampleKeys"] and not own["exampleDone"], own
        context.close()

        # 示例清单还没载入就按了开始（刷新后马上回车）：清单到了以后，整套数照样补上。
        context, page = fresh(browser, base, errors)
        slow = CASES[8]
        page.locator("#role-select").select_option(slow["id"])
        page.wait_for_timeout(600)
        page.route("**/industry-cases.json", lambda r: (page.wait_for_timeout(2500), r.continue_()))
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#story")).to_have_value("模拟询单｜" + slow["story"])
        page.locator("#story").press("Enter")
        expect(page.locator("body")).to_have_attribute("data-page", "1", timeout=30000)
        expect(page.locator('[data-public="company"]')).to_have_value(slow["company"], timeout=15000)
        page.locator('button[data-action="next"]:visible').first.click()
        expect(page.locator('[data-value="imported"]').first).to_have_value(figure(slow["quotes"]["imported"]["value"]).replace(",", ""))
        context.close()

        # 从示例直接去路线比较：各栏也都有数。
        first = next(c for c in CASES if c.get("check", {}).get("status") == "可享惠")
        context, page = fresh(browser, base, errors)
        page.locator("#role-select").select_option(first["id"])
        page.locator('#controls [data-action="routes"]').click()
        page.wait_for_url("**/routes.html?order=*", timeout=30000)
        for key in ("imported", "domestic", "sale", "tariffRate", "extraPerBatch", "oneOff", "batches", "days", "fundRate", "vatRate"):
            assert page.locator("#" + key).input_value().strip(), ("路线比较", key)
        expect(page.locator("#imported")).to_have_value(figure(first["quotes"]["imported"]["value"]).replace(",", ""))
        expect(page.locator("#tariffRate")).to_have_value(str(first["cost"]["rate"]))
        if proof:
            page.screenshot(path=proof / "路线比较.png", full_page=True)
        assert not errors, errors
        browser.close()
    print("PASS 首页下拉框 20 个示例：每个都从首页走到结论，逐页有数，结论与核算一致；路线比较各栏有数")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765/")
    parser.add_argument("--proof-dir", type=Path)
    parser.add_argument("--only")
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    run(args.url, args.proof_dir, args.only)
