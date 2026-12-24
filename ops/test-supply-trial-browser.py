"""TASK-027. Isolated 8875 Chrome tests for temporary factory-delivery assumptions."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
ROOT = OPS.parent
HELP = runpy.run_path(str(OPS / "test-import-offers-help-browser.py"))
SUPPLY = HELP["SUPPLY"]
BASE, OFFER, STEPS, STORY = (SUPPLY[k] for k in ("BASE", "OFFER", "STEPS", "STORY"))
QA, AUTO, AMOUNT, OPEN = (SUPPLY[k] for k in ("QA", "AUTO", "AMOUNT", "OPEN"))
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()
FIELDS = {"trial": [], "expedite": ["side", "fee", "days"], "late": ["daily"], "cash": ["funds"]}
UNITS = {"side": "哪家", "fee": "整批加急费（元）", "days": "第几天", "daily": "每晚一天另付（元）",
         "funds": "现金（元）"}
HIT = """el=>{
 const box=el.getBoundingClientRect(), modal=el.closest('dialog').getBoundingClientRect(), blocked=[];
 for(const v of [.15,.50,.85]) for(const u of [.12,.50,.88]){
   const x=box.left+box.width*u, y=box.top+box.height*v, top=document.elementFromPoint(x,y);
   if(!el.contains(top))blocked.push({x,y,by:top?.id||top?.className||top?.tagName||"outside"});
 }
 const inside=box.left>=Math.max(0,modal.left)&&box.right<=Math.min(innerWidth,modal.right)
    &&box.top>=Math.max(0,modal.top)&&box.bottom<=Math.min(innerHeight,modal.bottom);
 return {inside,rect:box.toJSON(),blocked,hits:9-blocked.length,disabled:!!el.disabled};
}"""


def offline():
    data = HELP["oracle"]()
    remaining = [60000 - data["expected"][k][4] for k in ("A", "B")]
    if remaining != [41388, -8160] or [s["totalB"] for s in data["scenarios"]] != [74860, 75360, 75460]:
        raise AssertionError("原始比价单或试算口径变化")
    data.update(remaining=remaining, trialScript=SCRIPT)
    return data


def plain(value):
    return re.sub(r"[\s,，]", "", value)


class Trial(SUPPLY["Offers"]):
    ask = QA["Run"].ask
    close_chat = QA["Run"].close_chat

    def same_order(self, tag):
        self.check(tag + "仍为同号", SUPPLY["order_id"](self.page), self.data["order"])
        self.check(tag + "未带入主单", self.page.locator(AMOUNT).input_value(), "")
        self.check(tag + "单个助手", self.page.locator("#tariff-companion").count(), 1)
        self.check(tag + "原助手节点", self.assistant.evaluate(
            "el=>el===document.querySelector('#tariff-companion')"), True)
        self.check(tag + "助手在比价窗口", self.dialog.locator("#tariff-companion").is_visible(), True)

    def input(self, key):
        return self.dialog.locator(f'[data-trial-field="{key}"]')

    def frame(self, tag, step, values):
        self.step(step)
        self.page.wait_for_timeout(340)
        self.same_order(tag)
        inputs = self.dialog.locator("input:visible, select:visible, textarea:visible").evaluate_all(
            """els=>els.filter(e=>!e.closest('#tariff-companion')).map(e=>({
              key:e.dataset.trialField||e.dataset.offerField||e.name||e.id||e.tagName,
              value:e.value,label:e.closest('label')?.innerText||''
            }))""")
        self.data["panels"].append(dict(tag=tag, step=step, controls=inputs))
        self.check(tag + "最多三问", len(inputs) <= 3, True)
        self.check(tag + "可见栏", [c["key"] for c in inputs], FIELDS[step])
        self.check(tag + "临时值", {c["key"]: c["value"] for c in inputs}, dict(values))
        for field in inputs:
            key = field["key"]
            self.check(tag + key + "单位", UNITS[key] in field["label"], True)
            self.hit(tag + key, self.input(key))
        overflow = self.dialog.evaluate("e=>Math.max(e.scrollWidth-e.clientWidth, document.documentElement.scrollWidth-innerWidth)")
        self.check(tag + "无横向溢出", overflow <= 1, True)
        text = self.dialog.locator(".offer-card").inner_text()
        answer = self.dialog.locator("[data-trial-answer]").inner_text() if step != "trial" else ""
        self.capture(tag, step=step, text=text, controls=inputs, answer=answer, overflow=overflow,
                     invitation=self.dialog.locator(".companion-invitation").is_visible())
        return answer

    def hit(self, tag, field):
        expect(field).to_be_visible()
        reading = field.evaluate(HIT)
        self.data["hits"].append(dict(tag=tag, **reading))
        self.check(tag + "九点可操作", reading["inside"] and reading["hits"] == 9 and not reading["disabled"], True)
        return reading

    def click(self, tag, field):
        self.page.wait_for_timeout(225)
        reading = self.hit(tag, field)
        if reading["hits"] == 9 and reading["inside"] and not reading["disabled"]:
            rect = reading["rect"]
            pointer = self.page.touchscreen.tap if self.data["width"] == 390 else self.page.mouse.click
            pointer(rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2)
        else:
            # Keep the failed first-view check. A normal click may still reach later independent checks.
            self.capture(tag + "点击位置", position=reading)
            field.click()

    def go(self, key, tag):
        target = self.dialog.locator(f'[data-offer-go="{key}"]:visible')
        self.click(tag, target)
        self.step(key)

    def result(self, tag):
        self.step("result")
        self.same_order(tag)
        table = self.dialog.locator("table:visible").inner_text()
        if "table" not in self.data:
            self.data["table"] = table
        self.check(tag + "原报价表逐字一致", table, self.data["table"])
        self.decision(tag)

    def rush(self, tag, text, index):
        compact = plain(text)
        row = self.fixture["scenarios"][index]
        for k, valid in HELP["evidence"](index+2, text, self.fixture).items():
            self.check(tag + k, valid, True)
        self.check(tag + "乙整批增费", "乙另付" + str(row["extra"]) + "元" in compact, True)
        self.check(tag + "第20天无余量", "第20天验收" in compact and "当天到期" in compact, True)
        self.check(tag + "持平线", "1140元" in compact and "持平" in compact, True)
        self.check(tag + "未改价提示", "原报价未改" in compact, True)
        self.check(tag + "未累加", "76360元" in compact or "2500元" in compact, False)

    def late(self, tag, text):
        for k, valid in HELP["evidence"](4, text, self.fixture).items():
            self.check(tag + k, valid, True)
        for token in ("按原交期", "假设", "我方承担800元", "不计加急", "甲按期", "75000元", "乙晚2天",
                      "1600元", "75460元", "460元", "责任"):
            self.check(tag + token, token in plain(text), True)

    def cash(self, tag, text):
        for token in ("60000元", "甲先付18612元", "还余41388元", "乙先付68160元", "还差8160元", "余款"):
            self.check(tag + token, token in plain(text), True)
        self.check(tag + "仅首笔", "到厂合计" in text, False)

    def menu(self):
        self.go("trial", "进入试算")
        self.frame("三个可选问题", "trial", {})
        self.check("恰三种试算", self.dialog.locator(".offer-test-menu button:visible").count(), 3)
        self.go("expedite", "进入加急")
        values = dict(side="", fee="", days="")
        self.check("未试算不推测", self.frame("加急初始", "expedite", values), "")
        self.input("side").select_option("B")
        self.input("fee").fill("1000")
        values.update(side="B", fee="1000")
        missing = self.frame("加急交期待核", "expedite", values)
        self.check("无交期仍可算成本", "74860元" in plain(missing), True)
        self.check("不沿用原22天", "确认" in missing and not re.search("当天到期|晚2天|第20天|第22天", plain(missing)), True)
        self.input("days").fill("20")
        values.update(days="20")
        for i, fee in enumerate(("1000", "1500")):
            if i:
                self.input("fee").fill(fee)
                values["fee"] = fee
            tag = "加急" + fee
            self.rush(tag, self.frame(tag, "expedite", values), i)
        self.go("trial", "换个问题")
        self.go("late", "进入逾期")
        self.frame("逾期初始", "late", {"daily": ""})
        self.input("daily").fill("800")
        self.late("原交期", self.frame("原交期逾期800", "late", {"daily": "800"}))
        self.go("trial", "再换一个问题")
        self.go("cash", "进入首付")
        self.frame("现金初始", "cash", {"funds": ""})
        self.input("funds").fill("60000")
        self.cash("现金", self.frame("六万元首付", "cash", {"funds": "60000"}))
        self.go("result", "返回两家原报价")
        self.result("试算返回")

    def dialogue(self):
        questions = [*HELP["QUESTIONS"][2:5], HELP["QUESTIONS"][7], "6万元"]
        for i, question in enumerate(questions):
            tag = "同一助手第" + str(i+1) + "问"
            reply = self.ask(tag, question)
            self.same_order(tag)
            self.check(tag + "来源", "本机" in reply["source"], True)
            self.check(tag + "原始报价", self.dialog.locator("table:visible").inner_text(), self.data["table"])
            self.check(tag + "原句顺序", self.dialog.locator(
                "#companion-panel .companion-turn .companion-question").all_inner_texts(), questions[:i+1])
            answer = reply["answer"]
            if i < 2:
                self.rush(tag, answer, i)
            elif i == 2:
                self.late(tag, answer)
            elif i == 3:
                self.check(tag + "未给现金先问", "多少" in answer and "60000" not in plain(answer), True)
            else:
                self.cash(tag, answer)
        self.close_chat()
        self.go("trial", "从原表看假设")
        self.go("cash", "回看助手现金假设")
        self.cash("对话回读", self.frame("对话转试算", "cash", {"funds": "60000.00"}))
        self.check("六万元折合元", SUPPLY["same_value"](self.input("funds").input_value(), "60000"), True)

    def reopen(self, tag, refresh=False):
        if refresh:
            self.go("trial", "刷新前进入试算")
            self.go("cash", "刷新前重填现金")
            self.input("funds").fill("60000")
            self.cash("刷新前", self.frame("刷新前现金", "cash", {"funds": "60000"}))
            self.page.reload(wait_until="domcontentloaded")
            expect(self.page.locator(AMOUNT)).to_be_visible()
            self.assistant = self.page.locator("#tariff-companion").element_handle()
        else:
            self.click(tag + "退出", self.dialog.locator("[data-offers-close]"))
            expect(self.dialog).not_to_be_attached()
        self.check(tag + "主单仍空", self.page.locator(AMOUNT).input_value(), "")
        self.check(tag + "原助手归位", self.assistant.evaluate(
            "el=>el===document.querySelector('#tariff-companion')"), True)
        self.capture(tag + "主单", text=self.page.locator("#work").inner_text())
        self.page.locator(OPEN).click()
        self.step("result")
        self.go("trial", tag + "重开试算")
        self.go("cash", tag + "重开首付")
        answer = self.frame(tag + "已清空", "cash", {"funds": ""})
        self.check(tag + "无陈旧结论", answer, "")
        self.go("result", tag + "回原报价")
        self.result(tag + "重开结果")

    def run(self):
        self.data["hits"] = []
        self.fixture = offline()
        self.enter()
        self.assistant = self.page.locator("#tariff-companion").element_handle()
        for name in STEPS:
            if name == "result":
                break
            self.fill(name, OFFER)
            self.dialog.locator("[data-offer-next]").click()
        self.result("原报价")
        self.menu()
        self.dialogue()
        self.reopen("关闭后")
        self.reopen("刷新后", refresh=True)
        for name in STEPS:
            self.jump(name)
            self.inspect("回读" + name, name)
            for key in STEPS[name]:
                expect(self.field(key)).to_be_visible()
                self.check("原始值" + key, SUPPLY["same_value"](self.field(key).input_value(), OFFER[key]), True)
        self.result("原始字段回读")
        self.click("退出比价", self.dialog.locator("[data-offers-close]"))
        expect(self.dialog).not_to_be_attached()
        self.check("主单金额无变化", self.page.locator(AMOUNT).input_value(), "")
        self.page.locator('#progress [data-step="0"]').click()
        expect(self.page.locator("#story")).to_be_visible()
        self.check("原始业务未改", self.page.locator("#story").input_value(), STORY)
        self.check("原单编号未改", SUPPLY["order_id"](self.page), self.data["order"])
        self.capture("试算后首页原话", story=self.page.locator("#story").input_value())


def exercise(browser, proof, width):
    folder = proof / str(width)
    folder.mkdir()
    data = dict(width=width, height=844, story=STORY, script=SCRIPT, browser=browser.version,
                steps=[], panels=[], checks=[], errors=[], blocked={}, external=0, sensitive=0,
                assets={}, started=datetime.now().isoformat())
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
        if any(v in packet or json.dumps(v)[1:-1] in packet for v in
               (STORY, OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"])):
            data["sensitive"] += 1

    p.context.on("request", observe)
    run = Trial(p, folder, data)
    try:
        run.run()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not p.is_closed():
            run.capture("执行异常", body=p.locator("body").inner_text()[:2000])
    finally:
        p.context.close()
        run.check("没有外站请求尝试", data["external"], 0)
        run.check("没有发送原句货物和地点", data["sensitive"], 0)
        visited = {row["step"] for row in data["panels"]}
        run.check("完整走完十二步和四个试算页面", sorted(visited), sorted([*STEPS, *FIELDS]))
        if any(c["ok"] != (c["actual"] == c["expected"]) for c in data["checks"]):
            data["errors"].append("断言真值和证据不一致")
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        data["finished"] = datetime.now().isoformat()
        QA["save"](folder / "result.json", data)
    print(width, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, order=data.get("order"), file=folder.name + "/result.json", failed=failed,
                status=data["status"], shots=len(data["steps"]), checks=len(data["checks"]),
                observations=len(data["panels"]), maxVisible=max((len(s["controls"]) for s in data["panels"]), default=0))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline-check", action="store_true")
    parser.add_argument("--widths", type=int, nargs="+", choices=(390, 1440), default=[390, 1440])
    args = parser.parse_args()
    if BASE != "http://127.0.0.1:8875/":
        raise SystemExit("仅允许本机 8875")
    proof = ROOT / "artifacts" / (datetime.now().strftime("task027-qa-%Y%m%d-%H%M%S%f") + f"-{os.getpid()}")
    proof.mkdir()
    print(proof, flush=True)
    QA["save"](proof / "offline.json", offline())
    print("PASS offline fixtures only", flush=True)
    if args.offline_check:
        return 0
    index = dict(status="RUNNING", script=SCRIPT, runs=[])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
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
