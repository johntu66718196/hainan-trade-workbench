"""Check semantic routing and the model privacy boundary against an isolated real site."""
import argparse
import json
from pathlib import Path
import runpy
import sys
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import owner_intent

PRIVATE = "客户是演示甲厂，项目代号QA-FICTIVE，运费1.8万"
def check_classifier():
    # Keep supporting previous versions of the browser. Their text may contain secrets.
    model = {"guidance":"field_note","runId":"test-run","usedTools":["select_owner_intent"]}
    with patch.object(owner_intent.harness_runtime, "run_turn_agent", return_value=model) as call:
        result = owner_intent.classify("test", {"question":PRIVATE+"。以后大家在页面旁边加一句填写说明"})
        assert result["intent"] == "field_note"
        sent = call.call_args.args[1]
        assert set(sent) == {"signals","allowed"} and set(sent["signals"]) <= set(owner_intent.FEATURES)
        assert set(sent["allowed"]) == set(owner_intent.candidates(set(sent["signals"])))
        assert "QA-" not in repr(call.call_args) and "演示甲厂" not in repr(call.call_args)
        call.reset_mock()
        owner_intent.classify("test", {"question":PRIVATE})
        assert not call.called
        for payload in ({"signals":["unexpected"]}, {"signals":["QA-FICTIVE"]}, {"signals":["public"], "order":PRIVATE}):
            try:
                owner_intent.classify("test", payload)
            except ValueError:
                pass
            else:
                raise AssertionError("An unexpected classifier input was accepted")
        assert not call.called

