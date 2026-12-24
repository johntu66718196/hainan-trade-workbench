"""TASK-027. 从同一笔虚构进口询单核对乙的双语补询、隔离复制和本地文本。"""
import argparse
from codecs import BOM_UTF8
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import traceback
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

SUPPLY = runpy.run_path(str(Path(__file__).with_name("test-import-offers-browser.py")))
AUTO, QA, BASE = SUPPLY["AUTO"], SUPPLY["QA"], SUPPLY["BASE"]
OFFER = SUPPLY["OFFER"]
SCRIPT = sha256(Path(__file__).read_bytes()).hexdigest()

# 在首次导航前安装。复制前再核对身份，替身失效就停止，不接触系统剪贴板。
CLIPBOARD = """(() => {
  const writes = [];
  const fake = Object.freeze({writeText: async text => {writes.push(text)}});
  Object.defineProperty(navigator, 'clipboard', {value: fake});
  Object.defineProperty(window, 'inquiryWrites', {
    value: () => navigator.clipboard === fake ? writes.slice() : null
  });
})()"""


class Inquiry(SUPPLY["Offers"]):
    def verify(self, tag, lang, deadline, late, missing):
        self.step("letterB")
        expect(self.dialog.locator("#offer-title")).to_contain_text("给乙")
        expect(self.dialog.locator(".offer-hint")).to_contain_text("不会发送")
        preview = self.dialog.locator("#offer-preview")
        expect(preview).to_be_visible()
        text = preview.text_content()
        name = tag + "-" + lang
        zh = lang == "zh"
        for part in (OFFER["item"], "1200 套", OFFER["place"],
                     "您好" if zh else "Dear Supplier",
                     deadline + (" 个自然日" if zh else " calendar days"),
                     "订单确认" if zh else "order confirmation",
                     "验收" if zh else "acceptance"):
            self.check(name + " 正文含 " + part, part in text, True)
        for part in (("最早", "单列加急费") if zh else ("earliest", "expediting fee separately")):
            self.check(name + " 逾期补问 " + part, part in text, late)
        for part in (("单价", "国际运费", "保险费") if zh else ("unit price", "international freight", "insurance")):
            self.check(name + " 报价缺项 " + part, part in text, missing)
        # 只放行货号、数量和要求天数，连甲港杂费与数量同为 1200 的重复值也能检出。
        self.check(name + " 数字只含公开需求", re.findall(r"\d+", text), ["6205", "2", "1200", deadline])
        private = (SUPPLY["STORY"], OFFER["labelA"], OFFER["labelB"], "甲", "乙", "USD", "JPY",
                   "CNY", "汇率", "内部", "垫资", "差价", "首付", "exchange rate", "advance payment")
        self.check(name + " 无内部信息", [v for v in private if v.casefold() in text.casefold()], [])
        overflow = self.dialog.evaluate("""d=>Math.max(d.scrollWidth-d.clientWidth,
            document.documentElement.scrollWidth-innerWidth)""")
        self.check(name + " 不横向溢出", overflow <= 1, True)
        self.check(name + " 保留原订单", SUPPLY["order_id"](self.page), self.data["order"])

        writes = self.page.evaluate("window.inquiryWrites()")
        if writes is None or len(writes) != len(self.data["letters"]):
            raise AssertionError("隔离剪贴板未就绪或出现额外复制")
        self.dialog.locator("[data-offer-copy]").click()
        expect(self.dialog.locator(".offer-status")).to_contain_text("草稿已复制，未发送")
        after = self.page.evaluate("window.inquiryWrites()")
        self.check(name + " 只复制当前草稿一次", after == writes + [text], True)
        with self.page.expect_download() as event:
            self.dialog.locator("[data-offer-save]").click()
        download = event.value
        self.check(name + " 浏览器本地生成", download.url.startswith("blob:" + BASE), True)
        self.check(name + " 对象与语言", download.suggested_filename, f"询价草稿-乙-{lang}.txt")
        path = self.folder / (name + ".txt")
        download.save_as(path)
        raw = path.read_bytes()
        self.check(name + " UTF-8 含签名且换行逐字节相同", raw == BOM_UTF8 + text.encode("utf-8"), True)
        self.check(name + " 三份正文相同", raw.decode("utf-8-sig") == after[-1] == text, True)
        self.check(name + " 保存不重复复制", self.page.evaluate("window.inquiryWrites()") == after, True)
        self.data["letters"].append(dict(name=name, preview=text, clipboard=after[-1], file=path.name,
                                         suggested=download.suggested_filename, sha256=sha256(raw).hexdigest()))
        self.capture(name, file=path.name, overflow=overflow)
        return text

    def compare(self, tag, deadline, late, missing=False):
        self.step("result")
        self.dialog.locator('[data-offer-letter="B"]').click()
        toggle = self.dialog.locator("[data-offer-language]")
        zh = self.verify(tag, "zh", deadline, late, missing)
        expect(toggle).to_have_text("English")
        toggle.click()
        en = self.verify(tag, "en", deadline, late, missing)
        expect(toggle).to_have_text("中文")
        toggle.click()
        self.check(tag + " 切回中文未改原文", self.dialog.locator("#offer-preview").text_content() == zh, True)
        self.dialog.get_by_role("button", name="返回比较", exact=True).click()
        self.step("result")
        return zh, en

    def revise(self, changes):
        for step, patch in changes.items():
            self.jump(step)
            self.fill(step, patch)
        self.jump("result")
        self.shot("更新结果-" + str(len(self.data["letters"])), "result")

    def run(self):
        self.page.add_init_script(CLIPBOARD)
        self.enter()
        for step in SUPPLY["STEPS"]:
            if step == "result":
                break
            self.fill(step, OFFER)
            self.dialog.locator("[data-offer-next]").click()
        result = self.shot("原始报价和内部差额", "result")
        self.amounts("原始报价", "到厂合计", ("75000", "73860"))
        self.check("比较页有内部差额", {1140, 49548} <= SUPPLY["money"](result), True)
        self.compare("原报价晚两天", "20", late=True)
        self.revise({"priceB": {"priceB": ""}, "carriageB": {"freightB": "", "insuranceB": ""}})
        self.compare("撤回乙单价运保", "20", late=True, missing=True)
        self.revise({"priceB": {"priceB": "8.375"}, "carriageB": {"freightB": "418.25", "insuranceB": "66.08"},
                     "termsB": {"daysB": "19"}})
        self.compare("新报价按期", "20", late=False)
        self.revise({"goal": {"deadline": "16"}})
        self.compare("要求缩至十六天", "16", late=True)
        self.check("仅询价未采用", self.page.locator(SUPPLY["AMOUNT"]).input_value(), "")


