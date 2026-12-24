"""只用本机白名单与虚构订单，检查报告、打印、专业台备份和备选副本。"""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
import runpy
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright

TEST = runpy.run_path(str(Path(__file__).with_name("test-export-decision-browser.py")))
BASE, INPUTS = TEST["BASE"], TEST["INPUTS"]
order_id = TEST["DEST"]["order_id"]


def drill(run):
    p = run.page
    url = run.new()
    run.fill(**INPUTS)
    run.snapshot("出口还价", expected=INPUTS)
    p.locator("[data-route-check]").click()
    summary = p.locator("[data-export-summary]")
    p.locator("[data-export-review] summary").click()
    expect(summary).to_contain_text("127.59")
    run.capture("本单内部试算", text=summary.inner_text())
    answer = run.ask("原单助手", TEST["QUESTION"])
    run.check("原单答复使用最新目标价", "127.59" in answer["answer"], True)
    run.close_chat()

    sibling = p.context.new_page()
    sibling.on("pageerror", lambda error: run.data["errors"].append(str(error)))
    sibling.goto(url, wait_until="domcontentloaded")
    other = TEST["ExportRun"](sibling, run.folder, run.data)
    other.mounted(url)
    other.fill(feeB="6000")
    p.bring_to_front()
    expect(summary).to_contain_text("129.25")
    run.capture("改运费后报告", text=summary.inner_text())
    for text in ("129.25", "127.59", INPUTS["labelA"], INPUTS["labelB"]):
        run.check("报告正文不含 "+text, text in p.locator("#quickConclDoc").inner_text(), False)
    p.emulate_media(media="print")
    expect(summary).to_be_hidden()
    expect(p.locator("#quickConclDoc")).to_be_visible()
    run.check("打印正文不含底价和助手", "129.25" in p.locator("body").inner_text(), False)
    run.capture("打印预览")
    p.emulate_media(media="screen")
    answer = run.ask("修改后助手", TEST["QUESTION"])
    run.check("报告页助手跟进改动", "129.25" in answer["answer"] and "127.59" not in answer["answer"], True)


def desk_export(p, path):
    with p.expect_download() as event:
        p.locator('[data-act="export"]').first.click()
    event.value.save_as(path)
    return json.loads(path.read_text("utf-8-sig"))["order"]


