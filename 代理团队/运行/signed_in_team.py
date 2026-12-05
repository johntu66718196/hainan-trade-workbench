"""Attach a project plugin to the already-running, signed-in DSH web host."""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

HERE=Path(__file__).resolve().parent
TEAM=HERE.parent
BASE=Path(os.environ.get("LOCALAPPDATA",str(Path.home()))) / "HainanTrade"
DEFAULT_PACKAGE=BASE/"dsh-workbench-0.2.2-rc.5"
DEFAULT_PROFILE=BASE/"dsh-workbench-profile"
PLUGIN="hainan-team50-account"
BEGIN="# BEGIN hainan-team50-account standalone project plugin"
END="# END hainan-team50-account standalone project plugin"

def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def replace_text(path,content):
    temporary=path.with_name(path.name+".new-"+uuid.uuid4().hex)
    temporary.write_text(content,encoding="utf-8")
    temporary.replace(path)

def inspect(args):
    jobs=read_json(args.packet)["jobs"]
    ids=[str(item["id"]) for item in jobs]
    if sorted(ids)!=[f"{n:02d}" for n in range(1,args.size+1)]:
        raise ValueError(f"岗位须含01到{args.size}且各不重复")
    if any(not all(isinstance(job.get(k),str) and job[k].strip() for k in ("name","prompt","manager")) for job in jobs):
        raise ValueError("每个岗位须有中文名称、任务和负责人")
    if not (args.package/"node_modules/@deepseek-ai/dsh-llm-deepseek-account/package.json").is_file():
        raise ValueError("安装包缺账户模型插件，请用 --package 指定已安装 DSH 目录")
    if not (args.profile/"profiles/web/cordis.patch.yml").is_file():
        raise ValueError("指定位置缺现有 DSH 配置，请用 --profile 指定已登录的工作台")
    return jobs

def require_running_host(args):
    import psutil
    matches=[c for c in psutil.net_connections(kind="inet") if c.status==psutil.CONN_LISTEN and c.laddr.ip=="127.0.0.1" and c.laddr.port==args.port]
    entry=(args.package/"node_modules/@deepseek-ai/dsh/lib/bin.js").resolve()
    if len(matches)!=1:raise RuntimeError("请先打开原有已登录工作台，启动号应与 --port 一致")
    process=psutil.Process(matches[0].pid)
    scripts=[Path(arg) for arg in process.cmdline()[1:] if arg.lower().endswith("bin.js")]
    if not any(script.is_file() and script.samefile(entry) for script in scripts):raise RuntimeError("端口与指定 DSH 安装包不匹配")
    # Only compare the original launcher's DPAPI metadata, within its own profile.
    import win32crypt
    private=read_json_dpapi(args.profile/"launcher.dpapi",win32crypt)
    if private.get("pid")!=process.pid or private.get("start")!=process.create_time():raise RuntimeError("端口不属于所选原有工作台配置")
    return process.pid

def read_json_dpapi(path,crypt):
    return json.loads(crypt.CryptUnprotectData(path.read_bytes(),None,None,None,1)[1])

