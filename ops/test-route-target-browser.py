"""在两个隔离的本机浏览器中验证路线链接始终对应指定的测算。"""
import argparse
import runpy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from route_step_ui import reveal_route_field, route_example

helpers = runpy.run_path(str(Path(__file__).with_name("test-route-handoff-browser.py")))
COFFEE = "进口巴西咖啡豆，在海南烘焙成咖啡粉，再卖到浙江"
BEEF = "进口澳大利亚冻牛肉，在海南腌制烘烤成牛肉干，再卖到广东"


def isolated_page(browser, size, base, errors):
    context = browser.new_context(viewport={"width": size, "height": 844}, locale="zh-CN",
                                  has_touch=size < 600, reduced_motion="reduce", service_workers="block")
    helpers["isolate"](context, base)
    context.route_web_socket("**/*", lambda route: route.close())
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    return page


def make_order(page, base, story, amount):
    url = helpers["new_order"](page, base, story)
    reveal_route_field(page, "imported").fill(amount)
    helpers["submit"](page)
    expect(helpers["main_value"](page, 2, "imported")).to_have_value(amount)
    return url


def state(page):
    # 只读取隔离浏览器的订单簿、测算进度、路线草稿与助手活动编号。
    return page.evaluate("""() => [localStorage, sessionStorage].map(store =>
      Object.fromEntries(Object.keys(store).filter(key =>
        /^(?:hainan_trade_desk_v|hainan-trade-voyage-|hainan-route-)/.test(key)
        || key === 'hainan-tariff-companion-v1.active').map(key => [key, store.getItem(key)])))""")


def order_id(url):
    return parse_qs(urlsplit(url).query)["order"][0]


def missing_order(page, proof, size, label):
    field = page.locator("#imported")
    if field.is_visible() and field.input_value() == "301234":
        if proof:
            page.screenshot(path=proof / f"{size}-修前显示其他订单.png")
        raise AssertionError("本机没有链接指定的牛肉单，却显示咖啡单进口金额 301234 元")
    expect(page.locator("#missing-order")).to_be_visible()
    expect(page.locator("#missing-order").get_by_role("heading")).to_contain_text("找不到这笔测算")
    expect(page.locator("[data-route-check]")).to_be_hidden()
    expect(page.locator("[data-companion-toggle]")).to_be_hidden()
    expect(field).to_be_hidden()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "缺失提示横向溢出"
    if proof and label:
        page.screenshot(path=proof / f"{size}-{label}.png")


def run(browser, base, size, proof):
    errors = []
    a, b, empty = (isolated_page(browser, size, base, errors) for _ in range(3))
    try:
        a_url = make_order(a, base, COFFEE, "301234")
        b_url = make_order(b, base, BEEF, "443322")
        assert a_url != b_url
        saved_a, saved_b = state(a), state(b)
        a.goto(b_url, wait_until="load")
        missing_order(a, proof, size, "旧链接提示")
        assert state(a) == saved_a and state(b) == saved_b, "访问错误链接改变了本地业务数据"
        a.reload(wait_until="load")
        missing_order(a, proof, size, "")
        assert state(a) == saved_a and state(b) == saved_b
        a.go_back(wait_until="load")
        expect(a.locator('[data-value="imported"]')).to_have_value("301234")

        a.go_forward(wait_until="load")
        missing_order(a, proof, size, "")
        a.locator("#missing-order").get_by_role("link", name="选择本机已保存的测算").click()
        a.wait_for_url("**/desk.html?order=#orders")
        expect(a.locator("#place")).to_have_text("选择一笔测算")
        expect(a.locator(f'#page [data-order="{order_id(a_url)}"]')).to_be_visible()
        expect(a.locator(f'#page [data-order="{order_id(b_url)}"]')).to_have_count(0)
        assert helpers["order_values"](a, a_url, ["imported"]) == ["301234"]

        bare = base.rstrip("/") + "/routes.html"
        # 空参数仍是明确指定的链接，不能退回咖啡单。
        a.goto(bare + "?order=", wait_until="load")
        missing_order(a, proof, size, "")
        a.goto(a_url, wait_until="load")
        expect(a.locator("#imported")).to_have_value("301234")
        b.goto(b_url, wait_until="load")
        expect(b.locator("#imported")).to_have_value("443322")
        a.goto(bare, wait_until="load")
        expect(a.locator("#imported")).to_have_value("301234")
        assert order_id(a.locator("#resume-journey").get_attribute("href")) == order_id(a_url)
        route_example(a, "clove")
        expect(a.locator("#imported")).to_have_value("400000")
        expect(a.locator("[data-route-check]")).to_be_hidden()
        route_example(a, "own")
        expect(a.locator("#imported")).to_have_value("301234")
        assert helpers["order_values"](a, a_url, ["imported"]) == ["301234"]
        assert helpers["order_values"](b, b_url, ["imported"]) == ["443322"]

        # 同一本地订单簿新增一笔，确保显式链接优先于已有的活动单。
        other_url = make_order(a, base, "进口可可豆，在海南加工成可可粉，再卖到上海", "250001")
        assert order_id(other_url) != order_id(a_url)
        a.goto(a_url, wait_until="load")
        expect(a.locator("#imported")).to_have_value("301234")
        assert a.evaluate("HainanCompanion.scope()") == "order:" + order_id(a_url)
        assert order_id(a.locator("#resume-journey").get_attribute("href")) == order_id(a_url)
        a.locator('nav a[aria-current="page"]').click()
        expect(a).to_have_url(a_url)
        expect(a.locator("#imported")).to_have_value("301234")
        a.locator("#resume-journey").click()
        expect(a.locator("body")).to_have_attribute("data-page", "2")
        expect(a.locator('[data-value="imported"]')).to_have_value("301234")
        assert helpers["order_values"](a, other_url, ["imported"]) == ["250001"]
        assert helpers["order_values"](b, b_url, ["imported"]) == ["443322"]

        empty.goto(b_url, wait_until="load")
        missing_order(empty, proof, size, "无订单时的旧链接")
        assert not any(state(empty)), "打开旧链接在空浏览器生成了测算或草稿"
        empty.goto(bare, wait_until="load")
        expect(empty.locator("#imported")).to_be_visible()
        expect(empty.locator("#imported")).to_have_value("")
        assert not errors, errors
    finally:
        for page in (a, b, empty):
            page.context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for width in (1440, 390):
            run(browser, args.url, width, args.proof_dir)
            print(f"PASS {width}px")
        browser.close()