def letter(run):
    p = run.page
    # Browser-only clipboard captures the exact requested string without using the OS clipboard.
    p.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: async value => {window.copiedForTest = value}
    }})""")
    run.new()
    run.fill(**{**INPUTS, "unit":"pcs"})
    p.locator("#eq-back").click() if p.locator("#eq-back").inner_text()=="换个问题" else p.locator("#eq-home").click()
    p.locator('[data-eq-task="letter"]').click()
    def forward(n=1):
        for _ in range(n):
            p.locator("#eq-next").click()

    def back(n=1):
        for _ in range(n):
            p.locator("#eq-back").click()

    field = lambda name: p.locator("#letter-"+name)
    expect(field("offer")).to_have_value("")
    expect(field("result")).to_be_hidden()
    field("lang").select_option("en")
    forward()
    field("item").fill("Pressure gauge DN50")
    field("place").fill("Jurong warehouse")
    forward()
    field("via").select_option("B")
    field("offer").fill("128")
    field("until").fill("2033-01-02")
    forward()
    for name, value in {"basis":"Delivery to warehouse, buyer unloads", "start":"receipt of deposit",
                        "payment":"30% advance, balance after delivery"}.items():
        field(name).fill(value)
    forward()

    def review(tag, expect_text, forbidden):
        expect(field("result")).to_be_visible()
        preview = field("preview").text_content()
        for token in expect_text:
            run.check(tag+"含 "+token, token in preview, True)
        for token in ("127.59","124.28","70,000","70000","7.10","毛利","内部",
                      "120.00",INPUTS["labelA"],INPUTS["labelB"],*forbidden):
            run.check(tag+"不含 "+token, token in preview, False)
        field("copy").click()
        expect(field("status")).to_contain_text("已复制")
        run.check(tag+"复制与预览逐字相同", p.evaluate("window.copiedForTest"), preview)
        with p.expect_download() as download:
            field("download").click()
        output = run.folder / (tag+".txt")
        download.value.save_as(output)
        run.check(tag+"文本与预览逐字相同", output.read_text("utf-8-sig"), preview)
        run.check(tag+"页面不溢出", p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), True)
        run.capture(tag, preview=preview, internal=field("warning").inner_text())

    review("英文回价", ["128.00","12,800.00","100 pcs","17","buyer unloads","2033-01-02"], [])
    back(2)
    field("offer").fill("100")
    forward(2)
    expect(field("warning")).to_contain_text("亏")
    review("低价预警", ["10,000.00"], ["亏损","76,","warning"])
    back(2)
    field("offer").fill("128")
    back(2)
    field("kind").select_option("carrier")
    expect(field("result")).to_be_hidden()
    forward(2)
    field("origin").fill("Haikou factory")
    field("pack").fill("3 pallets")
    forward()
    review("英文货代补询", ["3 pallets","Haikou","delivery","excluded"], ["128","30%","2033","buyer unloads","USD"])
    back(3)
    field("kind").select_option("customer")
    field("lang").select_option("zh")
    forward(4)
    review("中文回价", ["报价","128.00","17","100 pcs"], ["3 pallets","Haikou factory"])
    run.fill(qty="150")
    forward()
    expect(field("review")).to_be_visible()
    expect(field("copy")).to_be_hidden()
    field("review").click()
    review("改量后复核", ["19,200.00","150 pcs"], ["12,800.00","100 pcs"])
    back(4)
    field("until").fill("2000-01-01")
    forward(2)
    expect(field("copy")).to_be_hidden()
    expect(field("warning")).to_contain_text("有效期")
    run.capture("过期提醒")


def backup(run):
    p = run.page
    url = run.new()
    oid = order_id(url)
    run.fill(**INPUTS)
    run.snapshot("报价原单", expected=INPUTS)
    p.goto(BASE+"desk.html?"+urlencode({"order": oid})+"#orders", wait_until="domcontentloaded")
    expect(p.locator("#orderItems")).to_be_visible()
    export = run.folder / "本单备份.json"
    first = desk_export(p, export)
    run.check("备份原单编号", first["id"], oid)
    run.check("备份保留出口报价", first.get("exportQuote"), INPUTS)
    run.capture("备份本单")
    p.locator('[data-act="copy"]').click()
    p.wait_for_url("**#calc")
    p.goto(p.url.split("#")[0]+"#orders")
    expect(p.locator("#orderItems")).to_contain_text("备选")
    copy = desk_export(p, run.folder / "备选方案.json")
    run.check("备选有独立编号", copy["id"] != oid, True)
    run.check("备选保留报价", copy.get("exportQuote"), INPUTS)
    p.goto(BASE+"routes.html?"+urlencode({"order":copy["id"]}), wait_until="domcontentloaded")
    run.mounted(p.url)
    run.snapshot("备选初值", expected=INPUTS)
    run.fill(price="110")
    p.goto(url, wait_until="domcontentloaded")
    run.mounted(url)
    run.snapshot("备选改价不改原单", expected=INPUTS)

    # 在原单新增商业信息，旧备份应可作为复核副本导入，不能覆盖新值。
    run.fill(feeA="3510")
    p.goto(BASE+"desk.html?"+urlencode({"order":oid})+"#orders", wait_until="domcontentloaded")
    expect(p.locator("#orderItems")).to_be_visible()
    p.locator("#orderFile").set_input_files(export)
    expect(p.locator("#okImport")).to_be_visible()
    p.locator("#okImport").click()
    expect(p.locator("#okImport")).to_be_hidden()
    p.wait_for_url("**#calc")
    p.goto(p.url.split("#")[0]+"#orders")
    imported = desk_export(p, run.folder / "导回的复核副本.json")
    run.check("导入有独立编号", imported["id"] not in (oid, copy["id"]), True)
    run.check("导回旧报价", imported.get("exportQuote"), INPUTS)
    p.goto(url, wait_until="domcontentloaded")
    run.mounted(url)
    run.snapshot("导入不回退原单", expected={**INPUTS, "feeA":"3510"})


if __name__ == "__main__":
    cases = {"drill": drill, "backup": backup, "letter": letter}
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, default=[1440, 390])
    parser.add_argument("--cases", nargs="+", choices=cases, default=list(cases))
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    args.proof_dir.mkdir(parents=True, exist_ok=False)
    data = {"assets":{}, "runs":[], "test":sha256(Path(__file__).read_bytes()).hexdigest()}
    TEST["preflight"](data["assets"])
    TEST["CASES"].update(cases)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            for width in args.widths:
                for case in args.cases:
                    data["runs"].append(TEST["exercise"](browser, args.proof_dir, width, case))
                    TEST["SAVE"](args.proof_dir / "index.json", data)
        finally:
            browser.close()
    raise SystemExit(not all(r["status"]=="PASS" for r in data["runs"]))
