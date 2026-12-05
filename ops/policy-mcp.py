"""Read-only MCP stdio for the operator's archive or one web request's admitted sources."""
from contextlib import closing
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
SERVER = {"name": "hainan-policy-library", "version": "1.0"}
# Per stdio process and therefore per website request.
published_refs = {}
published_reads = 0
TOOL = {"name": "search", "description": "核对法规出处、原文和适用条件。输入文号、品名或业务问题。",
        "inputSchema": {"type": "object", "properties": {"query": {"type": "string", "maxLength": 300}},
                        "required": ["query"], "additionalProperties": False},
        "annotations": {"readOnlyHint": True, "openWorldHint": False}}


def search(query):
    if not isinstance(query, str) or not 1 <= len(query.strip()) <= 300:
        raise ValueError("请输入不超过 300 字的公开查询")
    if os.getenv("HAINAN_MCP_SCOPE") == "turn":
        # Even a deliberately empty bound set has no access to the archive.
        rows = json.loads(os.environ["HAINAN_MCP_SOURCES"])
        terms = {m[0] or m[1] for m in re.finditer(r"\d{2,}|[a-z]{2,}|(?=([\u3400-\u9fff]{2}))", query.lower())}
        def matches(row):
            body = (row["title"] + row["detail"]).lower()
            return sum(term in body for term in terms) + (100 if query.lower() == row["id"].lower() else 0)
        return [row for row in sorted(rows, key=matches, reverse=True) if matches(row) > 0][:4]
    from policy_rag_search import search as archive_search
    if os.getenv("HAINAN_MCP_SCOPE") == "published":
        global published_reads
        published_reads += 1
        path = Path(os.environ["HAINAN_POLICY_RAG_INDEX"])
        if published_reads > 3 or os.getenv("HAINAN_RAG_PUBLISHED") != "1" or not path.is_absolute():
            raise ValueError("本轮公共法规检索已到上限")
        # An operator may accidentally point the public worker at the full, private archive.
        # Only the reviewed artifact has this audience mark and the approved PDF digest table.
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=1)) as db:
            if db.execute("SELECT value FROM metadata WHERE key='audience'").fetchone() != ('published',):
                raise ValueError("需要审核过的公开索引")
            rows = [row for row in archive_search(query, path=path, limit=3)
                    if db.execute("SELECT 1 FROM public_originals WHERE digest=?", (row['digest'],)).fetchone()]
    else:
        return [{key: row[key] for key in ("title", "article", "page", "pageEnd", "detail", "url", "digest")}
                for row in archive_search(query, limit=4)]
    result = []
    for row in rows:
        signature = (row["digest"], row["page"], row["article"], row["detail"])
        if signature not in published_refs and len(published_refs) >= 6:
            continue
        ref = published_refs.setdefault(signature, "P" + str(len(published_refs) + 1))
        entry = {key:row[key] for key in ("digest", "title", "article", "kind", "page", "pageEnd")}
        result.append({**entry, "detail": row["detail"][:850], "id": ref})
    return result


def handle(message):
    method = message.get("method")
    if "id" not in message:
        return None
    response = {"jsonrpc": "2.0", "id": message["id"]}
    params = message.get("params") or {}
    if method == "initialize":
        supported = {"2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"}
        ver = params.get("protocolVersion")
        response["result"] = {"protocolVersion": ver if ver in supported else "2025-11-25",
                              "serverInfo": SERVER, "capabilities": {"tools": {}}}
    elif method == "ping":
        response["result"] = {}
    elif method == "tools/list":
        response["result"] = {"tools": [TOOL]}
    elif method == "tools/call" and params.get("name") == "search":
        try:
            args = params["arguments"]
            if set(args) != {"query"}:
                raise ValueError("检索需要一个问题")
            rows = search(args["query"])
            response["result"] = {"content": [{"type": "text", "text": json.dumps(rows, ensure_ascii=False)}]}
        except (ValueError, KeyError, TypeError, OSError, sqlite3.Error):
            response["result"] = {"isError": True, "content": [{"type": "text", "text": "本轮未能读取法规，请核对查询和索引。"}]}
    else:
        response["error"] = {"code": -32601, "message": "Method not found"}
    return response


if __name__ == "__main__":
    for line in sys.stdin.buffer:
        if len(line) > 32768:
            break
        try:
            result = handle(json.loads(line))
        except (AttributeError, TypeError, ValueError):
            result = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Invalid request"}}
        if result is not None:
            print(json.dumps(result, ensure_ascii=True), flush=True)
