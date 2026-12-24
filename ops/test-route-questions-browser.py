"""B07/B08, current route vs price threshold, on the isolated static preview."""
import argparse
import runpy
from datetime import datetime
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

from route_step_ui import reveal_route_field, route_example

qa=runpy.run_path(str(Path(__file__).with_name("test-qa-assistant-browser.py")))
base=qa["BASE"]


def cases(run):
    p=run.page
    run.start(amounts=("300000","100000","500000"),ratio="25%")
    run.answer("本单门槛","我这批货离30%还差多少？","20000")
    run.close_chat()
    qa["COMMON"]["routes"](p)
    for key,rate,expected in (("clove",15,r"少花\s*59000"),("charcoal",0,r"多花\s*1000"),("charcoal",6,r"少花\s*17000")):
        run.close_chat()
        route_example(p, key)
        reveal_route_field(p, "tariffRate")
        p.locator("#rates").get_by_role("button",name=f"试按 {rate}%",exact=True).click()
        expect(p.locator("#tariffRate")).to_have_value(str(rate))
        for field,amount in (("extraPerBatch","1000"),("fundRate","0"),("oneOff","0"),("batches","24")):
            reveal_route_field(p, field).fill(amount)
            expect(p.locator("#"+field)).to_have_value(amount)
        for label,q in [("原句","这两条路线差多少？"),("建议","这两条路每批差多少？")]:
            run.answer(label+str(rate),q,"示例",expected)
    run.answer("外币不代算","如果把内销成交价改为12万美元，有什么影响？","人民币")
    expect(p.locator("#sale")).to_have_value("450000")
    run.close_chat()
    p.go_back()
    run.answer("回原单门槛","我这批货离30%还差多少？","20000")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof-dir", type=Path)
    args=parser.parse_args()
    folder=args.proof_dir or qa["ROOT"]/"artifacts"/datetime.now().strftime("task026-route-question-%Y%m%d-%H%M%S%f")
    folder.mkdir()
    print(folder,flush=True)
    qa["CASES"]["route_questions"]=cases
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        try:
            rows=[qa["exercise"](browser,folder/str(width),width,"route_questions",True) for width in (1440,390)]
            qa["save"](folder/"index.json",rows)
        finally:
            browser.close()
    raise SystemExit(int(any(r["status"]!="PASS" for r in rows)))
