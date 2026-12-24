"""TASK-027 原句直达进口路线。仅隔离 Chrome 的真实按钮和输入，不干预助手邀请。"""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
BASE = "http://127.0.0.1:8875/"
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。进口料件6.96万元，境内采购2万元，内销成交价12万元。"
GO = '#controls [data-action="routes"]'
RATE, UNKNOWN, BACK = "#tariffRate", "[data-rate-unknown]", "[data-route-check]"
BUBBLE = "#tariff-companion .companion-invitation"
PARTS = {"amounts": ["imported", "domestic", "sale"], "rate": ["tariffRate"], "status": ["onList"],
         "cost": ["extraPerBatch", "oneOff", "batches"], "fund": ["days", "fundRate", "vatRate"]}
INITIAL = dict(imported="69600", domestic="20000", sale="120000", tariffRate="")
EDITED = dict(INITIAL, imported="71000", extraPerBatch="8765")
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()

# Keep the viewport still. Playwright clicks can scroll offscreen elements into view.
HIT = """selector => {
  const el = document.querySelector(selector), points = [], overlaps = [];
  if (!el?.getClientRects().length || getComputedStyle(el).visibility !== 'visible')
    return {inside:false, hits:0, points, overlaps};
  const r = el.getBoundingClientRect();
  for (const v of [.15, .50, .85]) for (const u of [.12, .50, .88]) {
    const x = r.left + r.width*u, y = r.top + r.height*v, top = document.elementFromPoint(x,y);
    points.push({x,y,hit:el.contains(top),top:top?.id || top?.className || top?.tagName || "outside"});
  }
  for (const node of document.querySelectorAll('#tariff-companion :is(.companion-invitation,[data-companion-toggle])')) {
    if (!node.getClientRects().length || getComputedStyle(node).visibility !== 'visible') continue;
    const q = node.getBoundingClientRect();
    if (r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top)
      overlaps.push({name:node.className, rect:q.toJSON()});
  }
  return {rect:r.toJSON(), inside:r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          hits:points.filter(p=>p.hit).length, points, overlaps};
}"""


def order(url):
    return parse_qs(urlsplit(url).query)["order"][0]


