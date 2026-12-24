"""复用出口询单逐屏审查。旧路径标红后继续，下载只保存到本次隔离证据目录。"""
import argparse
from datetime import datetime
from pathlib import Path
import re
import runpy
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


SALES = runpy.run_path(str(Path(__file__).with_name("audit-export-journey.py")))
BASE, UX, write = SALES["BASE"], SALES["UX"], SALES["write"]
LETTER = '[data-eq-task="letter"]'
FUNDS = dict(deposit="20", funds="60000")


def amounts(text, *expected):
    # 2,580 也是 62,580 的尾部，不能用包含关系证明缺口独立出现。
    numbers = re.findall(r"(?<![\d.])\d+(?:,\d{3})*(?:\.\d+)?", text)
    whole = {n.replace(",", "").split(".")[0] for n in numbers if not n.partition(".")[2].strip("0")}
    return all(str(n) in whole for n in expected)


def direct(row, key):
    button = next((a for a in row["actions"] if a["key"] == key), None)
    if not button or not row["scrollArea"]:
        return False
    left, top, right, bottom = button["box"]
    x, y, end_x, end_y = row["scrollArea"]["rect"]
    return (button["inView"] and button["hits"] == 9 and not button["overlap"] and
            x <= left < right <= end_x and y <= top < bottom <= end_y)


class Resume(SALES["Audit"]):
    def start(self):
        p = self.p
        p.goto(BASE+"?journey=new", wait_until="domcontentloaded")
        self.data["skippedFilm"] = SALES["skip_opening"](p)
        p.locator("#story").fill(SALES["STORY"])
        expect(p.locator("#story")).to_have_value(SALES["STORY"])
        expect(p.locator('[data-story-line="export"]')).to_have_attribute("aria-pressed", "true")
        self.click("story", '#controls [data-action="routes"]')
        p.wait_for_url("**/routes.html?order=*")
        self.oid = parse_qs(urlsplit(p.url).query)["order"][0]
        self.data["order"] = self.oid
        self.task("landing", "quote", "batch")
        self.advance("quantity", "price", dict(qty="600", unit="只"))
        self.advance("price", "cost", dict(currency="EUR", price="20", fx="7.80"))
        self.advance("cost", "routeA", dict(goods="72000", common="2400", target="12"))
        self.advance("route-A", "result", SALES["A"])
        self.task("only-A", "timing", "time")
        self.advance("timing", None, dict(deadline="16", daysA="14", daysB="16"))
        step = self.shot("after-time")["step"]
        self.check("A 已填，交期下一步直接进入 B", step == "routeB")
        if step == "routeA":
            self.advance("repeated-A", "routeB", SALES["A"])
            self.check("重过 A 时保留原值", not any(v["changed"] for v in self.writes if v["tag"] == "repeated-A"))
        self.advance("route-B", "result", SALES["B"])
        row = self.shot("delivery", LETTER)
        summary = (row["summary"] or {}).get("text", "")
        first = re.split(r"[。！？\n]", summary.strip(), maxsplit=1)[0]
        self.data["firstSentence"] = first
        self.check("交期首句有 B、16 天和无缓冲", bool(
            re.search(r"广东经海南集拼|方案\s*B|\bB\b", first) and
            re.search(r"(?<!\d)16\s*天", first) and re.search(r"没有缓冲|无缓冲|缓冲\D{0,3}0\s*天", first)))
        self.check("交期首句有 12,300 毛利", "毛利" in first and amounts(first, 12300))
        self.check("B 明细毛利仍为 12,300", amounts(self.breakdown("decision"), 12300))

    def copy(self, tag):
        # 首次点击可能让浏览器自动滚动。两个按钮都从同一张点击前的快照取值。
        row = self.shot(tag+"-ready", "#letter-copy")
        if tag == "again":
            warning = self.p.locator("#letter-warning")
            expect(warning).to_be_visible()
            note = self.data["reviewedFunding"] = warning.inner_text()
            self.check("复核后两种首款时点各自显示差额", amounts(note, 2580, 21300)
                       and "首款" in note and "已含" in note and "成本先付" in note)
            self.check("预付比例没有改成试算值", "20%" in note and "25%" not in note)
        self.check(tag+" 复制在页面滚动区内且 9/9", direct(row, "letter-copy"))
        self.check(tag+" 下载在页面滚动区内且 9/9", direct(row, "letter-download"))
        text = super().copy(tag)
        if tag == "again":
            actions = self.clicks[self.data["beforeResume"]:]
            self.data["resumeActions"] = [item["tag"] for item in actions]
            self.check("返回、显式复核、复制共三次", self.data["resumeActions"] ==
                       ["resume", "resume-review", "again-copy"])
        with self.p.expect_download() as event:
            self.click(tag+"-download", "#letter-download")
        dest = self.folder / (tag+"-download.txt")
        event.value.save_as(dest)
        self.check(tag+" 下载和复制逐字一致", dest.read_bytes().decode("utf-8-sig") == text)
        self.check(tag+" 不携带试算假设", "25%" not in text and "2,100" not in text)
        self.check(tag+" 不带入内部资金数", not any(amounts(text, n) for n in (2580, 21300, 62580, 60000)))
        return text

    def funding(self):
        self.click("leave-preview", "#eq-home", "home")
        self.task("saved", "result", "result")
        self.task("choose-funding", "funding", "funding")
        self.shot("before-funds", "#eq-next")
        self.advance("funds", "result", FUNDS)
        row = self.shot("cash", LETTER)
        self.check("资金结果显示缺口 2,580", amounts((row["summary"] or {}).get("text", ""), 2580))
        self.check("资金明细保留 B 成本、毛利、自筹及缺口", amounts(
            self.p.locator("#eq-result-B").text_content(), 81300, 12300, 62580, 2580))

    def resume(self):
        self.data["beforeResume"] = len(self.clicks)
        self.click("resume", LETTER)
        row = self.shot("after-resume")
        self.check("资金结果直接回到预览", row["step"] == "preview")
        if row["step"] == "recipient":
            self.advance("again-recipient", "cargo", dict(kind="customer", lang="zh"), "letter-")
            self.advance("again-cargo", "offer", SALES["CARGO"], "letter-")
            self.advance("again-offer", "terms", SALES["OFFER"], "letter-")
            self.advance("again-terms", "preview", SALES["TERMS"], "letter-")
            self.check("旧路径十栏不重填", not any(
                v["changed"] for v in self.writes if v["tag"].startswith("again-")))
        review = self.shot("before-review", "#letter-review")
        self.check("资金变化要求显式复核", bool(review["primary"]))
        self.check("显式复核在页面滚动区内且 9/9", direct(review, "letter-review"))
        self.check("复核前不可复制下载", not self.p.locator("#letter-copy, #letter-download").evaluate_all(
            "els=>els.some(el=>el.getClientRects().length && !el.disabled)"))
        if review["primary"]:
            self.click("resume-review", "#letter-review", "preview")
        return self.copy("again")

    def edit_route(self):
        # 在三步计数及客户件检查之后实际改费、读回、复原，避免影响前面的报价依据。
        for tag, old, new in (("edit", "4200", "4300"), ("restore", "4300", "4200")):
            self.click(tag+"-jump", "#eq-jump > summary")
            self.click(tag+"-open", '[data-eq-step="routeA"]', "routeA")
            self.check(tag+" A 费用读回", self.p.locator("#eq-feeA").input_value() == old)
            self.advance(tag+"-fee", None, dict(feeA=new))
            self.shot(tag+"-saved")
        self.check("A 费用恢复到 4200", self.p.locator("#eq-feeA").input_value() == "4200")

    def run(self):
        self.start()
        first = self.reply_path("first")
        self.ask()
        self.check("20% 自筹和缺口分别列出", amounts(self.data["replies"][0]["answer"], 62580, 2580))
        self.check("25% 自筹和余额分别列出", amounts(self.data["replies"][1]["answer"], 57900, 2100))
        self.check("两句原话不改客户正文", first == self.p.locator("#letter-preview").inner_text())
        self.funding()
        self.check("资金复核前后客户原文不变", self.resume() == first)
        self.check("复核后垫资输入仍为本单原值", all(
            self.p.locator("#eq-"+key).input_value() == value for key, value in FUNDS.items()))
        self.edit_route()
        self.check("业务步骤至多三栏", max(len(s["fields"]) for s in self.rows) <= 3)
        self.check("无横向溢出", all(s["width"] <= s["viewport"][0] for s in self.rows))
        self.data["askedAgain"] = [v for v in self.writes if v["field"] in {
            "eq-qty", "eq-unit", "eq-currency", "eq-price", "eq-deadline", "eq-deposit", "eq-funds"
        } or v["tag"].startswith(("repeated-", "again-"))]


