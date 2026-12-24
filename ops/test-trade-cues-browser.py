"""TASK-027. Check contextual invitations on isolated I/F/T orders. --offline-check never opens Chrome."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import runpy
import traceback
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from route_step_ui import reveal_route_field, route_example


OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
HINTS = runpy.run_path(str(OPS / "test-trade-hints-browser.py"))
BASE, QA, QUOTE, CAL, SAVE = (HINTS[k] for k in ("BASE", "QA", "QUOTE", "CAL", "SAVE"))
TOGGLE = "#tariff-companion [data-companion-toggle]"
FIELD = "#companion-question"
PROMPT = "#tariff-companion .companion-invitation:not([hidden]) p"
DRAFT = "留待核对 CUE-DRAFT-027，暂不发送"
COMMON = ("companion-interaction.js", "tariff-companion.js", "tariff-companion.css", "trade-step-fill.js")
IMPORT = ("import-offers-view.js", "import-offers.css")
EXPORT = ("export-steps.js", "export-steps.css", "export-quote.css")
FILES = COMMON + IMPORT + EXPORT + ("index.html", "routes.html", "voyage.js", "route-calc.js")
SHA = sha256(Path(__file__).read_bytes()).hexdigest()

# Read all controls in one frame, before the locator is allowed to scroll or retry.
MEASURE = """(field, selectors) => {
  const hit = """ + CAL["HIT"] + """;
  const root = document.querySelector('#tariff-companion');
  const bubble = root.querySelector('.companion-invitation');
  const panel = root.querySelector('#companion-panel');
  const dock = root.getBoundingClientRect();
  const controls = {};
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if(!el?.getClientRects().length) continue;
    const item = hit(el), r = item.rect;
    for(let parent = el.parentElement; parent; parent = parent.parentElement){
      const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
      if(style.overflowY !== 'visible' && (r.top < clip.top || r.bottom > clip.bottom)) item.inside=false;
      if(style.overflowX !== 'visible' && (r.left < clip.left || r.right > clip.right)) item.inside=false;
      // The fixed assistant sits outside the dialog's scrollport, even when mounted inside the dialog.
      if(style.position === 'fixed') break;
    }
    item.overlap = !root.contains(el) && r.left < dock.right && r.right > dock.left &&
                   r.top < dock.bottom && r.bottom > dock.top;
    controls[selector] = item;
  }
  return {controls, dock:dock.toJSON(), hidden:bubble.hidden, top:root.hasAttribute('data-invitation-top'),
          sameInput:field===document.querySelector('#companion-question') &&
                    document.querySelectorAll('#companion-question').length===1,
          parked:panel.hidden && panel.contains(field) && root.querySelector('[data-companion-toggle]')
                 .getAttribute('aria-expanded')==='false',
          draft:field.value, invitation:bubble.hidden?'':bubble.querySelector('p').innerText,
          messages:root.querySelectorAll('.companion-turn').length};
}"""


def hashes():
    return {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES}


def accessible(item):
    return bool(item and item["inside"] and item["hits"] == 9 and not item["disabled"] and not item["overlap"])


def quiet(view, draft):
    return (view["hidden"] and not view["top"] and view["sameInput"] and view["parked"]
            and view["draft"] == draft and view["messages"] == 0)


def reference():
    """Validate the old evidence schema without counting it as a current browser run."""
    folder = ROOT / "artifacts" / "task027-qa-20261215-132530093280"
    if not (folder / "index.json").is_file():
        return dict(status="not present")
    index = json.loads((folder / "index.json").read_text("utf-8"))
    samples, targets = 0, 0
    for case in index["runs"]:
        file = folder / case["file"]
        data = json.loads(file.read_text("utf-8"))
        if data["status"] != "PASS" or list(data["orders"].values()) != [HINTS["STORIES"][case["case"]]]:
            raise AssertionError(file)
        for row in data["steps"]:
            if row["label"].endswith("确认前"):
                if not (file.parent / row["shot"]).is_file():
                    raise AssertionError(row["shot"])
                samples += 1
            item = row.get("target")
            if item:
                # The original records have hits but no intersection flag. Exercise both synthetic branches.
                if not accessible(item | dict(overlap=False)) or accessible(item | dict(overlap=True)):
                    raise AssertionError(row["shot"])
                targets += 1
    if (len(index["runs"]), samples, targets) != (12, 40, 54):
        raise AssertionError("原批次记录不全")
    return dict(folder=folder.name, confirmationScreens=samples, historicTargets=targets)


def offline():
    old = HINTS["offline"]()
    if BASE != "http://127.0.0.1:8875/" or any("/"+name not in QUOTE["PUBLIC"] for name in FILES):
        raise RuntimeError("仅允许 8875 的静态白名单")
    if set(HINTS["PAGES"]) != {"I", "F", "T"} or not all(
            "batch" in pages for pages in HINTS["PAGES"].values()):
        raise RuntimeError("原始 I/F/T 路径变化，请核对")
    view = dict(hidden=True, top=False, sameInput=True, parked=True, draft=DRAFT, messages=0)
    item = dict(inside=True, hits=9, disabled=False, overlap=False)
    for good, bad, predicate in (
        (view, dict(hidden=False, top=True, sameInput=False, parked=False, draft="", messages=1),
         lambda value: quiet(value, DRAFT)),
        (item, dict(inside=False, hits=8, disabled=True, overlap=True), accessible),
    ):
        if not predicate(good) or any(predicate(good | {k: v}) for k, v in bad.items()):
            raise AssertionError("离线判定器未检出缺陷")
    return dict(mode="offline", testSHA256=SHA, hintsSHA256=old["testSHA256"], stories=old["stories"],
                pages=old["pages"], source=hashes(), guards="PASS", browserRuns=0)


class Cues(HINTS["Hints"]):
    def measure(self, tag, required, extra=()):
        view = self.input.evaluate(MEASURE, [*required, *extra])
        for key in required:
            self.check(tag+" 九点可点 "+key, accessible(view["controls"].get(key)), True)
        # The page can scroll the masthead away. Keep clipped navigation separate from intercepted taps.
        for key in extra:
            item = view["controls"].get(key)
            if item and item["inside"]:
                self.check(tag+" 可见导航 "+key, accessible(item), True)
        return view

    def state(self, tag):
        result = super().state(tag)  # Keeps the original field, order, assistant, overflow and screenshot checks.
        if self.importing:
            batch = self.host.get_attribute("data-offer-step") == "batch"
            required = [TOGGLE, "[data-offers-close]", "[data-offer-next]" if batch else "[data-offer-inquire]"]
            if not batch:
                required.append("[data-offer-back]")
            extra, selector = [], ".offer-hint"
        else:
            required = [TOGGLE, "#eq-next", "#eq-back"]
            extra = ["#eq-home", "#eq-check-dates", "#eq-jump > summary", "#resume-journey",
                     ".mast .voyage-lines [aria-current]", "[data-route-check]"]
            selector = "#eq-description"
        tip = self.host.locator(selector)
        view = self.measure(tag, required, extra)
        view["description"] = tip.inner_text() if tip.is_visible() else ""
        self.steps[-1]["cue"] = view
        self.check(tag+" 保留表单说明", bool(view["description"].strip()), True)
        self.check(tag+" 只收邀请并保留原输入和草稿", quiet(view, self.draft), True)
        return result

    def manual(self, first):
        p = self.page
        p.locator(TOGGLE).click()
        expect(p.locator("#companion-panel")).to_be_visible()
        expect(p.locator(TOGGLE)).to_have_attribute("aria-expanded", "true")
        field = p.locator("#companion-panel "+FIELD)
        expect(field).to_be_visible()
        self.check("手动打开仍是原输入框", self.input.evaluate("el=>el===document.querySelector('#companion-question')"), True)
        self.check("手动打开读回原草稿", field.input_value(), self.draft)
        if first:
            field.fill(DRAFT)
            self.draft = DRAFT
        self.check("未发送的文字", field.input_value(), DRAFT)
        self.check("展开不横溢", p.evaluate("document.documentElement.scrollWidth-innerWidth") <= 1, True)
        self.capture("主动打开留草稿" if first else "换步重开草稿", draft=field.input_value())
        p.locator(TOGGLE).click()
        expect(p.locator("#companion-panel")).to_be_hidden()

    def positive(self, name, token):
        p = self.page
        p.wait_for_timeout(220)
        text = p.locator(PROMPT).inner_text() if p.locator(PROMPT).is_visible() else ""
        in_view = bool(text) and p.locator(PROMPT).evaluate("""el=>{
          const r=el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        }""")
        self.capture(name, invitation=text, centerVisible=in_view)
        self.check(name+" 独立提示仍可见", token in text, True)
        self.check(name+" 文字中心可见", in_view, True)
        self.check(name+" 仍是同一个助手", self.assistant.evaluate(
            "el=>el===document.querySelector('#tariff-companion') && document.querySelectorAll('#tariff-companion').length===1"), True)
        self.check(name+" 不横溢", p.evaluate("document.documentElement.scrollWidth-innerWidth") <= 1, True)

    def exercise(self):
        self.enter_order()
        self.input = self.page.locator(FIELD).element_handle()
        self.draft = ""
        self.expected = {} if self.importing else dict(HINTS["DEFAULT"])
        if not self.importing:
            self.steps[-1]["navigation"] = self.measure("出口入口", [
                ".mast .voyage-lines [aria-current]", "#resume-journey", "[data-route-check]", '[data-eq-task="quote"]'])
        for step, patch in HINTS["PAGES"][self.data["case"]].items():
            if not self.group(step, patch):
                return
            if step == "batch":
                self.manual(True)
            # Exercise undo in the same order without repeating the full business journey.
            if step in ("goal", "funding") and patch:
                self.tap(HINTS["UNDO"], step+"撤销")
                values, counts = self.state(step+"撤销后")
                self.check(step+" 撤回刚带入的值", {key: values[key] for key in patch}, dict.fromkeys(patch, ""))
                self.check(step+" 撤销按钮复位", counts[1], 0)
        self.manual(False)
        if self.importing:
            self.host.locator("[data-offer-back]").click()
            expect(self.host).to_have_attribute("data-offer-step", "batch")
            self.state("采购上一步")
        elif self.data["case"] == "T":
            self.go("result")
            self.field("title").click()
            self.positive("试算说明", "试算不会改动原单")
            self.host.locator('[data-eq-task="timing"]').click()
            expect(self.host).to_have_attribute("data-export-step", "time")
            self.state("从独立提示回交期")
        else:
            # The teaching example has a real field-specific guide. Never seed an order or post a question.
            route_example(self.page, "clove")
            field = reveal_route_field(self.page, "sale")
            field.click()
            self.positive("示例成交价字段", "不含增值税")
            self.check("字段焦点不被抢走", field.evaluate("el=>el===document.activeElement"), True)
            self.check("示例不带出原单草稿", self.page.locator(FIELD).input_value(), "")
            self.page.keyboard.press("Escape")
            expect(self.page.locator(PROMPT)).to_be_hidden()


def exercise(browser, root, width, case, expected):
    folder = root / f"{width}-{case}"
    folder.mkdir()
    data = dict(width=width, case=case, mode="apply", browser=browser.version, testSHA256=SHA,
                sourceBefore=hashes(), orders={}, steps=[], checks=[], assets={}, errors=[], markers=[], responses=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    ctx = page.context
    ctx.set_default_timeout(7000)
    QA["serial_assets"](ctx, data)
    run = Cues(page, folder, data)

    def observe(req):
        packet = req.url + "\n" + (req.post_data or "")
        labels = HINTS["request_markers"](packet)
        if "CUE-DRAFT-027" in packet:
            labels.append("未发送草稿")
        path = urlsplit(req.url).path if req.url.startswith(BASE) else "off-origin"
        if labels or path == "off-origin":
            data["markers"].append(dict(path=path, labels=labels))

    def response_seen(reply):
        path = urlsplit(reply.url).path
        if path.startswith("/api/"):
            data["responses"].append([path, reply.status])

    ctx.on("request", observe)
    ctx.on("response", response_seen)
    try:
        run.exercise()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        ctx.close()
        data["sourceAfter"] = hashes()
        run.check("批内、场内源码一致", data["sourceBefore"] == expected == data["sourceAfter"], True)
        for name in COMMON + (IMPORT if case == "I" else EXPORT):
            run.check("本机静态 SHA "+name, data["assets"].get("/"+name), expected[name])
        run.check("业务请求均被隔离", all(code == 503 for _, code in data["responses"]), True)
        run.check("无外站或隐私标记", data["markers"], [])
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        SAVE(folder / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], checks=len(data["checks"]), failed=failed,
                screenshots=len(data["steps"]), orders=list(data["orders"]), file=folder.name+"/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, choices=(390, 1440), nargs="+", default=[390, 1440])
    parser.add_argument("--cases", nargs="+", choices=tuple(HINTS["STORIES"]), default=list(HINTS["STORIES"]))
    parser.add_argument("--offline-check", action="store_true")
    args = parser.parse_args()
    root = ROOT / "artifacts" / datetime.now().strftime("task027-ux-%Y%m%d-%H%M%S%f")
    root.mkdir()
    print(root, flush=True)
    baseline = offline()
    if args.offline_check:
        baseline["historical"] = reference()
    SAVE(root / "offline.json", baseline)
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", assets={}, runs=[], testSHA256=SHA)
    try:
        CAL["preflight"](index["assets"])
    except (OSError, RuntimeError) as exc:
        SAVE(root / "index.json", dict(index, status="BLOCKED", reason=str(exc)))
        print("BLOCKED", exc)
        return 2
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, root, width, case, baseline["source"]))
                    SAVE(root / "index.json", index)
        finally:
            browser.close()
    ids = [oid for item in index["runs"] for oid in item["orders"]]
    index["distinctOrders"] = len(set(ids)) == len(index["runs"]) == len(ids)
    ok = index["distinctOrders"] and all(item["status"] == "PASS" for item in index["runs"])
    SAVE(root / "index.json", dict(index, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
