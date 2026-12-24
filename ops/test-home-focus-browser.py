"""只在本机白名单新建虚构业务，点当前坐标，不让自动滚动掩盖首页遮挡。"""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import runpy

from playwright.sync_api import expect, sync_playwright

from film import skip_opening

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
UX = runpy.run_path(str(OPS / "test-companion-ux-browser.py"))
CASES = {
    "import": ("从日本进口密封轴承，在海南组装成水泵，成品卖到广东。进口料件6.96万元，境内采购2万元，内销成交价12万元。",
               "比较两地加工成本", "询价比价或逐项核对"),
    "export": ("从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品直接出口新加坡",
               "查看本单出海路线", "逐项核对发运资料"),
}
FILES = ("index.html", "home-focus.css", "voyage.js", "story-intake.js", "portal.css",
         "leads.css", "spatial.css", "tariff-companion.css", "companion-interaction.js")


def signatures():
    return {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES}


def measure(page):
    return page.evaluate("""async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const dock = document.querySelector('#tariff-companion').getBoundingClientRect();
        const rect = r => [r.left, r.top, r.width, r.height];
        const controls = {};
        const selector = '.ship-identity a,.ship-identity button,.home-paths a,#story,#role-select,' +
            '#story-lines button,#controls button,.question-help-trigger';
        for (const el of document.querySelectorAll(selector)) {
            if (!el.checkVisibility()) continue;
            const r=el.getBoundingClientRect();
            const key=el.id||el.dataset.action||el.dataset.storyLine||el.innerText.trim()||el.className;
            const hits=[];
            for (const x of [.12,.50,.88]) for (const y of [.15,.50,.85]) {
                hits.push(el.contains(document.elementFromPoint(r.x+x*r.width,r.y+y*r.height)));
            }
            controls[key]={box:rect(r),hits:hits.filter(Boolean).length,label:el.innerText.trim(),
                inView:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,
                overlap:r.left<dock.right&&r.right>dock.left&&r.top<dock.bottom&&r.bottom>dock.top};
        }
        return {scrollY,controls,dock:rect(dock),width:document.documentElement.scrollWidth,
            reason:document.querySelector('#story-line-recommendation').innerText,
            mode:document.querySelector('.film-plate.visible canvas')?.dataset.tradeLane};
    }""")


def tap(page, width, box):
    left, top, wide, high = box
    point = (left + wide / 2, top + high / 2)
    if width < 600:
        page.touchscreen.tap(*point)
    else:
        page.mouse.click(*point)


def exercise(browser, folder, width, lane, action):
    story, route, review = CASES[lane]
    errors, states = [], {}
    prefix = f"{width}-{lane}-{action}"
    page = UX["quote"]["isolated_page"](browser, width, UX["BASE"], errors)
    page.route("**/*", UX["serial_assets"])
    page.set_default_timeout(6500)

    def inspect(step):
        state = states[step] = measure(page)
        page.screenshot(path=folder / f"{prefix}-{step}.png", animations="disabled")
        controls = state["controls"]
        required = {"story", "role-select", "routes", "next", "我的测算", "查商品税则",
                    "关税小课堂", "路线比较", "关税测算"}
        if width < 600:
            required.update(("查看采购公告 ↓", "测算自己的订单 ↓"))
        if step != "empty":
            required.update(("import", "export"))
        assert required <= controls.keys(), required - controls.keys()
        assert state["width"] <= width and state["scrollY"] == 0, (step, state["width"], state["scrollY"])
        for key, c in controls.items():
            assert c["box"][3] >= 44 and c["hits"] == 9 and c["inView"] and not c["overlap"], (step, key, c)
        return controls

    try:
        page.goto(UX["BASE"] + "?journey=new", wait_until="domcontentloaded")
        skip_opening(page)
        field = page.locator("#story")
        expect(field).to_be_visible()
        expect(page.locator("#tariff-companion")).to_have_count(1)
        assert page.evaluate("()=>!!document.querySelector('link[href*=home-focus]')?.sheet")
        empty = inspect("empty")
        tap(page, width, empty["story"]["box"])
        expect(field).to_be_focused()
        field.fill(story)
        expect(page.locator(f'[data-story-line="{lane}"]')).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#story-line-recommendation span")).to_be_visible()
        expect(page.locator(".film-plate.visible canvas")).to_have_attribute(
            "data-trade-lane", "import" if lane == "import" else "export-processed")
        controls = inspect("entered")
        assert route in controls["routes"]["label"] and review in controls["next"]["label"]
        if action == "next":
            other = "export" if lane == "import" else "import"
            tap(page, width, controls[other]["box"])
            expect(page.locator(f'[data-story-line="{other}"]')).to_have_attribute("aria-pressed", "true")
            manual = inspect("manual")
            tap(page, width, manual["auto-line"]["box"])
            expect(field).to_have_value(story)
            expect(page.locator(f'[data-story-line="{lane}"]')).to_have_attribute("aria-pressed", "true")
            controls = inspect("restored")
        tap(page, width, controls[action]["box"])
        if action == "routes":
            page.wait_for_url("**/routes.html?order=*")
            expect(page.locator("#entry" if lane == "import" else "#export-quote")).to_be_visible()
        else:
            expect(page.locator("body")).to_have_attribute("data-page", "1")
        page.screenshot(path=folder / f"{prefix}-landed.png", animations="disabled")
    except Exception as exc:
        errors.append(repr(exc)[:650])
        if not page.is_closed():
            page.screenshot(path=folder / f"{prefix}-failed.png", animations="disabled")
    finally:
        page.context.close()
    print(prefix, errors or "通过", flush=True)
    return dict(case=prefix, story=story, states=states, errors=errors)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(320, 390, 1440), default=(390, 1440, 320))
    args = parser.parse_args()
    folder = ROOT / "artifacts" / ("task027-ux-" + datetime.now().strftime("%H%M%S%f"))
    folder.mkdir(parents=True)
    print(folder.relative_to(ROOT), flush=True)
    runs = []
    start = signatures()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in dict.fromkeys(args.widths):
            for lane in CASES:
                for action in ("routes", "next"):
                    runs.append(exercise(browser, folder, width, lane, action))
                    log = dict(start=start, end=signatures(), runs=runs)
                    (folder / "index.json").write_text(json.dumps(log, ensure_ascii=False, indent=2), "utf-8")
        browser.close()
    if any(r["errors"] for r in runs) or start != log["end"]:
        raise SystemExit("存在失败或资源变更，请核对 index.json")


if __name__ == "__main__":
    main()
