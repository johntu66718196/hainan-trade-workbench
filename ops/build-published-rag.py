"""Build a portable, read-only website library from a reviewed public batch."""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from policy_rag_index import build_archive
from policy_rag_vectors import build, prepare
from trade_store import database


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8-sig"))
    selected = {e["filename"]: e for e in manifest["documents"]
                if all(e[k] is True for k in ("publicSearch", "publicPdf", "cloudAllowed"))}
    path = args.directory.resolve() / "index.sqlite3"
    report = build_archive(path, manifest["publicReceipt"])
    with closing(sqlite3.connect(path)) as index, index, database() as pg, pg.cursor() as cur:
        docs = dict(index.execute("SELECT filename,digest FROM documents"))
        if docs != {name: e["sha256"] for name, e in selected.items()}:
            raise ValueError("Public batch differs from reviewed files")
        index.execute("""CREATE TABLE IF NOT EXISTS public_originals (
            digest TEXT PRIMARY KEY, filename TEXT NOT NULL, origin TEXT NOT NULL, method TEXT NOT NULL, pdf BLOB NOT NULL)""")
        index.execute("DELETE FROM public_originals")
        for name, e in selected.items():
            cur.execute("SELECT pdf FROM policy_library_document WHERE digest=%s", (e["sha256"],))
            pdf = bytes(cur.fetchone()[0])
            if hashlib.sha256(pdf).hexdigest() != e["sha256"] or len(pdf) != e["bytes"]:
                raise ValueError("Source PDF no longer matches its review")
            index.execute("INSERT INTO public_originals VALUES (?,?,?,?,?)",
                          (e["sha256"], name, e["sourceUrl"], e["sourceMethod"], pdf))
        index.execute("INSERT OR REPLACE INTO metadata VALUES ('audience','published')")
    prepare(path)
    report["vectors"] = build(path)
    from policy_rag_vectors import model_dir
    assets = [path, path.with_suffix(".bge.npz"), model_dir(path)/"tokenizer.json", model_dir(path)/"onnx/model_quantized.onnx"]
    report.pop("index",None)
    report["assets"] = {f.relative_to(path.parent).as_posix():hashlib.sha256(f.read_bytes()).hexdigest() for f in assets}
    (path.parent/"release.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report,ensure_ascii=False))


if __name__ == "__main__":
    main()