class Walk:
    # Only reuse the evidence helpers. QA.Run.__init__ would pause mobile invitations.
    check = QA["Run"].check
    capture = QA["Run"].capture

    def __init__(self, page, folder, data):
        self.page, self.folder, self.data = page, folder, data
        self.steps = data["steps"]

    def visible_text(self, selector):
        node = self.page.locator(selector)
        return node.inner_text() if node.is_visible() else ""

    def record(self, tag, step=None, *, targets=(), values=None):
        p = self.page
        dimensions = p.evaluate("() => [scrollY,document.documentElement.scrollWidth-innerWidth]")
        self.check(tag + "无横向溢出", dimensions[1] <= 1, True)
        controls = {sel: p.evaluate(HIT, sel) for sel in targets}
        for sel, box in controls.items():
            self.check(tag + sel + "完整在视口", box["inside"], True)
            self.check(tag + sel + "九点命中", box["hits"], 9)
            self.check(tag + sel + "助手零遮挡", box["overlaps"], [])
        fields = p.locator("#entry :is(input,select,textarea):visible").evaluate_all("els => els.map(e=>e.id)")
        raw = p.locator("#entry input").evaluate_all("els=>Object.fromEntries(els.map(e=>[e.id,e.value]))")
        group = p.locator("#entry").get_attribute("data-route-step") if p.locator("#entry").count() else None
        if step:
            self.check(tag + "步骤", group, step)
            self.check(tag + "只显示当前组", fields, PARTS[step])
            self.check(tag + "条件清单可见", p.locator("#checks").is_visible(), step == "status")
            self.check(tag + "成本折叠状态", p.locator("#entry details").get_attribute("open") is not None,
                       step in {"cost", "fund"})
        for key, value in (values or {}).items():
            self.check(tag + "/" + key, raw.get(key), value)
        self.capture(tag, controls=controls, fields=fields, values=raw, step=group, scroll=dimensions[0],
                     overflow=dimensions[1], invitation=p.locator(BUBBLE).is_visible(),
                     prompt=self.visible_text(BUBBLE), body=p.locator("body").inner_text()[:2400])

    def empty(self, tag):
        self.check(tag + "未推定税率", self.page.locator(RATE).input_value(), "")
        self.check(tag + "不显示差额表", self.page.locator("#ledger table").is_visible(), False)
        text = self.visible_text("#headline") + self.visible_text("#follow") + self.visible_text("#ledger")
        self.check(tag + "不显示金额结论", bool(re.search(r"(少花|多花|节省|差额)[^\d。]{0,8}\d[\d,.]*\s*元", text)), False)

    def choose(self, step):
        self.page.locator(f'[data-route-show="{step}"]').click()
        expect(self.page.locator("#entry")).to_have_attribute("data-route-step", step)

    def open(self):
        p = self.page
        p.goto(BASE + "?journey=new", wait_until="domcontentloaded")
        QA["COMMON"]["skip_opening"](p)
        p.locator("#story").fill(STORY)
        expect(p.locator(GO)).to_contain_text("比较两地加工成本")
        p.wait_for_timeout(350)
        self.record("首页原句", targets=[GO])
        p.locator(GO).click()
        p.wait_for_url("**/routes.html?order=*")
        self.url = p.url
        self.data["order"] = order(self.url)
        expect(p.locator("#entry")).to_be_visible()
        expect(p.locator("#tariff-companion")).to_be_visible()
        for tag, delay in (("首屏", 200), ("原位待机", 3500)):
            p.wait_for_timeout(delay)
            self.record(tag, "rate", targets=[RATE, UNKNOWN], values=INITIAL)
            self.empty(tag)
            self.check(tag + "仍在顶部", self.steps[-1]["scroll"], 0)
        summary = self.visible_text("#route-totals").replace(",", "")
        self.check("三笔金额摘要", re.findall(r"\d+", summary), ["69600", "20000", "120000"])
        self.check("成本为假设", "假设" in self.visible_text("#goods-what"), True)
        available = p.locator(UNKNOWN).is_visible()
        self.check("未知入口持续可用", available, True)
        if not available:
            return False
        # Focus is a normal trusted click. Wait with the invitation intact, no scrolling or dismissal.
        p.locator(RATE).click()
        p.wait_for_timeout(1400)
        self.record("聚焦后自动邀请", "rate", targets=[RATE, UNKNOWN], values=INITIAL)
        self.check("聚焦实际触发自动邀请", self.steps[-1]["invitation"], True)
        p.wait_for_timeout(3600)
        self.record("保持邀请待机", "rate", targets=[RATE, UNKNOWN], values=INITIAL)
        self.check("邀请待机仍可见", self.steps[-1]["invitation"], True)
        self.check("邀请未带走首屏", self.steps[-1]["scroll"], 0)
        return True

    def rate(self):
        p = self.page
        blocked = self.data["blocked"].copy()
        p.locator(UNKNOWN).click()
        p.wait_for_timeout(400)
        self.record("未知只看问法", "rate", values=INITIAL)
        self.check("未知不离开", p.url, self.url)
        self.check("未知不打开其他页面", len(p.context.pages), 1)
        # Freeze the counter before subsequent page loads add their own blocked requests.
        self.check("未知不请求业务或外站", self.data["blocked"].copy(), blocked)
        hint = self.visible_text("#route-inquiry")
        for part in ("报关行", "税号", "原产地", "关税税率", "依据", "未发送"):
            self.check("未知说明含" + part, part in hint, True)
        self.empty("未知")
        # Reopen via the main navigation before any edits can mask an unwanted default.
        p.locator("#resume-journey").click()
        p.wait_for_url("**/?journey=1&order=*")
        self.check("未知回看仍同号", order(p.url), order(self.url))
        QA["COMMON"]["routes"](p)
        expect(p).to_have_url(self.url)
        expect(p.locator(RATE)).to_be_visible()
        self.record("未改值重入", "rate", values=INITIAL)
        self.empty("问法未改写税率")
        p.locator(UNKNOWN).click()
        expect(p.locator("#route-inquiry")).to_be_visible()
        p.locator(RATE).fill("0")
        self.record("确认零税率", "rate", values=dict(INITIAL, tariffRate="0"))
        self.check("零税率有结论", p.locator("#ledger table").is_visible(), True)
        self.check("明确使用零税率", bool(re.search(r"税率.{0,8}0(?!\d)", self.visible_text("#follow"))), True)
        self.check("未知说明已收起", p.locator("#route-inquiry").is_visible(), False)
        p.locator(RATE).fill("")
        self.record("清空撤回", "rate", values=INITIAL)
        self.empty("清空")
        self.check("恢复未知入口", p.locator(UNKNOWN).is_visible(), True)

    def revise(self):
        p = self.page
        details = p.locator("#entry details > summary")
        self.choose("amounts")
        self.record("三笔金额", "amounts", values=INITIAL)
        p.locator("#imported").fill("35,6万")
        self.choose("rate")
        p.locator(BACK).click()
        self.record("错误金额返回", "amounts", values={"imported": "35,6万"})
        self.check("错误不离单", p.url, self.url)
        self.check("聚焦坏金额", p.evaluate("document.activeElement.id"), "imported")
        self.check("指明进口金额", "进口料件" in self.visible_text("#handoff-status"), True)
        p.locator("#imported").fill(EDITED["imported"])
        self.choose("status")
        self.record("进口条件", "status")
        self.check("监管状态待核", "待核" in self.visible_text("#regime-note"), True)
        details.click()
        expect(p.locator("#extraPerBatch")).to_be_visible()
        p.locator("#extraPerBatch").fill(EDITED["extraPerBatch"])
        self.record("费用与批数", "cost", values=EDITED)
        self.choose("fund")
        self.record("资金与天数", "fund", values=EDITED)
        details.click()
        expect(p.locator("#onList")).to_be_visible()
        self.record("收起成本", "status", values=EDITED)
        details.click()
        expect(p.locator("#extraPerBatch")).to_be_visible()
        self.choose("rate")
        self.record("从费用直回税率", "rate", values=EDITED)

    def roundtrip(self):
        p = self.page
        clove = p.locator('#goods [data-id="clove"]')
        if not clove.is_visible():
            p.locator("#export-examples > summary").click()
        clove.click()
        self.record("教学示例", "rate", values=dict(imported="400000", tariffRate="15", extraPerBatch="8000"))
        self.check("标明教学", "教学" in self.visible_text("#goods-what"), True)
        self.check("示例不能交接", p.locator(BACK).is_visible(), False)
        p.locator(RATE).fill("19")
        self.choose("amounts")
        p.locator("#imported").fill("333333")
        p.locator('#goods [data-id="own"]').click()
        self.record("切回本单", "rate", values=EDITED)
        self.empty("本单不接收示例税率")
        self.check("原编号", p.url, self.url)
        p.locator(BACK).click()
        expect(p.locator("body")).to_have_attribute("data-page", "6")
        self.check("返回同号工单", order(p.url), order(self.url))
        self.record("回到本单条件")
        QA["COMMON"]["routes"](p)
        expect(p).to_have_url(self.url)
        expect(p.locator("#entry")).to_be_visible()
        self.record("再次进路线", "rate", values=EDITED)
        self.empty("重入后未知仍留空")
        self.choose("amounts")
        self.record("回读修改金额", "amounts", values=EDITED)
        p.locator("#entry details > summary").click()
        expect(p.locator("#extraPerBatch")).to_be_visible()
        self.record("回读费用", "cost", values=EDITED)


