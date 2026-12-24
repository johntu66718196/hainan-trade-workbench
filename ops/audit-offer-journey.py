"""TASK-027 采购岗。新用户按首页可见控件比价和补询，证据逐屏保存，只走本机静态白名单。"""
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import runpy
import traceback
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
AUTO = QA["QUOTE"]  # ops/test-auto-quote-browser.py 的原生隔离上下文
BASE = "http://127.0.0.1:8875/"
NEXT = '#controls [data-action="next"]:visible'
OPEN = '[data-offers-open]'
DIALOG = "dialog#supply-compare"
FOLDER = OPS.parent / "artifacts" / datetime.now().strftime("task027-product-%Y%m%d-%H%M%S%f")
START = "从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。"
USE = "在海南组装成水泵，成品卖到广东。"
ASK = "只想向供应商补询，暂时还没有报价。"
COMPARE = "我有两张人民币到仓价，今天想知道哪家划算。"
BATCH = {"item": "6205-2RS密封轴承", "qty": "1200", "unit": "套"}
GOAL = {"place": "海口工厂收货区", "deadline": "20"}


def save(path, data):
    with path.open("x", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False, indent=2)


# 只读可见界面。区分“整个弹窗内存在”和“当前一屏能点到”，不把收起的菜单项算入首屏。
SCREEN = """() => {
 const dialog = document.querySelector('dialog#supply-compare[open]');
 const containers = dialog ? [dialog] : Array.from(document.querySelectorAll('#work,#controls'));
 const area = dialog || document.body;
 const list = new Set(containers.flatMap(c => [...c.querySelectorAll('button,summary,input,select,textarea,a')]));
 const controls = [];
 for (const el of list) {
   const collapsed = el.closest("details:not([open])");
   if (collapsed && !collapsed.querySelector(':scope > summary')?.contains(el)) continue;
   const r = el.getBoundingClientRect(), midX=r.x+r.width/2, midY=r.y+r.height/2;
   if (!r.width || !r.height || getComputedStyle(el).visibility !== 'visible' || el.closest('#tariff-companion')) continue;
   const field = el.matches('input,textarea,select');
   const key = el.dataset.offerField || el.dataset.value || el.id;
   const label = field ? key : (el.innerText || el.getAttribute('aria-label') || '').trim();
   const front = document.elementFromPoint(midX,midY);
   const hit = !!front && el.contains(front);
   controls.push({label,kind:el.tagName,field,value:field ? el.value : null,
      y:Math.round(r.top),bottom:Math.round(r.bottom),hit,
      covered:!hit && !!front?.closest('#tariff-companion')});
 }
 return {controls, scroll:dialog ? dialog.scrollTop : scrollY,
    height:area.scrollHeight, visible:dialog ? dialog.clientHeight : innerHeight,
    text:area.innerText, stage:dialog?.dataset.offerStep || document.body.dataset.page};
}"""


