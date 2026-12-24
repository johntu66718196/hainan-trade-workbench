"""在本机 Chrome 里验证路线比较和两笔虚构订单的交接。"""
import argparse
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_in_details
from film import skip_opening
from route_step_ui import reveal_route_field, route_example


STORY = "进口澳大利亚冻牛肉，在海南腌制烘烤成牛肉干，再卖到广东"


def isolate(context, base):
    origin = urlsplit(base)
    if origin.scheme != "http" or origin.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise ValueError("只允许本机 HTTP 预览")

    def offline(route):
        target = urlsplit(route.request.url)
        if (target.scheme, target.netloc) != (origin.scheme, origin.netloc):
            return route.abort("blockedbyclient")
        if route.request.method not in ("GET", "HEAD") or "api" in target.path.split("/"):
            return route.fulfill(status=503, json={"error": "离线验收"})
        return route.continue_()

    context.route("**/*", offline)


def main_value(page, step, key):
    if page.locator("body").get_attribute("data-page") != str(step):
        page.locator("#progress button").nth(step).click()
    return page.locator(f'[data-value="{key}"]')


def routes(page):
    page.locator('nav.voyage-lines a[href^="routes.html"]').click()
    page.wait_for_url("**/routes.html?order=*")


def new_order(page, base, story):
    page.goto(base.rstrip("/") + "/?journey=new", wait_until="domcontentloaded")
    skip_opening(page)
    page.locator("#story").fill(story)
    page.locator('#controls [data-action="routes"]').click()
    page.wait_for_url("**/routes.html?order=*")
    return page.url


def order_values(page, route_url, keys):
    order_id = parse_qs(urlsplit(route_url).query)["order"][0]
    return page.evaluate("""([id,keys]) => {
      const state = HainanOrderStorage.read('hainan_trade_desk_v16','hainan_trade_desk_v11')
                         .book.orders.find(order => order.id === id).voyage;
      return keys.map(key => state[key]);
    }""", [order_id, keys])


def cost_field(page):
    return reveal_route_field(page, "extraPerBatch")


def submit(page):
    page.locator("[data-route-check]").click()
    expect(page.locator("body")).to_have_attribute("data-page", "6")


