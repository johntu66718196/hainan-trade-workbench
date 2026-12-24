"""隔离 Chrome 验证本单报价、自动提示、键盘及短屏查找。"""
import argparse
from http.client import HTTPConnection
import json
from pathlib import Path
import runpy
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


quote = runpy.run_path(str(Path(__file__).with_name("test-auto-quote-browser.py")))
BASE = "http://127.0.0.1:8875/"
FIELDS = ("quoteCommonCost", quote["DUTY"], quote["FEE"])
TOGGLE = "[data-companion-toggle]"
NEXT = '#controls [data-action="next"]'
INPUT = "#companion-question"
SEND = "[data-companion-send]"
SEARCH = "#assistant-site-tools input[type=search]"


def serial_assets(route):
    # 多个岗位共用的 8875 预览在同时建连时会拒绝请求。串行取同一白名单的脚本与样式。
    request = route.request
    path = urlsplit(request.url).path
    if not (request.url.startswith(BASE) and request.method == "GET" and
            path in quote["PUBLIC"] and path.endswith((".js", ".css"))):
        return route.fallback()
    conn = HTTPConnection(urlsplit(BASE).netloc, timeout=6)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"{path} HTTP {response.status}")
        body, mime = response.read(), response.getheader("Content-Type")
    finally:
        conn.close()
    return route.fulfill(body=body, content_type=mime)


def measure(page, targets):
    # 自动邀请在下一帧完成位置调整。区分真实遮挡、不可见和屏幕外的内容。
    return page.evaluate("""async selectors => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const root = document.querySelector('#tariff-companion');
      const card = root.getBoundingClientRect();
      const box = r => [r.left, r.top, r.right, r.bottom].map(Math.round);
      const fields = {};
      for (const selector of selectors) {
        const el = document.querySelector(selector), r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2);
        const overlap = !root.contains(el) && r.left < card.right && card.left < r.right &&
                        r.top < card.bottom && card.top < r.bottom;
        fields[selector] = {box:box(r), overlap, hit:el.contains(hit),
          inView:r.width>0 && r.height>0 && r.left>=0 && r.top>=0 &&
                 r.right<=innerWidth && r.bottom<=innerHeight};
      }
      const active = document.activeElement, style = getComputedStyle(active);
      return {card:box(card), fields, scrollY, viewport:[innerWidth, innerHeight],
              focusRing:active.matches(':focus-visible') && style.outlineStyle !== 'none' &&
                        parseFloat(style.outlineWidth) >= 2};
    }""", targets)


def scroll_to_end(page):
    page.mouse.move(5, 100)
    page.mouse.wheel(0, 3000)
    page.wait_for_function("scrollY + innerHeight >= document.documentElement.scrollHeight - 1")


def click_next(page, width, step):
    # 点击当前坐标，避免等待自动邀请九秒后消失而误判成功。
    box = page.locator(NEXT).bounding_box()
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    if width < 600:
        page.touchscreen.tap(x, y)
    else:
        page.mouse.click(x, y)
    expect(page.locator("body")).to_have_attribute("data-page", str(step), timeout=2500)