class Audit:
    def __init__(self, page, path, data):
        self.p, self.path, self.data = page, path, data
        self.dialog = page.locator(DIALOG)
        self.steps, self.actions, self.entries = data["steps"], data["actions"], data["entries"]

    def shot(self, name):
        self.p.wait_for_timeout(250)  # 等布局与助手位置稳定后再读几何位置
        snap = self.p.evaluate(SCREEN)
        snap["png"] = f"{len(self.steps):02d}-{name}.png"
        snap.update(name=name, actions=len(self.actions), entries=len(self.entries))
        self.p.screenshot(path=self.path / snap["png"])
        self.steps.append(snap)
        return snap

    def click(self, selector):
        node = self.p.locator(selector).first
        expect(node).to_be_visible()
        self.actions.append(node.inner_text().strip())
        node.click()

    def enter(self, story, mode):
        p = self.p
        unknown = mode == "unknown"
        p.goto(BASE + "?journey=new", wait_until="domcontentloaded")
        self.data["skippedOpening"] = QA["COMMON"]["skip_opening"](p)
        p.locator("#story").fill(story)
        self.shot("home")
        self.click('#controls [data-action="routes"]' if mode == "compare" else NEXT)
        expect(p.locator("body")).to_have_attribute("data-page", "1")
        self.shot("destination")
        if unknown:
            if not p.locator('[data-flow="unknown"]').is_visible():
                self.click('#work details:has([data-flow="unknown"]) > summary')
                self.shot("change-destination")
            self.click('[data-flow="unknown"]')
            self.shot("undecided")
        if not unknown and p.locator('[data-flow="mainland"]').is_visible():
            if p.locator('[data-flow="mainland"]').get_attribute("aria-pressed") != "true":
                self.click('[data-flow="mainland"]')
                self.shot("mainland")
        if p.locator('body').get_attribute("data-page") == "1":
            self.click(NEXT)
        expect(p.locator("body")).to_have_attribute("data-page", "2")
        self.shot("entry")
        self.data["order"] = parse_qs(urlsplit(p.url).query)["order"][0]
        self.data["offerEntry"] = p.locator(OPEN).is_visible()
        if not unknown:
            self.click(OPEN)
        elif p.get_by_role("button", name="价格还没定").is_visible():
            self.click('#work button:has-text("价格还没定")')
            self.shot("price-unknown")

    def panel(self, name, values, advance=True):
        expect(self.dialog).to_have_attribute("data-offer-step", name)
        if name in {"batch", "goal"}:
            self.shot(name+"-initial")
        for key, value in values.items():
            node = self.dialog.locator(f'[data-offer-field="{key}"]')
            before = node.input_value()
            if before != value:
                if key == "scope":
                    node.select_option(value)
                else:
                    node.fill(value)
                expect(node).to_have_value(value)
                self.entries.append(dict(key=key, before=before, value=value))
        self.shot(name)
        if advance:
            self.click("[data-offer-next]")

    def letter(self, side, compare):
        self.click(f'[data-offer-letter="{side}"]')
        expect(self.dialog).to_have_attribute("data-offer-step", "letter"+side)
        self.shot("letter"+side)
        text = self.p.locator("#offer-preview").inner_text()
        for fragment in [*BATCH.values(), GOAL["place"], "20 个自然日", "报价有效期"]:
            assert fragment in text, fragment
        if compare:
            assert "加急费" in text and "首付" in text
            assert all(x not in text for x in ("74,400", "73,200", "1,200", "62 元", "61 元"))
        else:
            assert all(x in text for x in ("报价币种", "保险费", "港杂费", "税费", "首付"))
        with self.p.expect_download() as event:
            self.click("[data-offer-save]")
        target = self.path / "inquiry.txt"
        event.value.save_as(target)
        assert target.read_text("utf-8-sig").strip() == text.strip()
        self.data["download"] = target.name
        self.p.locator("#offer-preview").scroll_into_view_if_needed()
        self.shot("saved")

    def jump(self, name, tag):
        self.click("[data-offer-jump] > summary")
        self.shot(tag+"-menu")
        selector = f'[data-offer-go="{name}"]'
        self.dialog.locator(selector).scroll_into_view_if_needed()
        self.shot(tag+"-target")
        self.click(selector)

    def run(self, mode, story):
        self.enter(story, mode)
        if mode == "unknown":  # 未声明成品销售地时，不为打开入口虚构一个去向
            return
        compare = mode == "compare"
        self.panel("batch", BATCH)
        self.panel("goal", {**GOAL, **({"common": "0"} if compare else {})}, mode != "jump")
        if mode == "jump":
            self.jump("result", "fast")
        else:
            for side, price, days in [("A", "62", "18"), ("B", "61", "22")]:
                for part, row in [
                    ("price", {"price": price}),
                    ("carriage", {"freight": "0", "insurance": "0"}),
                    ("port", {"port": "0", "truck": "0", "tax": "0"}),
                    ("terms", {"days": days}),
                ]:
                    self.panel(part+side, {k+side: v for k, v in row.items()} if compare else {})
            self.panel("scope", {"scope": "same"} if compare else {})
        expect(self.dialog).to_have_attribute("data-offer-step", "result")
        result = self.shot("result")
        if compare:
            plain = result["text"].replace(",", "").replace(" ", "")
            for value in ["74400", "73200", "1200元", "只有甲能按期验收", "晚2天"]:
                assert value in plain, value
        self.letter("B" if compare else "A", compare)
        if compare:
            self.click('[data-offer-go="result"]:visible')
            self.click("[data-offer-docs] > summary")
            self.p.locator('[data-offer-use="B"]').scroll_into_view_if_needed()
            self.shot("result-actions")
            self.click('[data-offer-use="B"]')
            self.shot("preview-only")  # 不执行带回
            self.click('[data-offer-go="result"]:visible')
            self.jump("termsB", "revise")
            self.panel("termsB", {"daysB": "19"})
            self.panel("scope", {})
            updated = self.shot("both-on-time")
            assert "两家都能按期验收" in updated["text"] and "1,200" in updated["text"]
            self.jump("portB", "unverified")
            self.panel("portB", {"taxB": ""})
            self.panel("termsB", {})
            self.panel("scope", {})
            incomplete = self.shot("not-comparable")
            assert "暂不比较总价" in incomplete["text"]
        elif mode == "jump":
            self.click("[data-offers-close]")
            self.click(OPEN)
            self.shot("reopen")
            self.jump("batch", "review")
            for key, value in BATCH.items():
                expect(self.dialog.locator(f'[data-offer-field="{key}"]')).to_have_value(value)
            self.shot("retained")
        assert parse_qs(urlsplit(self.p.url).query)["order"][0] == self.data["order"]