def run_width(browser, width, folder):
    folder.mkdir()
    errors = []
    page = UX["quote"]["isolated_page"](browser, width, BASE, errors)
    page.route("**/*", UX["serial_assets"])
    page.set_default_timeout(7000)
    page.add_init_script("""window.auditClipboard=Object.freeze({writeText:async text=>{window.auditText=text}});
      Object.defineProperty(navigator,'clipboard',{value:window.auditClipboard});""")
    audit = Resume(page, folder, errors)
    try:
        audit.run()
    except Exception as exc:
        errors.append(repr(exc)[:1000])
        if not page.is_closed():
            page.screenshot(path=folder / "failure.png", animations="disabled")
    finally:
        page.context.close()
    write(folder / "audit.json", audit.data)
    failed = [c["label"] for c in audit.data["checks"] if not c["ok"]]
    return dict(width=width, screens=len(audit.rows), checks=len(audit.data["checks"]),
                failed=failed, errors=errors, resumeActions=audit.data.get("resumeActions"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--widths", type=int, nargs="+", choices=(390, 1440), default=[390, 1440])
    widths = parser.parse_args().widths
    if BASE != "http://127.0.0.1:8875/" or UX["BASE"] != BASE:
        raise SystemExit("只允许本机 8875 静态白名单")
    folder = SALES["ROOT"] / "artifacts" / ("task027-ux-"+datetime.now().strftime("%H%M%S%f"))
    folder.mkdir(parents=True)
    print(folder.relative_to(SALES["ROOT"]), flush=True)
    log = dict(start=SALES["hashes"](), runs=[])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for width in dict.fromkeys(widths):
            result = run_width(browser, width, folder / str(width))
            log["runs"].append(result)
            log["end"] = SALES["hashes"]()
            write(folder / "index.json", log)
            print(result, flush=True)
        browser.close()
    if log["start"] != log["end"] or any(r["errors"] or r["failed"] for r in log["runs"]):
        raise SystemExit("验收未通过或文件有变化，详见本轮 index.json")


if __name__ == "__main__":
    main()
