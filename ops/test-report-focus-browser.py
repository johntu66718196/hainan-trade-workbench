"""TASK-027. Isolated 8875 Chrome acceptance of the first page of a domestic report."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from example_picker_ui import choose_case
from quote_step_ui import reveal_quote_field

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
FORM = runpy.run_path(str(OPS / "test-quote-focus-browser.py"))
AUTO = QA["QUOTE"]
BASE = "http://127.0.0.1:8875/"
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()
FEES = {"quoteCommonCost": "96000", "quoteOrdinaryDuty": "6960", "quoteReliefCost": "1000"}
DIRECT, DUTY, EXTRA = FEES
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。进口料件6.96万元，境内采购2万元，内销成交价12万元。"
CASES = ("agreed", "fees", "sale", "pending", "saved", "negative", "equal", "pack", "target", "demo", "lines", "loss")
BRIEF = "[data-report-brief]"
EDIT = "[data-brief-edit]"
BACK = '#controls [data-action="back"]'
NEXT = '#controls [data-action="next"]'
DETAILS = '#controls [data-action="workorder"]'
FULL = "#results #quickConclDoc"
FRAME = """selectors => {
  const box = e => {
    if(!e || !e.checkVisibility({visibilityProperty:true,opacityProperty:true}) || !e.getClientRects().length)
      return null;
    const r=e.getBoundingClientRect(), bad=[];
    for(const u of [.12,.5,.88]) for(const v of [.15,.5,.85]){
      const x=r.left+u*r.width,y=r.top+v*r.height,top=document.elementFromPoint(x,y);
      if(!e.contains(top)) bad.push({x,y,top:top?.id||top?.className||top?.tagName||"outside"});
    }
    const dock=document.querySelector('#tariff-companion')?.getBoundingClientRect();
    return {box:[r.left,r.top,r.right,r.bottom], text:e.innerText.slice(0,300), hits:9-bad.length,bad,
      view:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight, disabled:!!e.disabled,
      overlap:!!dock&&r.left<dock.right&&dock.left<r.right&&r.top<dock.bottom&&dock.top<r.bottom};
  };
  const controls=Object.fromEntries(Object.entries(selectors).map(([k,s])=>[k,box(document.querySelector(s))]));
  return {controls,scrollY,width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth,
    invitation:document.querySelector('.companion-invitation')?.innerText||'',
    focus:document.activeElement?.dataset.value||document.activeElement?.tagName};
}"""


def order(page):
    return parse_qs(urlsplit(page.url).query)["order"][0]


def number(text):
    return re.sub(r"[，,元\s]", "", text).replace("−", "-")


class Report:
    check = QA["Run"].check
    capture = QA["Run"].capture

    def __init__(self, page, folder, data):
        self.page, self.folder, self.data = page, folder, data
        self.steps, self.case = data["steps"], data["case"]
        self.costs = dict(FEES)

    def screen(self, tag, **selectors):
        p = self.page
        p.wait_for_timeout(390)
        frame = p.evaluate(FRAME, selectors)
        self.check(tag + "视口", [frame["width"], frame["height"], frame["overflow"]], [self.data["width"], 844, 0])
        self.check(tag + "原单", order(p), self.data["order"])
        self.capture(tag, **frame)
        return frame["controls"]

    def usable(self, tag, item):
        ok = bool(item and item["view"] and item["hits"] == 9 and not item["overlap"] and not item["disabled"])
        self.check(tag + "首屏九点", ok, True)
        self.check(tag + "触摸高度至少44", bool(item and item["box"][3] - item["box"][1] >= 44), True)
        return ok

    def tap(self, tag, selector, item):
        if self.usable(tag, item):
            FORM["tap"](self.page, self.data["width"], item)
        else:
            # Keep the failed first-screen check and let the browser try a normal click for subsequent checks.
            self.page.locator(selector).click()

    def enter(self):
        p, case = self.page, self.case
        if case == "demo":
            sample = json.loads((ROOT / "industry-cases.json").read_text("utf-8"))["cases"][0]
            self.data["story"] = "模拟询单｜" + sample["story"]
            FORM["ui"].home(p, "")
            choose_case(p, sample)
            p.locator("#controls").get_by_role("button", name="逐项核对示例关税").click()
            expect(p.locator("body")).to_have_attribute("data-page", "1")
            for step in range(2, 8):
                FORM["next_page"](p, step)
            self.data["order"] = order(p)
            return
        self.data["order"] = FORM["enter_quote"](p, "missing" if case == "sale" else "agreed")
        if case == "pack":
            p.locator(BACK).click()
            expect(p.locator("body")).to_have_attribute("data-page", "6")
            reveal_condition(p, "process").locator('[data-answer="pack"]').click()
            self.capture("仅简单处理", work=p.locator("#work").inner_text())
            FORM["next_page"](p, 7)
            self.costs.pop(EXTRA)
            self.check("简单处理不问享惠费", p.locator(f'[data-value="{EXTRA}"]').is_visible(), False)
        if case == "target":
            field = reveal_quote_field(p, "sale")
            p.locator("[data-sale-basis]").select_option("target")
            expect(field).to_have_value("")
            field.fill("118000")
            p.locator("[data-quote-cost]").click()
        if case == "sale":
            expect(p.locator('[data-value="sale"]')).to_have_value("")
            p.locator("[data-quote-cost]").click()
        if case == "fees":
            self.costs[EXTRA] = "0"
            return
        if case == "negative":
            self.costs[EXTRA] = "9000"
        if case == "equal":
            self.costs[EXTRA] = "6960"
        if case == "loss":
            self.costs[DIRECT] = "121000"
        for key, value in self.costs.items():
            field = reveal_quote_field(p, key)
            field.fill(value)
            expect(field).to_have_value(value)
        if case in ("pending", "saved"):
            p.locator('#progress [data-step="4"]').click()
            # A separately entered total remains authoritative while an optional draft is incomplete.
            if case == "pending":
                p.locator('[data-value="sale"]').fill("")
                expect(p.locator('[data-value="sale"]')).to_have_value("")
            p.locator('[data-document-mode="unit"]').click()
            p.locator('[data-line-field="unitPrice"]').fill("120")
            self.capture("内销单价缺数量", work=p.locator("#work").inner_text())
            self.check("只有独立总价可继续使用", "仍按原填总价 120,000 元" in self.steps[-1]["work"], case == "saved")
            p.locator('#progress [data-step="7"]').click()
            expect(p.locator("body")).to_have_attribute("data-page", "7")
        if case == "lines":
            reveal_quote_field(p, "dutyMode").select_option("lines")
            p.locator("details.quote-method [data-compare-return]").click()
            p.locator('details[data-duty-row="0"] > summary').click()
            p.locator('[data-duty-index="0"][data-duty-field="name"]').fill("密封轴承")
            p.locator('[data-duty-index="0"][data-duty-field="amount"]').fill("69600")
            self.capture("料件税率待补", work=p.locator("#work").inner_text())
            p.locator('details[data-duty-row="0"] [data-compare-return]').click()
            p.locator("[data-compare-close]").click()

    def generate(self, tag):
        p = self.page
        button = self.screen(tag + "报价", generate=NEXT)["generate"]
        self.tap(tag + "生成报告", NEXT, button)
        expect(p.locator("body")).to_have_attribute("data-page", "8")
        expect(p.locator(FULL)).to_be_visible()

    def read(self, tag, need=None):
        p = self.page
        expect(p.locator(BRIEF)).to_be_visible()
        buttons = self.screen(tag, brief=BRIEF, edit=EDIT, back=BACK, details=DETAILS, report="#results")
        title = p.locator(BRIEF)
        doc = p.locator(FULL)
        brief, full = title.inner_text(), doc.inner_text()
        amounts = [number(v) for v in title.locator("dd").all_inner_texts()]
        values = [number(v) for v in doc.locator("[data-quote-outcome] dd").all_inner_texts()]
        self.steps[-1].update(brief=brief, full=full, metrics=amounts, document_metrics=values)
        self.check(tag + "一个摘要", title.count(), 1)
        self.check(tag + "无初始滚动", self.steps[-1]["scrollY"], 0)
        self.check(tag + "完整摘要首屏", buttons["brief"]["view"], True)
        self.check(tag + "摘要无遮挡", buttons["brief"]["overlap"], False)
        self.check(tag + "首屏按钮与全文顺序",
                   buttons["brief"]["box"][3] <= buttons["back"]["box"][1] < buttons["report"]["box"][1], True)
        self.check(tag + "摘要与控制栏先于全文", p.evaluate("""()=>{
          const nodes=['[data-report-brief]','#controls','#results'].map(s=>document.querySelector(s));
          return nodes.slice(1).every((el,i)=>!!(nodes[i].compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING));
        }"""), True)
        self.check(tag + "唯一补数入口", p.locator(EDIT).count(), int(bool(need)))
        self.check(tag + "全文打印可用", p.locator('#results [data-report-command="print"]').is_visible(), True)
        self.check(tag + "全文复制可用", p.locator('#results [data-report-command="copy"]').is_visible(), True)
        self.check(tag + "原报告待办保留", doc.locator("[data-report-tasks]").count(), 1)
        if need:
            self.usable(tag + "未补前原入口", buttons["edit"])
            self.usable(tag + "补数下方明细", buttons["details"])
            self.usable(tag + "补数下方返回", buttons["back"])
            if not buttons["edit"]:
                raise AssertionError(f"{tag} 期望唯一补数入口 {need}，实际摘要 {brief!r}")
            self.check(tag + "待补项目", p.locator(EDIT).get_attribute("data-target"), need)
            self.check(tag + "缺项不推算差额", title.locator(".brief-change").count(), 0)
            self.check(tag + "缺项仍待补", "待补" in "".join(values), True)
            self.check(tag + "不把空项当零", amounts, ["17040"] if need == EXTRA else [])
            return buttons
        self.usable(tag + "明细", buttons["details"])
        self.usable(tag + "上一步", buttons["back"])
        self.check(tag + "摘要与全文余款", amounts, [v.lstrip("-") for v in values])
        self.verify(tag, brief, full, amounts, values)
        return buttons

    def verify(self, tag, brief, full, amounts, values):
        case = self.case
        if case == "demo":
            self.check(tag + "示例显著", "模拟" in brief and "模拟" in full, True)
            self.check(tag + "示例原金额", amounts, ["20000", "24000"])
            self.check(tag + "示例差额与门槛", all(v in number(brief) for v in ("多留4000", "44%", "高17500")), True)
            return
        if case == "lines":
            self.check(tag + "分项依据仍待核", "密封轴承" in full and "待补" in full and "待算" in full, True)
        agreed = case != "target"
        basis = "已成交价" if agreed else "客户目标价"
        self.check(tag + "价格口径", basis in brief and basis in full, True)
        self.check(tag + "不混用目标与成交", ("客户目标价" if agreed else "已成交价") in brief, False)
        price = 120000 if agreed else 118000
        normal = price - int(self.costs[DIRECT]) - int(self.costs[DUTY])
        expected = [normal]
        if case != "pack":
            relieved = price - int(self.costs[DIRECT]) - int(self.costs[EXTRA])
            expected.append(relieved)
            delta = relieved - normal
            variation = ("多留" if delta > 0 else "少留") + str(abs(delta)) if delta else "持平"
            self.check(tag + "差额与方向", variation in number(brief), True)
            self.check(tag + "全文差额与方向", (variation if delta else "留下的钱相同") in number(full), True)
            rate = "33.93%" if agreed else "31.7%"
            threshold = number(self.page.locator(BRIEF + " .brief-rate").inner_text()).replace("31.70%", "31.7%")
            self.check(tag + "增值率与门槛价差", rate in threshold and str(price - 116480) in threshold, True)
            self.check(tag + "门槛差不计入贡献", str(price - 116480) in amounts, False)
        else:
            self.check(tag + "阻断不显示优惠余款", "全免" in brief or "按全免假设" in full, False)
            self.check(tag + "阻断原因", any(word in brief for word in ("不适用", "简单", "包装", "普通")), True)
        self.check(tag + "完整报告有符号金额", values, list(map(str, expected)))
        self.check(tag + "全文有相同售价及费用",
                   all(v + " 元" in full for v in [f"{price:,}", *(f"{int(n):,}" for n in self.costs.values())]), True)
        self.check(tag + "摘要绝对额", amounts, [str(abs(v)) for v in expected])
        self.check(tag + "亏损按缺口标明", brief.count("有缺口"), sum(v < 0 for v in expected))

    def printing(self, tag):
        p = self.page
        before = p.locator(FULL + " [data-quote-outcome]").inner_text()
        p.emulate_media(media="print")
        try:
            expect(p.locator(FULL)).to_be_visible()
            text = p.locator(FULL + " [data-quote-outcome]").inner_text()
            self.capture(tag, metrics=text)
            self.check(tag + "打印不重复摘要", p.locator(BRIEF).is_visible(), False)
            self.check(tag + "不打印操作区", p.locator("#controls:visible,.concl-actions:visible").count(), 0)
            self.check(tag + "打印原报告数字", number(text), number(before))
        finally:
            p.emulate_media(media="screen")

    def run(self):
        p = self.page
        self.enter()
        if self.case == "pending":
            self.generate("明细待核")
            buttons = self.read("单价缺数量", "sale")
            self.check("内销明细待核", "明细待核对" in self.steps[-1]["full"], True)
            brief = self.steps[-1]["brief"]
            self.check("摘要直接指出数量待补", "数量" in brief and "费用请填" not in brief, True)
            self.check("单价缺数量时纠正入口点明数量", "数量" in p.locator(EDIT).inner_text(), True)
            self.check("缺项先补数后看明细", p.evaluate("""([edit,more])=>{
              const background=s=>getComputedStyle(document.querySelector(s)).backgroundColor;
              return background(edit)!=='rgba(0, 0, 0, 0)' && background(more)==='rgba(0, 0, 0, 0)';
            }""",[EDIT,DETAILS]),True)
            self.check("未出具达标价差", p.locator(BRIEF + " .brief-rate").count(), 0)
            self.tap("回内销价核对", EDIT, buttons["edit"])
            expect(p.locator("body")).to_have_attribute("data-page", "4")
            missing = p.locator('[data-line-field="quantity"]')
            expect(missing).to_be_visible()
            expect(missing).to_be_focused()
            expect(missing).to_have_value("")
            self.check("直接回到数量并显示本行单价币种", "120 CNY" in p.locator(".doc-step-head").inner_text(), True)
            self.check("不打开无关的整批价格口径", p.locator('[data-value="sale"]').is_visible(), False)
            self.screen("从报告直达数量", qty='[data-line-field="quantity"]')
            expect(missing).to_be_focused()
            self.check("挂载填写提示后仍关联原数量栏", missing.evaluate("""el=>
                el.labels.length===1&&el.labels[0].control===el&&
                !!el.labels[0].closest('.question-help-line')?.querySelector('.question-help-trigger')"""), True)
            p.locator("[data-doc-prev]").click()
            unit = p.locator('[data-line-field="unitPrice"]')
            expect(unit).to_be_visible()
            self.check("回到单据原单价", unit.input_value(), "120")
            self.screen("待核单据保留", unit='[data-line-field="unitPrice"]')
            p.locator("[data-doc-next]").click()
            qty = p.locator('[data-line-field="quantity"]')
            expect(qty).to_be_visible()
            self.check("本批数量保持未填", qty.input_value(), "")
            self.screen("回到本批数量", qty='[data-line-field="quantity"]')
            p.locator("[data-doc-prev]").click()
            expect(unit).to_have_value("120")
            p.locator("details[data-doc-options] > summary").click()
            p.locator('[data-action="direct-cny"]').click()
            p.locator('[data-value="sale"]').fill("120000")
            p.locator('#progress [data-step="7"]').click()
            expect(p.locator("body")).to_have_attribute("data-page", "7")
        if self.case in ("fees", "sale"):
            for key in (list(self.costs) if self.case == "fees" else ["sale"]):
                tag = "待补" + key
                self.generate(tag)
                buttons = self.read(tag, key)
                if key in ("sale", DIRECT):
                    self.printing(tag + "打印媒体")
                    buttons = self.screen(tag + "恢复", edit=EDIT)
                self.tap(tag + "补数", EDIT, buttons["edit"])
                expect(p.locator("body")).to_have_attribute("data-page", "7")
                target = p.locator(f'[data-value="{key}"]')
                expect(target).to_be_visible()
                expect(target).to_be_focused()
                self.check(tag + "原字段为空", target.input_value(), "")
                self.screen(tag + "同单回填", field=f'[data-value="{key}"]')
                if key == "sale":
                    p.locator("[data-sale-basis]").select_option("agreed")
                    target.fill("120000")
                    p.locator("[data-quote-cost]").click()
                else:
                    target.fill(self.costs[key])
        self.generate("最终")
        self.read("首屏")
        self.printing("打印媒体")
        if self.case in ("agreed", "fees", "target", "saved"):
            p.reload(wait_until="domcontentloaded")
            expect(p.locator("body")).to_have_attribute("data-page", "8")
            self.read("刷新")
        back = self.screen("返回前", back=BACK)["back"]
        self.tap("返回", BACK, back)
        expect(p.locator("body")).to_have_attribute("data-page", "7")
        self.screen("返回报价", report=NEXT)
        if self.case != "demo":
            restored = {k: reveal_quote_field(p, k).input_value() for k in self.costs}
            self.check("返回后所有费用", restored, self.costs)
            sale = reveal_quote_field(p, "sale")
            self.check("返回后售价和口径", [sale.input_value(), p.locator("[data-sale-basis]").input_value()],
                       ["118000", "target"] if self.case == "target" else ["120000", "agreed"])
        if self.case == "agreed":
            p.locator("[data-quote-cost]").click()
            self.generate("再进")
            details = self.screen("进入明细前", details=DETAILS)["details"]
            self.tap("查看测算明细", DETAILS, details)
            expect(p.locator("[data-order-bar] > strong")).to_have_text("加工增值明细")
            self.capture("已打开本单明细", text=p.locator("[data-order-bar]").inner_text())
            self.check("明细定位", urlsplit(p.url).fragment, "calc")
            self.check("明细原编号", order(p), self.data["order"])
            p.locator("[data-order-bar] a.wb-resume").click()
            expect(p.locator("body")).to_have_attribute("data-page", "8")
            self.read("从明细返回")


def exercise(browser, folder, width, case):
    proof = folder / f"{width}-{case}"
    proof.mkdir()
    data = dict(width=width, case=case, story=FORM["STORIES"]["missing" if case == "sale" else "agreed"],
                script=SCRIPT, browser=browser.version,
                errors=[], assets={}, checks=[], steps=[], blocked={}, external=0, private=0)
    p = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    p.set_default_timeout(7500)
    QA["serial_assets"](p.context, data)

    def observe(req):
        path = urlsplit(req.url).path
        local = req.url.startswith(BASE)
        if not local:
            data["external"] += 1
        if not local or req.method not in {"GET", "HEAD"} or path not in AUTO["PUBLIC"]:
            key = req.method + " " + (path if local else "off-origin")
            data["blocked"][key] = data["blocked"].get(key, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if data["story"] in packet or json.dumps(data["story"])[1:-1] in packet:
            data["private"] += 1

    p.context.on("request", observe)
    walk = Report(p, proof, data)
    try:
        walk.run()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not p.is_closed():
            walk.capture("执行异常", body=p.locator("body").inner_text()[:2400])
    finally:
        p.context.close()
        walk.check("未请求外站", data["external"], 0)
        walk.check("未发送原句", data["private"], 0)
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        QA["save"](proof / "result.json", data)
    print(width, case, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, case=case, status=data["status"], failed=failed, order=data.get("order"),
                checks=len(data["checks"]), shots=len(data["steps"]), file=proof.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(390, 1440), default=[390, 1440])
    parser.add_argument("--cases", nargs="+", choices=CASES, default=CASES)
    args = parser.parse_args()
    if FORM["ui"].BASE != BASE or FORM["UX"]["BASE"] != BASE:
        raise SystemExit("仅允许本机 8875")
    if FORM["STORIES"]["agreed"] != STORY or FORM["FEES"] != FEES:
        raise SystemExit("公共准备的原题或费用已变化，先核对基准")
    folder = ROOT / "artifacts" / (datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f") + f"-{os.getpid()}")
    folder.mkdir()
    print(folder, flush=True)
    index = dict(script=SCRIPT, runs=[], status="RUNNING")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(args.cases):
                    index["runs"].append(exercise(browser, folder, width, case))
                    QA["save"](folder / "index.json", index)
        finally:
            browser.close()
    ok = all(r["status"] == "PASS" for r in index["runs"])
    index["status"] = "PASS" if ok else "FAIL"
    QA["save"](folder / "index.json", index)
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