def digest():
    return sha256((ROOT / "routes.html").read_bytes()).hexdigest()


def exercise(browser, proof, width):
    folder = proof / str(width)
    folder.mkdir()
    data = dict(width=width, height=844, story=STORY, started=datetime.now().isoformat(),
                browser=browser.version, script=SCRIPT, before=digest(), steps=[], checks=[], errors=[],
                assets={}, blocked={}, external=0, leakedStory=0)
    p = QA["QUOTE"]["isolated_page"](browser, width, BASE, data["errors"])
    p.set_default_timeout(6500)
    QA["serial_assets"](p.context, data)

    def observe(req):
        path = urlsplit(req.url).path
        local = req.url.startswith(BASE)
        if not local:
            data["external"] += 1
        if not local or req.method not in {"GET", "HEAD"} or path not in QA["QUOTE"]["PUBLIC"]:
            key = req.method + " " + (path if local else "off-origin")
            data["blocked"][key] = data["blocked"].get(key, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if STORY in packet or json.dumps(STORY)[1:-1] in packet:
            data["leakedStory"] += 1

    p.context.on("request", observe)
    run = Walk(p, folder, data)
    try:
        if run.open():
            run.rate()
            run.revise()
            run.roundtrip()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not p.is_closed():
            run.capture("执行异常")
    finally:
        p.context.close()
        data["after"] = digest()
        run.check("页面版本未切换", data["after"], data["before"])
        run.check("无外站尝试", data["external"], 0)
        run.check("未尝试发送原句", data["leakedStory"], 0)
        if any(c["ok"] != (c["actual"] == c["expected"]) for c in data["checks"]):
            data["errors"].append("断言后的实测值发生变化，证据无效")
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        data["finished"] = datetime.now().isoformat()
        QA["save"](folder / "result.json", data)
    print(width, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, status=data["status"], file=folder.name + "/result.json", failed=failed,
                shots=len(data["steps"]), checks=len(data["checks"]), order=data.get("order"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, nargs="+", choices=(390, 1440), default=[390, 1440])
    args = parser.parse_args()
    proof = ROOT / "artifacts" / datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    index = dict(status="RUNNING", script=SCRIPT, runs=[])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in dict.fromkeys(args.widths):
                index["runs"].append(exercise(browser, proof, width))
                QA["save"](proof / "index.json", index)
        finally:
            browser.close()
    runs = index["runs"]
    ok = all(r["status"] == "PASS" for r in runs) and len({r["order"] for r in runs}) == len(runs)
    index["status"] = "PASS" if ok else "FAIL"
    QA["save"](proof / "index.json", index)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
