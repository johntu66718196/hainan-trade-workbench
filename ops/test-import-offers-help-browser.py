"""TASK-027. Eight consecutive import-offer questions through the visible local assistant."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
SUPPLY = runpy.run_path(str(OPS / "test-import-offers-browser.py"))
QA, AUTO = SUPPLY["QA"], SUPPLY["AUTO"]
BASE = "http://127.0.0.1:8875/"
OFFER, STEPS, money = SUPPLY["OFFER"], SUPPLY["STEPS"], SUPPLY["money"]
QUESTIONS = (
    "哪家能按时到厂，便宜多少？",
    "首笔货款差多少？",
    "乙加急得加1000元，能在第20天验收，和甲比还划算吗？",
    "改成加1500元呢？",
    "如果晚到的违约金每天800元呢？",
    "合计里含了哪些费用？",
    "改价了吗？",
    "我手头的现金能付吗？",
)


def oracle():
    # Reuse the independent Decimal fixture, never the site's JavaScript calculator.
    data = SUPPLY["offline"]()
    a, b = (data["expected"][side] for side in ("A", "B"))
    late = max(0, -b[5])
    data["scenarios"] = [
        {"days": days, "extra": extra, "totalB": b[3]+extra, "BminusA": b[3]+extra-a[3]}
        for days, extra in ((20, 1000), (20, 1500), (int(OFFER["daysB"]), late*800))
    ]
    if [s["BminusA"] for s in data["scenarios"]] != [-140, 360, 460]:
        raise AssertionError(data["scenarios"])
    for case in data["scenarios"]:
        delta = case["BminusA"]
        for subject, other, signed in (("乙", "甲", delta), ("甲", "乙", -delta)):
            for word, valid in (("贵", signed > 0), ("便宜", signed < 0)):
                phrase = f"{subject}比{other}{word}{abs(delta)}元"
                if direction(phrase, delta) != valid:
                    raise AssertionError((phrase, delta))
    return data


def direction(plain, delta):
    # “乙比甲贵” describes 乙. Do not match “甲贵” inside it, or a separate first-payment sentence.
    cheaper, dearer = ("乙", "甲") if delta < 0 else ("甲", "乙")
    for side, other, words in ((cheaper, dearer, "低|少|便宜|省"), (dearer, cheaper, "高|贵|多")):
        pattern = rf"(?:(?<!比){side}|比{other})[^甲乙。；]{{0,20}}(?:{words})[^\d甲乙。]{{0,5}}{abs(delta)}(?!\d)"
        if re.search(pattern, plain):
            return True
    return False


def evidence(index, answer, fixture):
    """Report business facts separately from the verbatim replies for manual review."""
    plain = re.sub(r"[\s,，]", "", answer)
    amounts = money(answer)

    def mentions(pattern):
        return bool(re.search(pattern, plain))

    if index == 0:
        return {"甲按期": mentions(r"甲.{0,10}(?:按期|按时|余2天|提前2天|赶得上)"),
                "乙晚两天": mentions(r"乙[^。]{0,32}(?:晚|迟|超期)2天"),
                "乙较低": direction(plain, -1140), "差额": 1140 in amounts}
    if index == 1:
        return {"首笔差额": 49548 in amounts, "乙先付更多": direction(plain, 49548)}
    if 2 <= index <= 4:
        scenario = fixture["scenarios"][index-2]
        gap = abs(scenario["BminusA"])
        facts = {"乙新合计": scenario["totalB"] in amounts,
                 "与甲差额": gap in amounts, "差额方向": direction(plain, scenario["BminusA"])}
        if index == 4:
            facts.update({"原交期两天违约金": scenario["extra"] in amounts,
                          "区分加急或原交期": mentions(r"原(?:来|定|报价|交期|方案)|不加急|未加急|22天|若.{0,8}晚2天")})
        else:
            facts["加急到期条件"] = mentions(r"20天|没有缓冲|无缓冲|当天到期|(?:乙|加急)[^。]{0,16}(?:按时|按期|如期)")
        return facts
    if index == 5:
        return {k: mentions(v) for k, v in {
            "货款": "货款|货价", "国际运费": "运费|运输|运保", "保险": "保险|运保", "港杂": "港杂|港口",
            "到厂短驳": "短驳|到厂运费|内陆运", "共同验收": "共同|验收费", "另列税": "税"}.items()}
    if index == 6:
        return {"告知未改价": mentions(r"(?:没有|未|没|不曾|并非|不会).{0,8}(?:改|写|保存)|(?:原价|报价|原单).{0,6}(?:不变|保持|没动|未动)")}
    return {"现金待核": mentions(r"(?:现金|资金|余额|额度).{0,12}(?:未|缺|多少|待|不足以判断)|(?:补|填|核对|确认|不知道|告诉|没有).{0,12}(?:现金|资金|余额|额度)"),
            "未擅自确认能付": not mentions(r"肯定够|可以直接付|完全够付|资金充足|确定能付")}


class Conversation(SUPPLY["Offers"]):
    ask = QA["Run"].ask
    close_chat = QA["Run"].close_chat

    def run_questions(self, fixture):
        self.enter()
        for step in STEPS:
            if step == "result":
                break
            self.fill(step, OFFER)
            self.dialog.locator("[data-offer-next]").click()
        self.step("result")
        self.shot("原报价", "result")
        self.amounts("原报价", "到厂合计", ("75000", "73860"))
        self.amounts("原报价", "首笔货款", ("18612", "68160"))
        table = self.dialog.locator("table:visible")
        original = table.inner_text()
        for i, question in enumerate(QUESTIONS):
            tag = f"第{i+1}问"
            reply = self.ask(tag, question)
            answers = self.dialog.locator("#companion-panel .companion-turn .companion-question")
            self.check(tag+"连续原话", answers.all_inner_texts(), list(QUESTIONS[:i+1]))
            self.check(tag+"同单", SUPPLY["order_id"](self.page), self.data["order"])
            self.check(tag+"报价表未改", table.inner_text(), original)
            self.check(tag+"主单未采用", self.page.locator(SUPPLY["AMOUNT"]).input_value(), "")
            facts = evidence(i, reply["answer"], fixture)
            facts["本机来源"] = "本机" in reply["source"]
            for label, valid in facts.items():
                self.check(tag+label, valid, True)
            self.data["turns"].append(dict(**reply, facts=facts, shot=self.steps[-1]["shot"]))
        self.close_chat()
        self.shot("原句后回读", "result")
        self.page.reload(wait_until="domcontentloaded")
        expect(self.page.locator(SUPPLY["AMOUNT"])).to_have_value("")
        self.check("刷新同单", SUPPLY["order_id"](self.page), self.data["order"])
        self.page.locator(SUPPLY["OPEN"]).click()
        for step in STEPS:
            self.jump(step)
            for key in STEPS[step]:
                target = self.field(key)
                expect(target).to_be_visible()
                self.check("刷新原值 "+key, SUPPLY["same_value"](target.input_value(), OFFER[key]), True)
        self.check("刷新合计与首笔", table.inner_text(), original)
        self.shot("同号刷新", "result")


def exercise(browser, root, width, fixture):
    folder = root / str(width)
    folder.mkdir()
    data = dict(width=width, assets={}, steps=[], panels=[], turns=[], checks=[], errors=[],
                blocked={}, api=[], external=0, sensitive=0)
    page = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    page.set_default_timeout(8000)
    QA["serial_assets"](page.context, data)
    private = (*QUESTIONS, SUPPLY["STORY"], OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"])

    def observe(req):
        local = req.url.startswith(BASE)
        path = urlsplit(req.url).path
        if not local:
            data["external"] += 1
        if not local or req.method not in {"GET", "HEAD"} or path not in AUTO["PUBLIC"]:
            key = req.method + " " + (path if local else "off-origin")
            data["blocked"][key] = data["blocked"].get(key, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        if any(v in packet or json.dumps(v)[1:-1] in packet for v in private):
            data["sensitive"] += 1

    def response_seen(response):
        path = urlsplit(response.url).path
        if path.startswith("/api/"):
            data["api"].append([path, response.status])

    page.context.on("request", observe)
    page.context.on("response", response_seen)
    run = Conversation(page, folder, data)
    try:
        run.run_questions(fixture)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常")
    finally:
        page.context.close()
        run.check("八句原话", [t["question"] for t in data["turns"]], list(QUESTIONS))
        run.check("无外站请求尝试", data["external"], 0)
        run.check("无发送原句或供方信息尝试", data["sensitive"], 0)
        run.check("业务接口已拦截", all(status == 503 for _, status in data["api"]), True)
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        QA["save"](folder / "result.json", data)
    print(width, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, status=data["status"], failed=failed, file=f"{width}/result.json",
                turns=len(data["turns"]), checks=len(data["checks"]), order=data.get("order"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, nargs="+", choices=(390, 1440), default=[390, 1440])
    widths = parser.parse_args().widths
    folder = OPS.parent / "artifacts" / datetime.now().strftime("task027-ai-%Y%m%d-%H%M%S%f")
    folder.mkdir()
    print(folder, flush=True)
    fixture = oracle()
    QA["save"](folder / "offline.json", fixture)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            runs = [exercise(browser, folder, width, fixture) for width in dict.fromkeys(widths)]
            QA["save"](folder / "index.json", dict(browser=browser.version, runs=runs, questions=QUESTIONS,
                       script=sha256(Path(__file__).read_bytes()).hexdigest()))
        finally:
            browser.close()
    return max({"PASS": 0, "FAIL": 1, "ERROR": 2}[run["status"]] for run in runs)


if __name__ == "__main__":
    raise SystemExit(main())
