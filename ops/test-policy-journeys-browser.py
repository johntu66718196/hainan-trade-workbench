"""独立验证封关政策入口与既有订单、公告和浏览器历史的隔离。"""
import argparse
import hashlib
import json
import runpy
import traceback
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from film import skip_opening

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8875/"
auto = runpy.run_path(str(Path(__file__).with_name("test-auto-quote-browser.py")))
isolated_page = auto["isolated_page"]
route = runpy.run_path(str(Path(__file__).with_name("test-route-handoff-browser.py")))
common = route
from route_step_ui import reveal_route_field


def digest_source():
    names = ("index.html", "voyage.js", "policy-guide.js", "policy-cases.js", "policy-guide.css",
             "voyage-data.js", "routes.html", "route-handoff.js", "server.py")
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in names}


def page_for(browser, width, errors, blocked):
    page = isolated_page(browser, width, BASE, errors)
    page.set_default_timeout(7000)
    page.on("request", lambda req: blocked.append(req.method + " " + urlsplit(req.url).path)
            if "/api/" in urlsplit(req.url).path else None)
    return page


def shot(page, proof, width, label):
    page.screenshot(path=proof / f"{width}-{label}.png", full_page=True, animations="disabled")


def viewport_reading(page, target):
    return page.evaluate("""selector => {
      const element = document.querySelector(selector);
      const rect = element?.getBoundingClientRect();
      const scrolling = document.scrollingElement;
      return {y: rect?.top ?? null, bottom: rect?.bottom ?? null,
        scrollY: window.scrollY, scrollHeight: scrolling?.scrollHeight ?? null,
        viewport: window.innerHeight, maxScroll: Math.max(0,(scrolling?.scrollHeight ?? 0)-innerHeight)};
    }""", target)


def policy_visible(page, mode=None):
    expect(page.locator("#policy-guide")).to_be_visible()
    expect(page.locator("#policy-title")).to_be_visible()
    if mode:
        expect(page.locator("body")).to_have_attribute("data-policy", mode)


def home_and_notice(page, proof, width, data):
    page.goto(BASE, wait_until="domcontentloaded")
    skip_opening(page)
    policy_visible(page, "home")
    shot(page, proof, width, "home")
    data["homeTitle"] = page.locator("#policy-title").inner_text()
    # 首页的测算和公告入口都应抵达原有订单工作流。
    page.get_by_role("link", name="直接测算订单").click()
    page.wait_for_url("**/#story")
    expect(page.locator("#story")).to_be_visible()
    page.goto(BASE, wait_until="domcontentloaded")
    skip_opening(page)
    page.locator("#policy-guide").get_by_role("link", name="查看采购公告").click()
    page.wait_for_url("**/#lead-title")
    expect(page.locator("#lead-title")).to_be_visible()
    data["noticeHeading"] = page.locator("#lead-title").inner_text()
    data["noticeViewport"] = viewport_reading(page, "#lead-title")
    expect(page.locator("#lead-title")).to_be_in_viewport()
    expect(page.locator(".lead-board [data-retry-leads]")).to_be_in_viewport()
    shot(page, proof, width, "notice-direct")


def policy_routes(page, proof, width, data):
    for query, label, state in (("?policy=home", "home", "home"), ("?policy=buy", "buy", "list"),
                                ("?policy=make", "make", "list"), ("?policy=operate", "operate", "list"),
                                ("?policy=supply&case=2", "supply-case2", "case")):
        page.goto(BASE + query, wait_until="domcontentloaded")
        policy_visible(page, state)
        data[label] = {"url": page.url, "title": page.locator("#policy-title").inner_text()}
        if label == "supply-case2":
            expect(page.locator('[data-policy-case="1"]')).to_have_attribute("aria-pressed", "true")
            first_answer = page.locator("#pg-answer").inner_text()
            page.locator('[data-policy-case="0"]').click()
            expect(page.locator('[data-policy-case="0"]')).to_have_attribute("aria-pressed", "true")
            assert page.locator("#pg-answer").inner_text() != first_answer, "政策情形切换按钮没有更新答复"
            page.locator('[data-policy-case="1"]').click()
            expect(page.locator('[data-policy-case="1"]')).to_have_attribute("aria-pressed", "true")
        shot(page, proof, width, label)
        if label == "home":
            page.locator("#policy-guide").get_by_role("link", name="查看采购公告").click()
            page.wait_for_url("**/?journey=1#lead-title")
            expect(page.locator("#lead-title")).to_be_visible()
            expect(page.locator("#lead-title")).to_be_in_viewport()
            expect(page.locator(".lead-board [data-retry-leads]")).to_be_in_viewport()
            data["policyHomeNotice"] = {"url": page.url, "heading": page.locator("#lead-title").inner_text(),
                                         "viewport": viewport_reading(page, "#lead-title")}
            shot(page, proof, width, "policy-home-notice")


def legacy_directs(page, proof, width, data):
    for query, label in (("?journey=1", "journey-1"), ("?journey=new", "journey-new"),
                         ("#story", "story-hash")):
        page.goto(BASE + query, wait_until="domcontentloaded")
        expect(page.locator("#story")).to_be_visible()
        expect(page.locator("#policy-guide")).to_be_hidden()
        data[label] = {"url": page.url, "storyVisible": page.locator("#story").is_visible()}
        shot(page, proof, width, label)


def parameter_precedence(page, data):
    for query in ("?policy=home&journey=1", "?policy=buy&journey=new", "?policy=make&order=fake-local-id"):
        page.goto(BASE + query, wait_until="domcontentloaded")
        if "journey=1" in query or "journey=new" in query:
            expect(page.locator("#story")).to_be_visible()
            expect(page.locator("#policy-guide")).to_be_hidden()
        else:
            expect(page.locator("#policy-guide")).to_be_hidden()
        data["precedence"] = data.get("precedence", []) + [{"url": page.url,
                            "bodyPolicy": page.locator("body").get_attribute("data-policy"),
                            "storyVisible": page.locator("#story").is_visible()}]


