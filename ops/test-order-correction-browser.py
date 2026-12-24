"""Run isolated Chrome against the existing local static allowlist, with fictional orders."""
from datetime import datetime
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

qa=runpy.run_path(str(Path(__file__).with_name("test-qa-assistant-browser.py")))


def correction(run):
    run.start()
    run.answer("原值不符", "请把本票境内料件从十二万元改为九万元。", "核对")
    run.amounts("未变更", qa["A"], "40%")
    run.confirm_edit("按原价更正", "请把本票境内料件从十万元改为九万元。", "90000|九万")
    run.amounts("改后", ("400000","90000","700000"), "42.86%")
    run.answer("重复更正", "请把本票境内料件从十万元改为九万元。", "核对")
    run.page.reload(wait_until="domcontentloaded")
    run.amounts("刷新后", ("400000","90000","700000"), "42.86%")
    run.confirm_edit("明确未税合计","把境内采购料件改为10万元，不含税。","100000")
    run.amounts("未税价格生效", qa["A"], "40%")


def material(run):
    run.start("进口不锈钢板，在海南切削加工成阀体，卖到广东", ("400000","100000","620000"), "24%")
    p=run.page

    def read(label, expected_name, expected_amount, setup=False):
        run.close_chat()
        field=qa["COMMON"]["main_value"](p,2,"imported")
        summary=p.locator("#work details summary").filter(has_text="补充料件与原产地")
        name,origin=p.locator('[data-public="material"]'),p.locator('[data-public="origin"]')
        if not name.is_visible():summary.click()
        if setup:
            name.fill(expected_name)
            origin.fill("越南")
            origin.press("Tab")
        actual=[box.input_value() for box in (field,name,origin)]
        run.check(label,actual,[expected_amount,expected_name,"越南"])
        name.scroll_into_view_if_needed()
        run.capture(label,values=actual)
        summary.click()
    read("原价与品名","不锈钢板","400000",True)
    run.confirm_edit("改品名","把进口料件改为 304 不锈钢","304 不锈钢")
    read("品名不改金额","304 不锈钢","400000")
    p.reload(wait_until="domcontentloaded")
    read("刷新核对","304 不锈钢","400000")
    run.amounts("品名不改增值率",("400000","100000","620000"),"24%")
    read("返回进口页","304 不锈钢","400000")
    run.confirm_edit("明确金额","把进口料件改为 304 元","304")
    read("改金额不改品名","304 不锈钢","304")
    run.confirm_edit("价格待定","选择价格还没定",preview=("整批进口料件","304 元","价格待定","继续填写这笔金额"))
    run.answer("待定时不改金额","把进口料件改为 399999 元","核对|不可更改")
    read("保留待定与品名","304 不锈钢","")
    p.locator('[data-action="resume-quote"]').click()
    read("恢复原价与品名","304 不锈钢","304")


if __name__=="__main__":
    qa["CASES"].update(correction=correction,material=material)
    proof=qa["ROOT"]/"artifacts"/datetime.now().strftime("task026-correction-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof,flush=True)
    rows=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        try:
            for width in (1440,390):
                for case in ("correction","material"):
                    rows.append(qa["exercise"](browser,proof/f"{width}-{case}",width,case,True))
                    qa["save"](proof/"index.json",rows)
        finally:
            browser.close()
    raise SystemExit(int(any(r["status"]!="PASS" for r in rows)))