def exercise(browser, proof, width):
    folder = proof / str(width)
    folder.mkdir()
    data = dict(width=width, height=844, browser=browser.version, script=SCRIPT, supply=SUPPLY["SCRIPT"],
                steps=[], panels=[], checks=[], letters=[], assets={}, errors=[], blocked={}, sensitive=0, external=0)
    page = AUTO["isolated_page"](browser, width, BASE, data["errors"])
    page.set_default_timeout(7500)
    QA["serial_assets"](page.context, data)

    def observe(req):
        local = req.url.startswith(BASE)
        path = urlsplit(req.url).path
        if not local:
            data["external"] += 1
        if not local or req.method not in {"GET", "HEAD"} or path not in AUTO["PUBLIC"]:
            key = req.method + " " + (path if local else "off-origin")
            data["blocked"][key] = data["blocked"].get(key, 0) + 1
        packet = unquote(req.url + "\n" + (req.post_data or ""))
        for token in (SUPPLY["STORY"], OFFER["item"], OFFER["place"], OFFER["labelA"], OFFER["labelB"],
                      "Dear Supplier", "请核对以下货物规格", "8.375", "418.25", "66.08"):
            if token in packet or json.dumps(token)[1:-1] in packet:
                data["sensitive"] += 1
                break

    page.context.on("request", observe)
    run = Inquiry(page, folder, data)
    try:
        run.run()
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            run.capture("执行异常", text=page.locator("body").inner_text()[:2000])
    finally:
        page.context.close()
        run.check("无站外请求尝试", data["external"], 0)
        run.check("无询价和订单数据请求", data["sensitive"], 0)
        run.check("完整四次中英文复制和下载", len(data["letters"]), 8)
        failed = [c["label"] for c in data["checks"] if not c["ok"]]
        data["status"] = "ERROR" if data["errors"] else "FAIL" if failed else "PASS"
        QA["save"](folder / "result.json", data)
    print(width, data["status"], failed, data["errors"][:1], flush=True)
    return dict(width=width, order=data.get("order"), status=data["status"], failed=failed,
                checks=len(data["checks"]), letters=len(data["letters"]), file=folder.name + "/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(390, 1440), default=[390, 1440])
    args = parser.parse_args()
    if BASE != "http://127.0.0.1:8875/" or Path(AUTO["isolated_page"].__code__.co_filename).name != "test-auto-quote-browser.py":
        raise RuntimeError("必须使用原本机 8875 静态白名单")
    proof = SUPPLY["ROOT"] / "artifacts" / datetime.now().strftime("task027-release-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    QA["save"](proof / "offline.json", SUPPLY["offline"]())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            runs = [exercise(browser, proof, width) for width in dict.fromkeys(args.widths)]
        finally:
            browser.close()
    ok = all(r["status"] == "PASS" for r in runs) and len({r["order"] for r in runs}) == len(runs)
    QA["save"](proof / "index.json", dict(script=SCRIPT, runs=runs, status="PASS" if ok else "FAIL"))
    return int(not ok)


if __name__ == "__main__":
    raise SystemExit(main())