def stored_book(page):
    return page.evaluate("""() => ({
      voyage: localStorage.getItem('hainan-trade-voyage-v20'),
      legacy: localStorage.getItem('hainan-trade-voyage-v19'),
      book: localStorage.getItem('hainan_trade_desk_v16')
    })""")


def draft_roundtrip(page, proof, width, data):
    page.goto(BASE + "?journey=1", wait_until="domcontentloaded")
    draft = "虚构草稿：海南加工后发往新加坡，临时单编号自测-政策草稿"
    page.locator("#story").fill(draft)
    before = stored_book(page)
    page.locator("[data-policy-entry]").click()
    page.wait_for_url("**/?policy=home")
    policy_visible(page, "home")
    policy_snapshot = stored_book(page)
    page.go_back(wait_until="domcontentloaded")
    expect(page.locator("#story")).to_have_value(draft)
    after_back = stored_book(page)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#story")).to_have_value(draft)
    page.go_forward(wait_until="domcontentloaded")
    policy_visible(page, "home")
    page.go_back(wait_until="domcontentloaded")
    expect(page.locator("#story")).to_have_value(draft)
    data["draftHistory"] = {"draft": draft, "before": before, "policy": policy_snapshot,
                            "afterBack": after_back, "afterForwardBackUrl": page.url}
    assert before == policy_snapshot == after_back, "政策浏览改写了未提交故事草稿的浏览器存储"
    shot(page, proof, width, "draft-return")


def numbered_roundtrip(page, proof, width, data):
    story_text = "虚构编号单：进口阀门零件在海南装配，卖往广州，自测编号保护"
    order_url = common["new_order"](page, BASE, story_text)
    reveal_route_field(page, "imported").fill("300000")
    reveal_route_field(page, "domestic").fill("25000")
    reveal_route_field(page, "sale").fill("500000")
    reveal_route_field(page, "tariffRate").fill("12")
    common["submit"](page)
    order_id = parse_qs(urlsplit(order_url).query)["order"][0]
    field = common["main_value"](page, 4, "sale")
    expect(field).to_have_value("500000")
    before = stored_book(page)
    # 保留原编号和字段，通过既有顶部“封关政策”入口离开订单页。
    page.goto(BASE + "?journey=1&order=" + order_id, wait_until="domcontentloaded")
    expect(common["main_value"](page, 4, "sale")).to_have_value("500000")
    page.locator("[data-policy-entry]").click()
    page.wait_for_url("**/?policy=home")
    policy_visible(page, "home")
    policy_state = stored_book(page)
    page.go_back(wait_until="domcontentloaded")
    expect(common["main_value"](page, 4, "sale")).to_have_value("500000")
    assert order_id in page.url, page.url
    after_back = stored_book(page)
    page.reload(wait_until="domcontentloaded")
    expect(common["main_value"](page, 4, "sale")).to_have_value("500000")
    data["numberedOrder"] = {"id": order_id, "startUrl": order_url, "before": before,
                             "policy": policy_state, "afterBack": after_back, "url": page.url}
    assert before == policy_state == after_back, "政策浏览改写了有编号订单存储"
    shot(page, proof, width, "numbered-order-return")


def run_one(browser, width, proof):
    errors, blocked = [], []
    page = page_for(browser, width, errors, blocked)
    data = {"width": width, "errors": errors, "blockedBusinessRequests": blocked}
    failures = []
    cases = (home_and_notice, policy_routes, legacy_directs, parameter_precedence, draft_roundtrip, numbered_roundtrip)
    try:
        for case in cases:
            try:
                case(page, proof, width, data) if case is not parameter_precedence else case(page, data)
                data.setdefault("passed", []).append(case.__name__)
                print("PASS", width, case.__name__, flush=True)
            except Exception as exc:
                failures.append(case.__name__ + ": " + repr(exc))
                data.setdefault("failed", []).append({"case": case.__name__, "error": repr(exc),
                                                        "traceback": traceback.format_exc()})
                print("FAIL", width, failures[-1], flush=True)
                # A broken navigation can poison follow-up cases. Reload clean root before continuing.
                try:
                    page.goto(BASE, wait_until="domcontentloaded")
                except Exception:
                    pass
        assert not errors, errors
        assert all(path.startswith(("GET /api/", "POST /api/")) for path in blocked), blocked
    finally:
        data["finalUrl"] = page.url if not page.is_closed() else "closed"
        data["errors"] = errors
        data["blockedBusinessRequests"] = blocked
        (proof / f"{width}-result.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
        if not page.is_closed():
            page.goto("about:blank", wait_until="load")
        page.context.unroute_all(behavior="wait")
        page.context.close()
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=BASE)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    if args.url != BASE:
        raise SystemExit("仅允许指定的本机预览 " + BASE)
    args.proof_dir.mkdir(parents=True, exist_ok=False)
    before = digest_source()
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in args.widths:
                failures.extend(run_one(browser, width, args.proof_dir))
        finally:
            browser.close()
    after = digest_source()
    summary = {"url": args.url, "widths": args.widths, "before": before, "after": after,
               "failures": failures, "scope": "本机静态白名单、临时 Chrome、虚构订单"}
    (args.proof_dir / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), "utf-8")
    if before != after:
        raise SystemExit("测试期间产品源码发生变化，请固定版本后复测")
    if failures:
        raise SystemExit("测试发现问题：\n" + "\n".join(failures))


if __name__ == "__main__":
    main()
