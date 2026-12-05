"""Read the reviewed website release, independently of the private PostgreSQL archive."""
from contextlib import closing
from functools import lru_cache
import os
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qs, quote, urlsplit


@lru_cache(maxsize=4)
def _reviewed(path, modified, size):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        return db.execute("SELECT value FROM metadata WHERE key='audience'").fetchone() == ("published",) and bool(
            db.execute("SELECT count(*) FROM public_originals").fetchone()[0])


def active():
    filename = os.getenv("HAINAN_POLICY_RAG_INDEX", "")
    if os.getenv("HAINAN_RAG_PUBLISHED") != "1" or not os.path.isabs(filename):
        return False
    try:
        path = Path(filename).resolve(strict=True)
        stat = path.stat()
        return _reviewed(path,stat.st_mtime_ns,stat.st_size)
    except (OSError,RuntimeError,sqlite3.Error):
        return False


def serve(handler, route, prefix):
    if not active():
        handler.fail(503,"已发布法规库暂时不可用。")
        return
    path = Path(os.environ["HAINAN_POLICY_RAG_INDEX"]).resolve()
    if route == prefix + "/rag":
        try:
            args = parse_qs(urlsplit(handler.path).query,strict_parsing=True,max_num_fields=1)
            query = args.get("q", [""])[0].strip()
            if set(args) != {"q"} or not 1 <= len(query) <= 300:
                raise ValueError
            from policy_rag_search import search
            handler.json(200,{"items":search(query,path=path),"source":"法规原文库"})
        except ValueError:
            handler.fail(400,"请输入 1 至 300 字的问题。")
        return
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro",uri=True)) as db:
        if route == prefix:
            values = dict(db.execute("SELECT key,value FROM metadata"))
            handler.json(200,{"available":True, "source":"法规原文库","receipt":values["receipt"],
                **{k:int(values[k]) for k in ("files","pages","chunks")}})
            return
        digest = route.removeprefix(prefix + "/").removesuffix(".pdf")
        if re.fullmatch("[0-9a-f]{64}",digest) and route.endswith(".pdf"):
            item = db.execute("SELECT filename,pdf FROM public_originals WHERE digest=?", (digest,)).fetchone()
            if item:
                handler.send_body(200,item[1],"application/pdf",{
                    "Content-Disposition":f"inline; filename=\"{digest}.pdf\"; filename*=UTF-8''{quote(item[0],safe='')}",
                    "Cache-Control":"public, max-age=86400","X-Frame-Options":"SAMEORIGIN"})
                return
    handler.fail(404,"当前公开资料中没有这份原件。")
