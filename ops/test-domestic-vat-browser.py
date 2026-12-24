"""Only loopback, isolated Chrome and synthetic orders. Exercise the same UI as the QA role."""
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import runpy
from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_document_field, show_in_details

qa = runpy.run_path(str(Path(__file__).with_name("test-qa-assistant-browser.py")))
common = qa["COMMON"]
gross = "境内采购料件11.3万元含13%增值税，运保费已含。"
edit = "把境内采购料件改为11.3万元，含税13%，运保费已含。"


def recorded(case, label):
    case.close_chat()
    p = case.page
    box = common["main_value"](p, 3, "domestic")
    amount, modes, lines = common["order_values"](p, p.url, ["domestic", "quoteModes", "lineDrafts"])
    mode = json.loads(modes or "{}").get("domestic")
    rows = json.loads(lines or "{}").get("domestic", [])
    case.capture(label, shown=box.input_value(), amount=amount, mode=mode, rows=rows)
    return [box.input_value(), amount, mode, rows]


def purchase(case):
    case.data["vatTestSHA256"] = sha256(Path(__file__).read_bytes()).hexdigest()
    case.start(amounts=("300000", "100000", "520000"), ratio="30%")
    p = case.page
    original = p.url
    box = common["main_value"](p, 3, "domestic")
    box.fill("")
    box.press("Tab")
    before = recorded(case, "初始空白")
    case.check("确实为空", before[:2], ["", ""])
    for i, text in enumerate(("境内采购料件11.3万元含税，运保费已含。",
                              "境内采购料件11.3万元，含13%增值税。",
                              "境内采购料件11.3万元含13%增值税，运费另计。",
                              "境内采购料件11.3万元含113%增值税，运保费已含。")):
        reply = case.ask("待核" + str(i), text)
        case.check("待核有提示" + str(i), "单据" in reply["answer"], True)
        case.check("待核无录入回执" + str(i), "已录入" not in reply["source"], True)
        case.check("口径待核不写" + str(i), recorded(case, "待核后" + str(i)), before)
    case.ask("问句保留口径", "境内采购料件11.3万元，含13%增值税怎么换算？")
    case.check("追问不能截断写入", recorded(case, "问句后"), before)
    result = case.ask("含税原句", gross)
    case.check("说明含税与净额", all(n in result["answer"] for n in ("113,000", "13%", "100,000")), True)
    actual = recorded(case, "本单未税净额")
    case.check("由单据计算", actual[:3], ["100000.00", "100000.00", "lines"])
    row = actual[-1][0] if actual[-1] else {}
    case.check("原始报价", [row.get(k) for k in ("documentTotal", "taxBasis", "taxRate", "freightStatus", "insuranceStatus")],
               ["113000", "gross", "13", "included", "included"])
    p.reload()
    case.check("刷新保留单据", recorded(case, "刷新"), actual)
    expect(p.locator('[data-value="domestic"]')).not_to_be_editable()
    show_document_field(p.locator('[data-line-field="documentTotal"]'))
    expect(p.locator('[data-line-field="documentTotal"]')).to_have_value("113000")
    show_document_field(p.locator('[data-line-field="taxRate"]'))
    expect(p.locator('[data-line-field="taxRate"]')).to_have_value("13")
    case.ask("已有单据再改", edit.replace("11.3", "22.6"))
    case.check("不覆盖已有单据", recorded(case, "保护原单据"), actual)
    case.ask("已有单据改净额", "把境内采购料件改为9万元，不含增值税。")
    case.check("不暗中改来源", recorded(case, "保留明细"), actual)
    common["main_value"](p, 4, "sale")
    show_in_details(p.locator("[data-sale-basis]")).select_option("agreed")
    sale = p.locator('[data-value="sale"]')
    sale.fill("520000")
    sale.press("Tab")
    p.locator('[data-step="5"]').click()
    work = p.locator("#work").inner_text()
    case.capture("增值率", work=work)
    case.check("增值率按净额", work.splitlines()[1].strip(), "30%")
    gap = case.ask("还差多少", "我这批货离30%还差多少？")
    case.check("已达数值门槛", "已经达到 30%" in gap["answer"] and "16,900" not in gap["answer"], True)
    case.close_chat()
    case.start(story=qa["STORY_B"])
    common["main_value"](p, 3, "domestic")
    show_in_details(p.locator('[data-document-mode="unknown"]')).click()
    awaiting = recorded(case, "金额未定")
    case.ask("暂不采用", edit)
    case.check("不替用户改掉未定", recorded(case, "仍未定"), awaiting)
    p.locator('[data-action="resume-quote"]').click()
    case.ask("直接改未税总价", "把境内采购料件改为9万元，不含增值税。")
    second = recorded(case, "另一单未税")
    case.check("未税直接改", second[:2], ["90000", "90000"])
    case.ask("变体", edit)
    changed = recorded(case, "变体明细")
    case.check("完整明确的更正", changed[:3], ["100000.00", "100000.00", "lines"])
    show_in_details(p.locator('[data-action="use-independent"]')).click()
    case.check("保留原独立报价", recorded(case, "还原未税合计")[:3], ["90000", "90000", "total"])
    p.goto(original)
    case.check("不同编号隔离", recorded(case, "回到第一单"), actual)


if __name__ == "__main__":
    folder = qa["ROOT"] / "artifacts" / datetime.now().strftime("task026-domestic-vat-%Y%m%d-%H%M%S%f")
    folder.mkdir()
    print(folder, flush=True)
    qa["CASES"]["vat"] = purchase
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            results = [qa["exercise"](browser, folder / str(width), width, "vat", True) for width in (1440, 390)]
            qa["save"](folder / "index.json", results)
        finally:
            browser.close()
    raise SystemExit(int(any(r["status"] != "PASS" for r in results)))