def mount(args):
    if not re.fullmatch(r"[0-9a-fA-F]{40}",args.github_sha or ""):
        raise ValueError("需使用已推送 GitHub 的40位提交号")
    pid=require_running_host(args)
    out=HERE/("team20" if args.size==20 else "account")
    out.mkdir(exist_ok=True)
    profile_web=args.profile/"profiles/web"
    code_hash=hashlib.sha256(b"".join((HERE/"adapter"/name).read_bytes() for name in ("engine.mjs","rework.mjs"))).hexdigest()[:12]
    module_name=f"hainan-team{args.size}-account-"+code_hash
    plugin=profile_web/"node_modules"/module_name
    plugin.mkdir(parents=True,exist_ok=True)
    for name in ("engine.mjs","rework.mjs"):
        shutil.copyfile(HERE/"adapter"/name,plugin/name)
    package={"name":module_name,"version":"1.0.0","type":"module","main":"engine.mjs"}
    replace_text(plugin/"package.json",json.dumps(package))
    evidence=read_json(args.packet).get("evidence",{})
    if not evidence:
        for top in (TEAM,*TEAM.parents):
            candidates=(("题卡","题卡.md"),("规则摘录","数据包/规则摘录.md"))
            if all((top/"比赛选题/T001"/rel).is_file() for _,rel in candidates):
                evidence={label:(top/"比赛选题/T001"/rel).read_text(encoding="utf-8-sig")[:2000] for label,rel in candidates};break
    packet=args.profile/f"hainan-team{args.size}-evidence.json"
    replace_text(packet,json.dumps(evidence,ensure_ascii=False))
    patch=profile_web/"cordis.patch.yml"
    old=patch.read_text(encoding="utf-8-sig")
    if (BEGIN in old)!=(END in old):raise ValueError("现有项目插件区段不完整")
    block="\n".join((BEGIN,"- insert:","    - id: "+module_name,"      name: "+module_name,"      config:","        mode: signed-in","        teamSize: "+str(args.size),"        packet: "+json.dumps(str(args.packet.resolve()),ensure_ascii=False),"        output: "+json.dumps(str(out),ensure_ascii=False),"        workspace: "+json.dumps(str(TEAM),ensure_ascii=False),"        scope: "+json.dumps(str(args.package/"node_modules/@deepseek-ai"),ensure_ascii=False),"        evidence: "+json.dumps(str(packet),ensure_ascii=False),"        githubSha: "+json.dumps(args.github_sha.lower()),END))
    if BEGIN in old:
        start=old.index(BEGIN);stop=old.index(END,start)+len(END)
        new=old[:start]+block+old[stop:]
    else:
        new=old.rstrip()+"\n"+block+"\n"
    if old!=new:
        stamp=datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        backup=args.profile/("hainan-team50-pre-"+stamp+".yml")
        shutil.copyfile(patch,backup)
        replace_text(patch,new)
    print(f"已把专用账户插件交给运行中的本机 DSH（PID {pid}）。输出保存在 {out}。请以原生事件中的 provider 为准。")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["check","run","report"])
    parser.add_argument("--size",type=int,choices=[20,50],default=20)
    parser.add_argument("--packet",type=Path)
    parser.add_argument("--github-sha")
    parser.add_argument("--report-file",type=Path)
    parser.add_argument("--profile",type=Path,default=DEFAULT_PROFILE)
    parser.add_argument("--package",type=Path,default=DEFAULT_PACKAGE)
    parser.add_argument("--port",type=int,default=19471)
    args=parser.parse_args()
    if args.packet is None:args.packet=TEAM/("精简版/任务包.json" if args.size==20 else "任务包.json")
    inspect(args)
    if args.action=="report":
        if args.size!=50:raise ValueError("20岗当前只运行已推送的首次派工")
        state=read_json(HERE/"account/status.json")
        if not args.report_file or not args.github_sha or args.github_sha!=state.get("githubSha") or state.get("provider")!="deepseek-account":
            raise ValueError("须提供该账户批次的 GitHub 回执与复核稿")
        require_running_host(args)
        text=args.report_file.read_text(encoding="utf-8-sig").strip()
        if not 1<=len(text)<=4200:raise ValueError("交接稿应为1–4200字")
        note={"runId":state["runId"],"githubSha":args.github_sha,"hash":hashlib.sha256(text.encode()).hexdigest(),"text":text}
        replace_text(args.profile/"hainan-team50-manager-note.json",json.dumps(note,ensure_ascii=False))
        print("交接稿已排入原账户根会话，须以 manager-note-receipt.json 回执确认。")
    elif args.action=="run":mount(args)
    else:print(f"{args.size}个岗位及原工作台插件源码齐全。本次仅静态核查。")

if __name__=="__main__":main()
