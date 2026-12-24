"""TASK-027. Local-only condition acceptance through the real import comparison journey."""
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
from route_step_ui import reveal_route_field

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
AUTO = QA["QUOTE"]
BASE = "http://127.0.0.1:8875/"
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。进口料件6.96万元，境内采购2万元，内销成交价12万元。"
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()
QUESTIONS = {
    "legal": {"yes": "是", "no": "不是", "unknown": "不确定"},
    "industry": {"yes": "属于", "no": "不属于", "unknown": "不确定"},
    "filing": {"yes": "已纳入备案", "no": "还没有", "unknown": "不确定"},
    "process": {"make": "另有生产加工", "pack": "仅简单处理", "unknown": "不确定"},
    "exceptions": {"clear": "均不涉及", "waived": "仅涉及加征且已全部获排除",
                   "hit": "涉及且未排除", "unknown": "不确定"},
    "regime": {"bonded": "保税进口", "zero": "零关税进口", "paid": "已全部缴清", "unknown": "部分已缴或不确定"},
}
PRICES = {"imported": "69600", "domestic": "20000", "sale": "120000"}
JUMP = "details[data-condition-jump]"
BODY = """els=>els.map(e=>{
  const r=e.getBoundingClientRect(), blocked=[];
  if(e.matches("button")){
    for(const u of [.12,.5,.88]) for(const v of [.15,.5,.85]){
      const x=r.left+u*r.width, y=r.top+v*r.height, top=document.elementFromPoint(x,y);
      if(!e.contains(top)) blocked.push({x,y,by:top?.id||top?.className||top?.tagName||"outside"});
    }
  }
  return {key:e.dataset.conditionRow||e.dataset.condition, answer:e.dataset.answer,
          label:e.querySelector('h3')?.innerText||e.innerText, current:e.dataset.current,
          pressed:e.getAttribute('aria-pressed'), box:r.toJSON(), blocked,
          inView:r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth};
})"""


def order(page):
    return parse_qs(urlsplit(page.url).query)["order"][0]


