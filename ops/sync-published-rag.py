"""Compare the local public release with the active cloud release; --apply publishes it."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tarfile
import tempfile

HOST = "ubuntu@43.128.26.118"
REMOTE = """import hashlib,json,os,sys,tarfile
from pathlib import Path
base=Path('/opt/hainan-trade/policy-rag')
stage,expected,apply=sys.argv[1:]
active=base/'current'
if apply=='yes':
    base.mkdir(mode=0o755,exist_ok=True)
    with tarfile.open(Path(stage)/'public.tgz') as ar:
        meta=json.load(ar.extractfile('release.json'))
        assert meta['assets']['index.sqlite3']==expected
        dst=base/('release-'+expected)
        dst.mkdir(mode=0o755,exist_ok=True)
        for name,checksum in meta['assets'].items():
            assert not Path(name).is_absolute() and '..' not in Path(name).parts
            raw=ar.extractfile(name).read()
            if hashlib.sha256(raw).hexdigest()!=checksum:raise ValueError('archive mismatch')
            target=dst/name
            target.parent.mkdir(parents=True,exist_ok=True)
            if target.exists():
                if hashlib.sha256(target.read_bytes()).hexdigest()!=checksum:raise ValueError('immutable release mismatch')
            else:target.write_bytes(raw)
        (dst/'release.json').write_text(json.dumps(meta))
    link=base/('.current-'+str(os.getpid()))
    link.symlink_to(dst.name)
    link.replace(active)
meta=json.loads((active/'release.json').read_text())
actual={k:hashlib.sha256((active/k).read_bytes()).hexdigest() for k in meta['assets']}
if actual!=meta['assets'] or actual['index.sqlite3']!=expected:raise ValueError('active snapshot differs')
print(json.dumps({'receipt':meta['receipt'],'assets':actual}))
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path)
    parser.add_argument("--bind-address")
    parser.add_argument("--apply",action="store_true")
    args = parser.parse_args()
    local = args.directory.resolve()
    manifest = json.loads((local/"release.json").read_text(encoding="utf-8"))
    allowed = {"index.sqlite3","index.bge.npz"}
    for name,digest in manifest["assets"].items():
        if name not in allowed and not re.fullmatch(r"bge-small-zh-v1\.5/[a-f0-9]{40}/(?:tokenizer\.json|onnx/model_quantized\.onnx)",name):
            sys.exit("Unknown public release asset")
        if hashlib.sha256((local/name).read_bytes()).hexdigest()!=digest:
            sys.exit("Local release digest mismatch")
    import sqlite3
    from contextlib import closing
    with closing(sqlite3.connect((local/"index.sqlite3").as_uri()+"?mode=ro",uri=True)) as db:
        meta=dict(db.execute("SELECT key,value FROM metadata"))
        if meta.get("audience")!="published" or meta.get("receipt")!=manifest["receipt"]:
            sys.exit("Use an approved public release")
    opts=["-o","StrictHostKeyChecking=yes","-o","BatchMode=yes","-i",str(Path.home()/".ssh/indusmind_ssh_key.pem")]
    if args.bind_address:opts+=["-o","BindAddress="+args.bind_address]
    def ssh(*cmd):
        return subprocess.check_output(["ssh",*opts,HOST,shlex.join(cmd)],text=True,encoding="utf-8").strip()
    stage=""
    try:
        if args.apply:
            stage=ssh("mktemp","-d","/tmp/hainan-rag.XXXXXXXX")
            if not re.fullmatch(r"/tmp/hainan-rag\.[a-zA-Z0-9]+",stage):
                raise ValueError("Unexpected server staging path")
            with tempfile.TemporaryDirectory() as tmp:
                archive=Path(tmp)/"public.tgz"
                with tarfile.open(archive,"w:gz",compresslevel=3) as tf:
                    for name in ["release.json",*manifest["assets"]]:
                        tf.add(local/name,arcname=name,recursive=False)
                subprocess.run(["scp","-q",*opts,str(archive),HOST+":"+stage+"/public.tgz"],check=True)
        raw=ssh("sudo","-n","python3","-c",REMOTE,stage,manifest["assets"]["index.sqlite3"],"yes" if args.apply else "no")
        proof=json.loads(raw)
        if proof!={"receipt":manifest["receipt"],"assets":manifest["assets"]}:
            sys.exit("Cloud assets differ from local release")
        print(json.dumps(proof))
    finally:
        if stage and re.fullmatch(r"/tmp/hainan-rag\.[a-zA-Z0-9]+",stage):
            ssh("rm","-f","--",stage+"/public.tgz")
            ssh("rmdir","--",stage)


if __name__=="__main__":
    main()
