"""Synthetic Chrome turns only. Intercept the local assistant endpoint before all network I/O."""
from datetime import datetime
import json
from pathlib import Path
import runpy
from unicodedata import normalize

from playwright.sync_api import sync_playwright

QA = runpy.run_path(str(Path(__file__).with_name("test-qa-assistant-browser.py")))
BASE = QA["BASE"]
TOPIC = "海南椰壳炭加工后卖到广州"
FIRST = "海南椰壳炭加工后卖到广州，要先核对哪些交货资料？"
CORRECTION = "答非所问，我说的是在新加坡交货"
PRIVATE = "答非所问，我说的是这批货的运费为35000元"
REPLY = "上轮助手的演示答复，仅供测试。"


def check(browser, width, proof):
    folder = proof / str(width)
    folder.mkdir()
    records = dict(width=width, orders=[], steps=[], checks=[], errors=[], assets={}, packets=[])
    page = QA["QUOTE"]["isolated_page"](browser, width, BASE, records["errors"])
    QA["serial_assets"](page.context, records)
    page.set_default_timeout(15000)
    run = QA["Run"](page, folder, records)
    packets = records["packets"]

    def mock_turn(route):
        packet = route.request.post_data_json
        packets.append(packet)
        action = "public" if packet["kind"] == "resolve" else packet["kind"]
        topic = TOPIC if len(packets) == 1 else "椰壳炭出口新加坡"
        route.fulfill(json={"ok":True, "action":action, "topic":topic, "answer":REPLY,
                            "source":"模拟公开咨询", "receipt":{"runId":"offline-fixture"}})

    page.route(BASE+"api/assistant/turn", mock_turn)
    try:
        oid = run.start()
        run.ask("公开咨询", FIRST)
        run.ask("更正交货地", CORRECTION)
        print(width, packets, flush=True)
        assert len(packets)==2 and packets[0].get("question")==normalize("NFKC", FIRST)
        assert packets[1]=={"scene":"journey","kind":"resolve","topic":TOPIC,
                            "question":normalize("NFKC", CORRECTION), "repair":True,
                            "previousQuestion":normalize("NFKC", FIRST)}
        run.ask("私有金额", PRIVATE)
        run.ask("私有问题后更正", CORRECTION)
        assert packets[-1].get("question")==normalize("NFKC", CORRECTION)
        assert "previousQuestion" not in packets[-1]
        run.ask("本机页面操作","定位本批测算报告")
        count=len(packets)
        run.ask("本机操作后更正",CORRECTION)
        assert len(packets)==count+1 and packets[-1]["question"]==normalize("NFKC",CORRECTION)
        assert "previousQuestion" not in packets[-1]
        run.close_chat()
        second=run.start(QA["STORY_B"],QA["B"],"20%")
        assert second!=oid
        run.ask("另一笔单据更正",CORRECTION)
        assert packets[-1].get("question")==normalize("NFKC",CORRECTION)
        assert not {"previousQuestion","topic","repair"}.intersection(packets[-1])
        encoded=json.dumps(packets,ensure_ascii=False)
        for private in (oid,second,REPLY,"35000",QA["STORY_A"],QA["STORY_B"],"400000","100000","700000"):
            assert private not in encoded, private
        assert not records["errors"], records["errors"]
        records["passed"]=True
    finally:
        page.context.close()
        QA["save"](folder / "result.json",records)


if __name__=="__main__":
    folder=QA["ROOT"] / "artifacts" / datetime.now().strftime("task026-repair-%Y%m%d-%H%M%S%f")
    folder.mkdir()
    print(folder,flush=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",args=["--disable-background-networking"])
        try:
            for width in (1440,390):
                check(browser,width,folder)
        finally:
            browser.close()
