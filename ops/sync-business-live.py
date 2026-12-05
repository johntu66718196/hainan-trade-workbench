"""Check the public PostgreSQL catalogue against indusmind.ai; optionally publish a reviewed snapshot."""
import argparse
import json
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REMOTE_TOOL = "/opt/hainan-trade/current/ops/sync-business-catalog.py"
ENV_DIR = "/etc/hainan-trade/catalog-db"


def execute(argv, capture=False):
    return subprocess.run(argv, check=True, capture_output=capture, text=True, encoding="utf8", timeout=240).stdout


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--host", default="ubuntu@43.128.26.118")
    cli.add_argument("--identity", type=Path, default=Path.home()/".ssh/indusmind_ssh_key.pem")
    cli.add_argument("--bind-address")
    cli.add_argument("--publish-against", metavar="CHECKED_SHA256",
                     help="Publish local rows only if the cloud still matches this previous check")
    cli.add_argument("--receipt", type=Path)
    args = cli.parse_args()
    if args.host.startswith("-") or not re.fullmatch(r"[a-zA-Z0-9_.@-]+", args.host):
        cli.error("Invalid host")
    if args.publish_against and not re.fullmatch("[0-9a-f]{64}", args.publish_against):
        cli.error("Use the cloud fingerprint from the previous read-only check")
    opts = ["-i",str(args.identity),"-o","StrictHostKeyChecking=yes","-o","BatchMode=yes","-o","ConnectTimeout=12"]
    if args.bind_address:
        import ipaddress
        opts.extend(["-o","BindAddress=" + str(ipaddress.ip_address(args.bind_address))])
    def remote(argv):
        return execute(["ssh",*opts,args.host,shlex.join(argv)], capture=True).strip()
    stage = remote(["mktemp","-d","/tmp/hainan-catalog-compare.XXXXXXXX"])
    if not re.fullmatch(r"/tmp/hainan-catalog-compare\.[A-Za-z0-9]{8}",stage):
        raise ValueError("Remote temporary path was not verified")
    def cloud_export(name):
        report = stage + "/" + name + ".json"
        remote(["sudo","-n","/usr/bin/env","PYTHONPATH=/opt/hainan-trade/trade-libs","python3",
                REMOTE_TOOL,"export",stage+"/"+name+".zip","--receipt",report,"--env-file",ENV_DIR+"/read.env"])
        return json.loads(remote(["sudo","-n","cat",report]))
    try:
        with tempfile.TemporaryDirectory() as work:
            base = Path(work)
            archive,local_receipt = base/"local.zip",base/"local.json"
            execute([sys.executable,str(HERE/"sync-business-catalog.py"),"export",str(archive),"--receipt",str(local_receipt)])
            local = json.loads(local_receipt.read_text("utf8"))
            cloud = cloud_export("before")
            if args.publish_against and cloud["fingerprint"] != local["fingerprint"]:
                if args.publish_against != cloud["fingerprint"]:
                    raise ValueError("Cloud has changed since the supplied check")
                remote_archive = stage+"/local.zip"
                execute(["scp","-q",*opts,str(archive),args.host+":"+remote_archive])
                remote(["sudo","-n","/usr/bin/env","PYTHONPATH=/opt/hainan-trade/trade-libs","python3",REMOTE_TOOL,
                        "apply",remote_archive,"--env-file",ENV_DIR+"/write.env","--expect-current",args.publish_against,
                        "--require-exact"])
                cloud = cloud_export("after")
            tables = {name: {"rows":item["rows"],"sha256":item["sha256"],"cloud":cloud["tables"][name]}
                      for name,item in local["tables"].items()}
            differences = [name for name,t in tables.items() if t["sha256"] != t["cloud"]["sha256"]]
            result = {"match":not differences,"localFingerprint":local["fingerprint"],
                      "cloudFingerprint":cloud["fingerprint"],"differentTables":differences,"tables":tables}
            if args.receipt:
                args.receipt.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf8")
            print(json.dumps({k:v for k,v in result.items() if k != "tables"},ensure_ascii=False))
            return 2 if differences else 0
    finally:
        names = ("before.json","before.zip","after.json","after.zip","local.zip")
        remote(["sudo","-n","rm","-f","--",*(stage+"/"+name for name in names)])
        remote(["rmdir","--",stage])


if __name__ == "__main__":
    sys.exit(main())
