"""Replay customer questions and unfamiliar goods through the real read-only DSH endpoint code."""
import argparse
import json
import os
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import hainan_agent
import research


# The optional second string is the public topic accumulated by earlier chat turns.
GROUPS = {
    "试用反馈": [
        ("采购金托是啥意思？", ""),
        ("海关编码？", "辣椒的品名"),
        ("海南可以进出口危险品吗？", ""),
        ("海南出口沉香从贸易到物流全路径流程", "椰壳活性炭"),
        ("进口椰壳炭到海南。加工成活性炭，可以享受什么政策？", ""),
        ("进口丁香油和丁香酚，目前进口海南有什么优惠政策？", ""),
        ("海南航空", ""),
        ("单价那些还在协商，金额含不含税有没有必要？", ""),
        ("这一页不知道怎么填", ""),
        ("我的情况就只是换包装，可以免关税吗？", ""),
        ("拟设厂也能先算吗？", ""),
        ("你上网帮我找这家企业的信息", "精嘉阀门"),
    ],
    "陌生商品": [
        ("什么是光纤陀螺？", ""),
        ("真空钎焊换热器是什么？", ""),
        ("海关编码？", "陶瓷轴承"),
        ("这东西的商品编号怎么查？", "冻干蓝莓"),
        ("要准备哪些单证？", "蓝宝石晶棒出口日本"),
        ("精密泵从贸易到物流的流程？", ""),
        ("固体饮料销往内地，怎么核有没有加工增值优惠？", ""),
        ("我想查进口培养基的税率", ""),
        ("两个都要单独算吗？", "油压传感器和液压阀的运费"),
        ("航空发动机轴承从海南出口，先核哪份单据？", ""),
        ("走新加坡中转和直接从海南发货有啥区别？", "光谱仪出口"),
        ("离心泵是什么？", "养殖珍珠的品种"),
    ],
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt",type=Path,help="本机验收回件 JSONL，不放公开数据库")
    suite=parser.add_mutually_exclusive_group()
    suite.add_argument("--team-public",action="store_true",help="复测50岗给出的公开咨询样本；表单、企业检索、练习和试算走浏览器验收")
    suite.add_argument("--practical",action="store_true",help="复测四条反馈中的商业问题，以及两种没有出现在反馈中的商品")
    args=parser.parse_args()
    key=os.environ.get("DEEPSEEK_API_KEY")
    if not key:
        parser.error("本轮真机验收需要配置服务端的 DEEPSEEK_API_KEY")
    args.receipt.parent.mkdir(parents=True,exist_ok=True)
    groups=GROUPS
    if args.practical:
        fixture=Path(__file__).parent/"fixtures"/"journey-acceptance.json"
        cases=json.loads(fixture.read_text(encoding="utf-8"))["dialogue"]
        groups={"试用反馈":[(r["question"],"") for r in cases if r["id"] in {"25","32","33","35"}],
                "陌生商品":[("我们的冷冻鳕鱼原料从挪威来，成品卖到南京，准备在海南生产，先核什么？",""),
                              ("光谱仪以前要交到宁波，现在改到天津，旧的交货报价能用吗？","")]}
    if args.team_public:
        fixture=Path(__file__).parent/"fixtures"/"journey-acceptance.json"
        rows=json.loads(fixture.read_text(encoding="utf-8"))["dialogue"]
        # Only public topics. The browser keeps order-specific facts and amounts local.
        public_ids={"13","14","16","17","18","19","21","25","26","27","31","32","33","35"}
        groups={"50岗公开咨询":[]}
        for row in rows:
            if row["id"] not in public_ids:
                continue
            previous="珠宝玉石首饰镶嵌" if row["id"]=="13" else row["priorTopic"]
            groups["50岗公开咨询"].append((row["question"],previous))
    with args.receipt.open("x",encoding="utf-8") as out:
        for group,cases in groups.items():
            for question,topic in cases:
                row={"group":group,"question":question,"previousTopic":topic}
                start=time.monotonic()
                try:
                    packet=hainan_agent.turn_input({"scene":"journey","kind":"resolve","question":question,"topic":topic})
                    result=hainan_agent.turn(key,packet,lambda:research.SEED)
                    row.update({k:result.get(k) for k in ("action","topic","answer","source","links","receipt")})
                    # Page-specific and business-specific requests can legitimately hand control to the browser.
                    row["reachedDSH"]=bool(result.get("receipt",{}).get("runId"))
                except Exception as exc:
                    row["error"]=type(exc).__name__
                    if isinstance(exc,hainan_agent.harness_runtime.HarnessUnavailable):
                        row["message"]=str(exc)
                row["seconds"]=round(time.monotonic()-start,2)
                out.write(json.dumps(row,ensure_ascii=False)+"\n")
                out.flush()
                print(group,question,row.get("action",row.get("error")),row["seconds"],flush=True)


if __name__=="__main__":
    main()