def browser_check(base, code):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        guest = browser.new_context()
        gp = guest.new_page()
        gp.goto(base+"?journey=1")
        gp.evaluate("window.HainanCompanion.open()")
        expect(gp.locator("#tariff-companion")).not_to_contain_text("站长工具")
        admin = browser.new_context()
        assert admin.request.post(base+"api/studio/login",data={"code":code}).ok
        page = admin.new_page()
        sent = []
        page.on("request",lambda req: sent.append((req.url.rsplit("/api/",1)[-1],req.post_data_json))
                if req.method=="POST" and "/api/" in req.url else None)
        page.goto(base+"?coach=ingredient")
        page.wait_for_function("window.HainanStudio?.isActive()")
        page.evaluate("window.HainanCompanion.open()")
        response=admin.request.post(base+"api/owner/propose",data={"instruction":"给课堂出一道题。"+PRIVATE,"requestId":"test-direct-private-001"})
        assert response.status==400 and "移除客户" in response.json()["error"]
        rows=[]
        def ask(q, excerpt, *, draft=False):
            sent.clear()
            chat=page.locator("#companion-question")
            count=page.locator(".companion-turn").count()
            chat.fill(q)
            chat.press("Enter")
            page.wait_for_function("n=>document.querySelectorAll('.companion-turn').length>n && document.querySelector('.companion-turn:last-child .companion-answer')?.innerText.length>0",arg=count, timeout=20000)
            answer=page.locator(".companion-answer").last.inner_text()
            assert excerpt in answer, (q, answer)
            assert len([p for p,data in sent if p=="owner/propose"]) == int(draft),(q,sent)
            for p,data in sent:
                if p=="owner/intent":
                    assert set(data)=={"signals"} and set(data["signals"]) <= set(owner_intent.FEATURES)
            rows.append(dict(question=q,answer=answer,ownerRoutes=[p for p,_ in sent if p.startswith("owner/")]))
        ask("金托是什么意思","金属")
        ask("这1万元算在哪","计入境内采购料件")
        assert not any("这1万元" in json.dumps(data,ensure_ascii=False) for _,data in sent)
        ask("我的草稿与发布是啥意思","点发布")
        ask(PRIVATE,"具体资料")
        assert not any("QA-FICTIVE" in json.dumps(data) for _,data in sent)
        ask("我自己想做一道关于金托的题","金托题")
        ask("境内采购","对。")
        ask("请在课堂里帮我做一道关于进口金托的练习","报关进口")
        ask("进口料件","对。")
        ask("别给课堂出题，我只想练练","配石")
        ask("我想做一道运费题","运费题")
        ask("18,000 元是在原来 3,000 元上再加吗？","只用新差额")
        assert not any("18,000" in json.dumps(data,ensure_ascii=False) for _,data in sent)
        ask("给课堂加一道关于进口主石和金托的练习","写好",draft=True)
        ask("把这个加进去","只改这笔测算")
        ask("只改这笔","哪一栏")
        assert not page.evaluate("window.HainanJourneyCoach.active")
        ask("查看我的订单草稿","我的测算")
        ask("我这笔工单草稿是什么意思","我的测算")
        ask("我的测算","还没有你保存的记录")
        page.evaluate("""() => localStorage.setItem('hainan_trade_desk_v16',JSON.stringify({active:'test-valve',orders:[
            {id:'test-valve',product:'测试调节阀',updated:'2026-12-05T06:00:00Z',voyageProgress:{label:'境内采购'}},
            {id:'test-jewel',product:'测试镶嵌首饰',updated:'2026-12-04T06:00:00Z'},
            {id:'blocked-example',product:'教学演示占位',demo:true}
        ]}))""")
        for query in ("我的测算","看看我的测算记录","查看我的工单","打开刚才那笔"):
            ask(query,"测试调节阀")
            answer=page.locator(".companion-answer").last.inner_text()
            assert "2 笔" in answer and "教学演示占位" not in answer
            assert ("测试镶嵌首饰" in answer) == (query!="打开刚才那笔")
            url=page.locator(".companion-turn").last.get_by_role("link",name="继续测算 · 测试调节阀").get_attribute("href")
            assert "order=test-valve" in url and "journey=1" in url
            assert not [p for p,_ in sent if p.startswith("owner/")]
        assert gp.evaluate("window.VoyageData.recentAssessments().count")==0
        ask("只改本次测算","哪一栏")
        ask("把金托这个加进去","只改这笔测算")
        ask("给今后的客户","金托")
        ask("写成填写说明","写好",draft=True)
        ask("能不能把网站主色换成紫色","需要开发人员")
        ask("想把背景换深紫，所有访客都能看到","需要开发人员")
        ask("以后大家看见金托这俩字，最好旁边有句大白话","写好",draft=True)
        for q,wanted in [(PRIVATE,"order"),("运费涨到一万八，给大家加条备注","private"),
                ("我们从演示甲厂买，单价六万八，给全站写个提示","private"),
                ("你刚才说“给课堂加一题”，这是什么意思","order"),("查看我的订单草稿","order"),
                ("请问金托多少钱","order"),("只改这笔，报价由6800调到7800","order")]:
            sent.clear()
            value=page.evaluate("q=>HainanStudio.route(q,'test',new AbortController().signal)",q)
            assert value["intent"] == wanted, (q,value)
            assert not [p for p,data in sent if p.startswith("owner/")],(q,sent)
            rows.append(dict(question=q,decision=value["intent"],ownerRoutes=[]))
        page=admin.new_page()
        page.goto(base+"desk.html#orders")
        page.evaluate("window.HainanCompanion.open()")
        ask("查看测算记录","测试调节阀")
        assert "测试镶嵌首饰" in page.locator(".companion-answer").last.inner_text()
        page.locator("[data-classroom-launch]").first.click()
        page.wait_for_selector("#tariff-classroom[open]")
        page.evaluate("window.HainanCompanion.open()")
        ask("打开刚才那笔","测试调节阀")
        assert "测试镶嵌首饰" not in page.locator(".companion-answer").last.inner_text()
        page=gp
        ask("我的测算","还没有你保存的记录")
        browser.close()
        return rows

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--record",type=Path)
    args=parser.parse_args()
    check_classifier()
    existing=runpy.run_path(str(ROOT/"ops/test-owner-browser.py"))
    with existing["service"](argparse.Namespace(isolated=True,expect_mode="local")) as (base,code):
        rows=browser_check(base,code)
    if args.record:
        args.record.write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding="utf-8")
    print(len(rows),"browser scenarios and direct classifier privacy checks passed")