def exercise(browser, width, proof):
    errors, readings = [], {}
    page = quote["isolated_page"](browser, width, BASE, errors)
    page.route("**/*", serial_assets)
    page.set_default_timeout(10000)

    def check(name, *targets, focus=False):
        data = readings[name] = measure(page, [TOGGLE, *targets])
        if proof:
            page.screenshot(path=proof / f"{width}-{name}.png", animations="disabled")
        if focus and not data["focusRing"]:
            errors.append(f"{name} 键盘焦点没有可见轮廓")
        for key, item in data["fields"].items():
            if item["overlap"] or not item["hit"] or not item["inView"]:
                errors.append(f"{name} {key} {item}")

    try:
        quote["prepare_order"](page, BASE)
        expect(page.locator("#tariff-companion")).to_have_count(1)
        invite = page.locator(".companion-invitation")
        expect(invite).to_be_visible()
        inputs = [f'[data-value="{name}"]' for name in FIELDS]
        readbacks = [f'[data-readback="{key}"]' for key in FIELDS]
        check("共同成本", "#progress", "#title", ".companion-invitation p", *inputs, *readbacks)
        # 实际跳过报价栏旁边的问号按钮，逐次核对焦点和邀请。
        for key in FIELDS[1:]:
            field = quote["field"](page, key)
            for _ in range(4):
                page.keyboard.press("Tab")
                if field.evaluate("el => el === document.activeElement"):
                    break
            expect(field).to_be_focused()
            expect(invite).to_be_visible()
            expect(invite.locator("p")).to_contain_text("普通纳税" if key==quote["DUTY"] else "享惠方案")
            check(key, "#progress", "#title", ".companion-invitation p", *inputs, *readbacks)
        launcher = page.locator(TOGGLE)
        launcher.focus()
        page.keyboard.press("Tab")
        expect(invite.locator(INPUT)).to_be_focused()
        check("快捷回复", INPUT, SEND, focus=True)
        page.keyboard.press("Escape")
        expect(invite).to_be_hidden()
        expect(launcher).to_be_focused()
        page.locator("#progress button").nth(6).click()
        expect(page.locator("body")).to_have_attribute("data-page", "6")
        check("条件核对", "#progress")
        scroll_to_end(page)
        check("下一步", NEXT, ".voyage-records")
        click_next(page, width, 7)
        expect(quote["field"](page, "quoteCommonCost")).to_have_value("400000")
        expect(invite).to_be_visible()
        check("返回报价", "#progress", "#title", *inputs, *readbacks)
        if width < 600:
            launcher.tap()
            expect(launcher).to_have_attribute("aria-expanded", "true")
            expect(launcher).to_be_focused()
            check("触摸展开", INPUT, "#progress")
            page.locator(INPUT).tap()
            expect(page.locator(INPUT)).to_be_focused()
            page.set_viewport_size({"width": width, "height": 355})
            check("页首短屏", INPUT, SEND)
            page.set_viewport_size({"width": width, "height": 844})
            page.keyboard.press("Escape")
            expect(launcher).to_have_attribute("aria-expanded", "false")
        scroll_to_end(page)
        expect(invite).to_be_hidden()
        check("页末", NEXT, "[data-quote-summary]", "[data-quote-outcome]", "[data-quote-notes] p", ".voyage-records")
        quote["field"](page, quote["DUTY"]).click()
        expect(invite).to_be_visible()
        check("页末改关税", NEXT, '[data-value="quoteOrdinaryDuty"]', "[data-quote-summary]", "[data-quote-outcome]", "[data-quote-notes] p", ".voyage-records")
        page.keyboard.press("Escape")

        launcher.focus()
        page.keyboard.press("Enter")
        expect(launcher).to_have_attribute("aria-expanded", "true")
        field = page.get_by_role("textbox", name="向关税小助手提问")
        if width < 600:
            expect(launcher).to_be_focused()
            field.tap()
        expect(field).to_be_focused()
        field.fill("怎么核对报价？")
        page.keyboard.press("Shift+Enter")
        page.keyboard.insert_text("普通税款和另需费用都想看。")
        draft = "怎么核对报价？\n普通税款和另需费用都想看。"
        expect(field).to_have_value(draft)
        page.keyboard.press("Tab")
        expect(page.get_by_role("button", name="发送问题")).to_be_focused()
        check("键盘发送焦点", INPUT, SEND, focus=True)
        page.keyboard.press("Shift+Tab")
        expect(field).to_be_focused()
        # 缩短可用高度验证布局，无法模拟实体手机 IME 的全部行为。
        page.set_viewport_size({"width": width, "height": 355})
        check("短屏输入", INPUT, SEND, focus=True)
        page.locator("[data-site-toggle]").click()
        search = page.locator(SEARCH)
        expect(search).to_be_focused()
        search.fill("关税")
        check("短屏查找", SEARCH, INPUT, SEND, "[data-site-toggle]", focus=True)
        page.keyboard.press("Escape")
        expect(launcher).to_be_focused()
        expect(launcher).to_have_attribute("aria-expanded", "false")
        page.set_viewport_size({"width": width, "height": 844})
        page.keyboard.press("Space")
        expect(field).to_have_value(draft)
        page.keyboard.press("Escape")
        expect(launcher).to_be_focused()
        scroll_to_end(page)
        quote["field"](page, quote["DUTY"]).click()
        expect(invite).to_be_visible()
        check("生成报告前", NEXT)
        click_next(page, width, 8)
        expect(page.locator("#quickConclDoc")).to_be_visible()
        # 报告已出现时，场景资源可能还在经过白名单回传。等待这些请求完成再释放上下文。
        page.wait_for_load_state("networkidle")
        # 整批结论和生成的详细报告分两段。首屏新增检查主操作，正文仍核验标题和结论。
        check("报告", "#progress", "#title", "[data-report-brief]", "#controls")
        if width < 600:
            page.locator(".concl-head").evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
            check("报告正文", ".concl-head", ".concl-verdict > b")
        else:
            check("报告正文", "#progress", "#title", ".concl-head", ".concl-verdict > b")
    except Exception as exc:
        errors.append(str(exc))
        if proof and not page.is_closed():
            page.screenshot(path=proof / f"{width}-异常.png", animations="disabled")
    finally:
        page.context.close()
        if proof:
            (proof / f"{width}.json").write_text(
                json.dumps({"readings": readings, "errors": errors}, ensure_ascii=False, indent=2), "utf-8")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, default=[390, 1440])
    parser.add_argument("--proof-dir", type=Path)
    args = parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=False)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        failed = False
        for width in args.widths:
            issues = exercise(browser, width, args.proof_dir)
            print(f"{width}px", "FAIL" if issues else "PASS", *issues, sep="\n", flush=True)
            failed |= bool(issues)
        browser.close()
    raise SystemExit(int(failed))
