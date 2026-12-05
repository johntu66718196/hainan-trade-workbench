"""Queue an approved correction packet against its original native DSH sessions."""
import argparse
import hashlib
import json
import re
import uuid
from pathlib import Path

from signed_in_team import BASE, HERE, require_running_host, replace_text, DEFAULT_PACKAGE, DEFAULT_PROFILE


def load(path):
    return json.loads(path.read_bytes().decode("utf-8-sig"))

def validate(packet_file, run_dir):
    packet=load(packet_file)
    seal=load(run_dir/"seal.json")
    baseline=load(run_dir/"status.json")
    if packet["runId"]!=seal["runId"] or baseline["runId"]!=packet["runId"]:
        raise ValueError("返工包必须与本次目标会话的首轮编号一致")
    agents={row["id"]:row for row in baseline["agents"]}
    entries=packet["entries"]
    ids=[entry["id"] for entry in entries]
    if not ids or len(set(ids))!=len(ids) or not set(ids)<=set(agents):raise ValueError("返工编号缺失、重复或不属于原岗位")
    for entry in entries:
        if not all(isinstance(entry.get(k),str) and entry[k].strip() for k in ("issue","correct","accept")):
            raise ValueError("每个岗位须有问题、修正口径和验收条件")
        agent=agents[entry["id"]]
        if not agent.get("sessionId") or not agent.get("output"):raise ValueError("原生会话或初稿缺失")
    return packet,hashlib.sha256(packet_file.read_bytes()).hexdigest()

def main():
    p=argparse.ArgumentParser()
    p.add_argument("action",choices=["check","queue"])
    p.add_argument("--packet",type=Path,required=True)
    p.add_argument("--run-dir",type=Path,default=HERE/"account")
    p.add_argument("--profile",type=Path,default=DEFAULT_PROFILE)
    p.add_argument("--package",type=Path,default=DEFAULT_PACKAGE)
    p.add_argument("--port",type=int,default=19471)
    p.add_argument("--github-sha")
    args=p.parse_args()
    packet,digest=validate(args.packet,args.run_dir)
    if args.action=="check":
        print(f"已静态核对 {len(packet['entries'])} 个返工目标的首稿、子会话和验收条件。");return
    if not re.fullmatch(r"[0-9a-fA-F]{40}",args.github_sha or ""):raise ValueError("提交号须与已推送的 GitHub 回执一致")
    require_running_host(args)
    baseline=load(args.run_dir/"status.json")
    if baseline.get("provider")!="deepseek-account" or baseline.get("port")!=args.port:
        raise ValueError("当前目标必须是本人已登录账户中的实测会话")
    staged=args.profile/("hainan-team50-rework-"+digest+".json")
    staged.write_bytes(args.packet.read_bytes())
    command={"commandId":str(uuid.uuid4()),"githubSha":args.github_sha.lower(),"packetHash":digest,"runId":packet["runId"]}
    replace_text(args.profile/"rework-request.json",json.dumps(command))
    print("已交给原有 DSH。初稿保存在 status.json，独立返工验收读取 corrections-"+digest[:14]+".json。")

if __name__=="__main__":main()