class Walk:
    # Share the recorder, never the invitation handler.
    check = QA["Run"].check
    capture = QA["Run"].capture
    ask = QA["Run"].ask
    close_chat = QA["Run"].close_chat

    def __init__(self, page, folder, record):
        self.page, self.folder, self.data = page, folder, record
        self.steps = record["steps"]

    def enter(self):
        p = self.page
        QA["COMMON"]["new_order"](p, BASE, STORY)
        self.data["order"] = order(p)
        self.capture("首页比较", text=p.locator("#entry").inner_text())
        if not self.data["baseline"]:
            self.amounts("首页带入", PRICES)
        p.locator("[data-route-check]").click()
        expect(p.locator("body")).to_have_attribute("data-page", "6")
        self.check("比较页回到同号", order(p), self.data["order"])

    def record(self, label):
        p = self.page
        p.wait_for_timeout(350)
        rows = p.locator("[data-condition-row]:visible").evaluate_all(BODY)
        buttons = p.locator("button[data-condition]:visible").evaluate_all(BODY)
        self.capture(label, rows=rows, buttons=buttons, work=p.locator("#work").inner_text(),
                     title=p.locator("#title").inner_text(), controls=p.locator("#controls").inner_text(),
                     scroll=p.evaluate("scrollY"), invitation=p.locator(".companion-invitation").is_visible(),
                     overflow=p.evaluate("document.documentElement.scrollWidth-innerWidth"))
        return self.steps[-1]

    def baseline(self):
        initial = self.record("旧版首屏")
        self.page.screenshot(path=self.folder / "旧版全页.png", full_page=True, animations="disabled")
        self.check("旧页应只呈现一题", len(initial["rows"]), 1)
        print(self.data["width"], len(initial["rows"]), len(initial["buttons"]), flush=True)

    def state(self, label, current, expected):
        p = self.page
        expect(p.locator("body")).to_have_attribute("data-page", "6")
        step = self.record(label)
        selected = p.locator("button[data-condition][aria-pressed=true]").evaluate_all(
            "els=>els.map(e=>[e.dataset.condition,e.dataset.answer])")
        step["selected"] = selected
        self.check(label + "同号", order(p), self.data["order"])
        self.check(label + "全部已选", sorted(selected), sorted([k, v] for k, v in expected.items()))
        self.check(label + "唯一题", [(r["key"], r.get("current")) for r in step["rows"]],
                   [(current, "true")] if current else [])
        self.check(label + "选项", [[b["key"], b["answer"], b["label"]] for b in step["buttons"]],
                   [[current, k, v] for k, v in QUESTIONS.get(current, {}).items()])
        self.check(label + "无横溢", step["overflow"], 0)
        summary = p.locator(JUMP + " > summary")
        expect(summary).to_be_visible()
        self.check(label + "进度", bool(re.search(rf"已答\s*{len(expected)}\s*/\s*6", summary.inner_text())), True)
        if current:
            self.check(label + "问句", "？" in step["rows"][0]["label"] if step["rows"] else False, True)
            help_button = p.locator(f'[data-condition-row="{current}"] .question-help-heading .question-help-trigger')
            self.check(label + "题目提示", help_button.is_visible(), True)
            self.check(label + "选项首屏九点", [b["answer"] for b in step["buttons"] if b["blocked"]], [])
            if current == "process":
                self.check(label + "原工序", "组装成水泵" in step["work"], True)
        else:
            entries = p.locator(JUMP + " [data-condition-open]:visible")
            step["review"] = entries.evaluate_all(
                "els=>Object.fromEntries(els.map(e=>[e.dataset.conditionOpen,e.innerText]))")
            self.check(label + "核对清单", sorted(step["review"]), sorted(QUESTIONS))
            for key, answer in expected.items():
                self.check(label + key + "回显", QUESTIONS[key][answer] in step["review"].get(key, ""), True)
        return step

    def quote(self, label):
        p = self.page
        p.locator('#controls [data-action="next"]').click()
        expect(p.locator("body")).to_have_attribute("data-page", "7")
        self.capture(label, title=p.locator("#title").inner_text(), work=p.locator("#work").inner_text())
        self.check(label + "同号", order(p), self.data["order"])

    def amounts(self, label, expected):
        values = {k: reveal_route_field(self.page, k).input_value() for k in PRICES}
        self.capture(label, amounts=values)
        self.check(label + "同号", order(self.page), self.data["order"])
        self.check(label + "三价", values, expected)

    def choose(self, key, answer):
        self.page.locator(f'button[data-condition="{key}"][data-answer="{answer}"]').click()

    def sequence(self):
        p = self.page
        self.state("初始", "legal", {})
        help_button = p.locator('[data-condition-row="legal"] .question-help-heading .question-help-trigger')
        help_button.click()
        tip = p.locator('[data-condition-row="legal"] .question-help-pop')
        expect(tip).to_be_visible()
        self.capture("查看生产主体填法", help=tip.inner_text())
        help_button.click()
        expect(tip).to_be_hidden()
        self.state("查看填法未作答", "legal", {})
        self.quote("六项留空仍可看报价")
        p.locator('#progress button[data-step="6"]').click()
        self.state("回看留空", "legal", {})
        expected = {}
        for key, answer, following in [
            ("legal", "yes", "industry"), ("industry", "unknown", "filing"),
            ("filing", "yes", "process"), ("process", "make", "exceptions"),
            ("exceptions", "clear", "regime"), ("regime", "paid", None),
        ]:
            # No jump here. Auto-advance itself is under test.
            self.choose(key, answer)
            expected[key] = answer
            step = self.state("选完" + key, following, expected)
        self.check("产业仍待核", "待核" in step["review"].get("industry", ""), True)
        reveal_condition(p, "industry")
        self.state("重看不确定", "industry", expected)
        self.choose("industry", "yes")
        expected["industry"] = "yes"
        self.state("更正产业", None, expected)
        reveal_condition(p, "filing")
        self.state("回看备案", "filing", expected)
        self.choose("filing", "yes")
        del expected["filing"]
        self.state("同选撤回备案", "filing", expected)
        self.choose("filing", "yes")
        expected["filing"] = "yes"
        self.state("重新核对完成", None, expected)
        p.reload(wait_until="domcontentloaded")
        self.state("刷新回看", None, expected)
        self.quote("完成后看报价")
        QA["COMMON"]["routes"](p)
        self.amounts("完税后比较", PRICES)
        note = reveal_route_field(p, "regime-note").inner_text()
        self.capture("完税监管", note=note)
        self.check("已全部缴清", "已全部缴清" in note, True)
        self.check("完税无清单选择", p.locator("#onList").is_visible(), False)

    def assistant(self):
        p = self.page
        self.state("初始未答", "legal", {})
        reveal_condition(p, "filing")
        self.state("跳到备案", "filing", {})
        self.ask("助手答是", "是")
        self.close_chat()
        expected = {"filing": "yes"}
        self.state("是只答备案", "legal", expected)
        reveal_condition(p, "industry")
        self.state("跳到产业", "industry", expected)
        self.ask("助手答不确定", "不确定")
        self.close_chat()
        expected["industry"] = "unknown"
        self.state("不确定只答产业", "legal", expected)
        reveal_condition(p, "process")
        self.state("工序未判定", "process", expected)
        self.ask("助手改金额", "把内销成交价改为 130000")
        self.close_chat()
        self.state("改金额不答工序", "process", expected)
        QA["COMMON"]["routes"](p)
        self.amounts("改价后比较", dict(PRICES, sale="130000"))
        p.locator("[data-route-check]").click()
        self.state("改价后回看未答", "legal", expected)

    def amount(self):
        """Verify an actual entry on the amount page independently of cross-page commands."""
        p = self.page
        self.state("金额录入前", "legal", {})
        self.choose("legal", "yes")
        self.state("生产主体已答", "industry", {"legal": "yes"})
        self.choose("industry", "unknown")
        expected = {"legal": "yes", "industry": "unknown"}
        self.state("备案待答", "filing", expected)
        sale = QA["COMMON"]["main_value"](p, 4, "sale")
        expect(sale).to_be_visible()
        self.capture("内销原金额", sale=sale.input_value())
        self.check("内销原值", sale.input_value(), PRICES["sale"])
        self.ask("内销页助手改金额", "把内销成交价改为 130000")
        self.close_chat()
        self.capture("内销页助手录入后", sale=sale.input_value())
        self.check("内销页改价生效", sale.input_value(), "130000")
        p.locator('#progress button[data-step="6"]').click()
        self.state("助手改价不代答", "filing", expected)
        sale = QA["COMMON"]["main_value"](p, 4, "sale")
        self.ask("陈述内销金额", "内销成交价13.5万元")
        self.close_chat()
        self.capture("内销陈述录入后", sale=sale.input_value())
        self.check("陈述改价生效", sale.input_value(), "135000")
        p.locator('#progress button[data-step="6"]').click()
        self.state("陈述金额不代答", "filing", expected)
        sale = QA["COMMON"]["main_value"](p, 4, "sale")
        self.check("陈述改价保留", sale.input_value(), "135000")
        sale.fill("140000")
        sale.press("Tab")
        self.capture("内销手工改金额", sale=sale.input_value())
        p.locator('#progress button[data-step="6"]').click()
        self.state("手工改金额不代答", "filing", expected)
        QA["COMMON"]["routes"](p)
        self.amounts("实际改价后比较", dict(PRICES, sale="140000"))


def exercise(browser, folder, width, case):
    baseline = case == "baseline"
    proof = folder / (str(width) if baseline else f"{width}-{case}")
    proof.mkdir()
    data = dict(width=width, case=case, story=STORY, baseline=baseline, script=SCRIPT, browser=browser.version,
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
        if STORY in packet or json.dumps(STORY)[1:-1] in packet:
            data["private"] += 1

    p.context.on("request", observe)
    walk = Walk(p, proof, data)
    try:
        walk.enter()
        {"baseline": walk.baseline, "assistant": walk.assistant, "sequence": walk.sequence,
         "amount": walk.amount}[case]()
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
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--baseline", action="store_true")
    cases = ("sequence", "assistant", "amount")
    modes.add_argument("--cases", nargs="+", choices=cases, default=cases)
    args = parser.parse_args()
    # On Windows, parallel launches can have identical wall-clock timestamps.
    folder = ROOT / "artifacts" / (datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f") + f"-{os.getpid()}")
    folder.mkdir()
    print(folder, flush=True)
    index = dict(baseline=args.baseline, script=SCRIPT, runs=[], status="RUNNING")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in dict.fromkeys(args.widths):
                for case in dict.fromkeys(["baseline"] if args.baseline else args.cases):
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