def exercise(browser, mode, width):
    story = START + ("" if mode == "unknown" else USE) + (COMPARE if mode == "compare" else ASK)
    folder = FOLDER / f"{width}-{mode}"
    folder.mkdir()
    data = dict(width=width, mode=mode, story=story, browser=browser.version, actions=[], entries=[], steps=[],
                errors=[], blocked={}, assets={}, offOrigin=0, console=[], started=datetime.now().isoformat())
    page = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    QA["serial_assets"](page.context, data)
    page.set_default_timeout(6500)

    def observe(req):
        url = urlsplit(req.url)
        if not req.url.startswith(BASE):
            data["offOrigin"] += 1
        elif req.method not in {"GET", "HEAD"} or url.path not in AUTO["PUBLIC"]:
            tag = req.method + " " + url.path
            data["blocked"][tag] = data["blocked"].get(tag, 0) + 1
        elif any(token in unquote(req.url) for token in (story, BATCH["item"], GOAL["place"])):
            data["errors"].append("静态请求中出现询单内容")

    page.context.on("request", observe)
    page.on("console", lambda msg: data["console"].append(msg.text) if msg.type in ("error", "warning") else None)
    audit = Audit(page, folder, data)
    try:
        audit.run(mode, story)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            audit.shot("failure")
    finally:
        try:
            page.goto("about:blank", wait_until="load")
            page.context.unroute_all(behavior="wait")
            page.context.close()
        except Exception:
            data["errors"].append(traceback.format_exc())
        data["finished"] = datetime.now().isoformat()
        save(folder / "result.json", data)
    ok = not data["errors"] and data["offOrigin"] == 0
    print(folder.name, "PASS" if ok else "FAIL", data["errors"][:1], flush=True)
    return dict(name=folder.name, ok=ok, order=data.get("order"), shots=len(data["steps"]),
                entries=len(data["entries"]), actions=data["actions"], offOrigin=data["offOrigin"])


def main():
    FOLDER.mkdir()
    print(FOLDER, flush=True)
    index = dict(script=sha256(Path(__file__).read_bytes()).hexdigest(), runs=[])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in [390, 1440]:
                for mode in ["unknown", "jump", "compare", "next"]:
                    index["runs"].append(exercise(browser, mode, width))
        finally:
            browser.close()
            save(FOLDER / "index.json", index)
    return int(not all(row["ok"] for row in index["runs"]))


if __name__ == "__main__":
    raise SystemExit(main())