def run(browser, base, size, proof):
    context = browser.new_context(viewport={"width": size, "height": 844}, locale="zh-CN",
                                  has_touch=size < 600, reduced_motion="reduce", service_workers="block")
    isolate(context, base)
    context.route_web_socket("**/*", lambda route: route.close())
    errors = []
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    route_url = new_order(page, base, STORY)
    for key, value in (("imported", "300000"), ("domestic", "0"), ("sale", "500000"), ("tariffRate", "12")):
        reveal_route_field(page, key).fill(value)
    submit(page)
    expect(main_value(page, 2, "imported")).to_have_value("300000")
    routes(page)
    reveal_route_field(page, "imported").fill("35,6万")
    page.locator("[data-route-check]").click()
    if page.url != route_url:
        expect(page.locator("body")).to_have_attribute("data-page", "6")
        old_value = main_value(page, 2, "imported").input_value()
        if proof:
            page.screenshot(path=proof / f"{size}-修前显式返回.png")
        raise AssertionError(f"错误金额 35,6万 仍能离开路线页，主流程进口金额为 {old_value} 元")
    expect(page.locator("#imported")).to_be_focused()
    expect(page.locator("#imported")).to_have_value("35,6万")
    expect(page.locator("#imported")).to_have_attribute("aria-invalid", "true")
    expect(page.locator("#bad-imported")).to_be_visible()
    expect(page.locator("#handoff-status")).to_contain_text("进口料件")
    if proof:
        page.screenshot(path=proof / f"{size}-错误金额停留.png")

    # 输入错误时仍可查看教学示例。示例和当前订单的草稿各自保留。
    cost_field(page).fill("8765")
    route_example(page, "clove")
    reveal_route_field(page, "imported")
    expect(page.locator("#imported")).to_have_value("400000")
    expect(cost_field(page)).to_have_value("8000")
    expect(page.locator("[data-route-check]")).to_be_hidden()
    reveal_route_field(page, "imported").fill("700000")
    route_example(page, "own")
    for refresh in (False, True):
        if refresh:
            page.reload(wait_until="domcontentloaded")
        reveal_route_field(page, "imported")
        expect(page.locator("#imported")).to_have_value("35,6万")
        expect(cost_field(page)).to_have_value("8765")

    # 大额允许本页试算。不能交回时，主线原金额及其他字段必须保持原值。
    reveal_route_field(page, "domestic").fill("2500")
    for value in ("10000000000", "999999999999.99"):
        reveal_route_field(page, "imported").fill(value)
        expect(page.locator("#ledger table")).to_be_visible()
        page.locator("[data-route-check]").click()
        expect(page).to_have_url(route_url)
        expect(page.locator("#imported")).to_be_focused()
        expect(page.locator("#bad-imported")).to_contain_text("9,999,999,999.99")
        assert order_values(page, route_url, ["imported", "domestic", "extra"]) == ["300000", "0", "8000"]
    if proof:
        page.screenshot(path=proof / f"{size}-超限仍可试算.png")
    reveal_route_field(page, "imported").fill("9,999,999,999.99")
    submit(page)
    expect(main_value(page, 2, "imported")).to_have_value("9999999999.99")
    assert order_values(page, route_url, ["domestic", "extra"]) == ["2500", "8765"]

    routes(page)
    reveal_route_field(page, "imported").fill("35.6 万元")
    cost_field(page).fill("8,5万")
    page.locator("#entry details summary").click()
    expect(page.locator("#extraPerBatch")).to_be_hidden()
    page.locator("[data-route-check]").click()
    expect(page.locator("#extraPerBatch")).to_be_focused()
    expect(page.locator("#bad-extraPerBatch")).to_be_visible()
    cost_field(page).fill("8765")
    reveal_route_field(page, "domestic").fill("")
    submit(page)
    expect(main_value(page, 2, "imported")).to_have_value("356000")
    expect(main_value(page, 3, "domestic")).to_have_value("")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator('[data-value="domestic"]')).to_have_value("")
    assert order_values(page, route_url, ["imported", "domestic", "extra"]) == ["356000", "", "8765"]

    # 页眉返回原步骤，不强迫用户先修正试算。已确认的原订单金额不会被错误文本改写。
    routes(page)
    reveal_route_field(page, "imported").fill("1,2万")
    page.locator("#resume-journey").click()
    expect(page.locator("body")).to_have_attribute("data-page", "3")
    expect(main_value(page, 2, "imported")).to_have_value("356000")
    other_url = new_order(page, base, "进口巴西咖啡豆，在海南烘焙成咖啡粉，再卖到浙江")
    assert other_url != route_url
    expect(page.locator("#imported")).to_have_value("")
    expect(page.locator("#domestic")).to_have_value("")
    expect(cost_field(page)).to_have_value("8000")
    reveal_route_field(page, "imported").fill("12345")
    submit(page)
    expect(main_value(page, 2, "imported")).to_have_value("12345")
    page.goto(route_url, wait_until="domcontentloaded")
    reveal_route_field(page, "imported")
    expect(page.locator("#imported")).to_have_value("1,2万")
    expect(cost_field(page)).to_have_value("8765")
    assert order_values(page, other_url, ["imported"]) == ["12345"]
    assert order_values(page, route_url, ["imported"]) == ["356000"]
    if proof:
        page.screenshot(path=proof / f"{size}-两单草稿隔离.png")

    # 主线已标记“价格还没定”的金额只供路线试算，同样不应被路线独有的假设栏拦住。
    page.goto(other_url, wait_until="domcontentloaded")
    page.locator("#resume-journey").click()
    expect(page.locator("body")).to_have_attribute("data-page", "2")
    expect(page.locator('[data-value="imported"]')).to_have_value("12345")
    show_in_details(page.locator('[data-document-mode="unknown"]')).click()
    routes(page)
    expect(page.locator("#goods-what")).to_contain_text("价格还没定")
    reveal_route_field(page, "imported").fill("2,3万")
    reveal_route_field(page, "oneOff").fill("待定")
    reveal_route_field(page, "domestic").fill("900")
    submit(page)
    expect(main_value(page, 3, "domestic")).to_have_value("900")
    main_value(page, 2, "imported")
    expect(page.locator('[data-document-mode="unknown"]')).to_have_attribute("aria-pressed", "true")
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8875/")
    parser.add_argument("--proof-dir", type=Path)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for size in (1440, 390):
            run(browser, args.url, size, args.proof_dir)
            print(f"PASS {size}px")
        browser.close()
