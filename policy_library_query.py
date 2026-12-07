"""Read-only access to the current files in the local policy archive."""
import ipaddress
import re
import unicodedata
from urllib.parse import parse_qs, quote, urlsplit

import trade_store


PATH = "/api/policies/library"
PAGE_SIZE = 24
KINDS = {"document", "attachment", "reprint", "commentary", "historical", "reference",
         "technical", "link"}
ORIGIN_LABELS = {"ledger_sha256": "与资料台账中的原件校验值一致",
                 "pdf_source_link": "PDF 标注的官网来源页",
                 "official_download": "入库时从发布或转载机关官网下载"}
FIND_FILES = r"""
    WITH files AS (
        SELECT c.filename, c.digest, d.kind, d.page_count,
               lower(regexp_replace(normalize(c.filename, NFKC), '\s', '', 'g')) AS title
          FROM public.policy_library_current c
          JOIN public.policy_library_document d ON d.digest = c.digest
         WHERE d.kind <> 'training' AND (%(kind)s = '' OR d.kind = %(kind)s)
    ), hits AS (
        SELECT f.filename, f.kind, f.page_count, f.digest, p.page,
               CASE WHEN strpos(p.search_text, %(phrase)s) > 0 THEN 3
                    WHEN NOT EXISTS (SELECT 1 FROM unnest(%(terms)s::text[]) t
                                      WHERE strpos(p.search_text, t) = 0) THEN 2
                    WHEN EXISTS (SELECT 1 FROM unnest(%(terms)s::text[]) t
                                  WHERE strpos(p.search_text, t) > 0) THEN 1
                    ELSE 0 END AS body_rank,
               strpos(f.title, %(phrase)s) > 0 AS title_match
          FROM files f JOIN public.policy_library_page p ON p.digest = f.digest
         WHERE NOT EXISTS (SELECT 1 FROM unnest(%(terms)s::text[]) t
                            WHERE strpos(f.title, t) = 0 AND strpos(p.search_text, t) = 0)
    ), best AS (
        SELECT DISTINCT ON (filename) *
          FROM hits ORDER BY filename, body_rank DESC, page
    )
    SELECT b.filename, b.kind, b.page_count, b.digest, b.page, b.body_rank, p.body
      FROM best b JOIN public.policy_library_page p USING (digest, page)
     ORDER BY b.body_rank DESC, b.title_match DESC,
              CASE b.kind WHEN 'document' THEN 0 WHEN 'attachment' THEN 1
                          WHEN 'reprint' THEN 2 ELSE 3 END, b.filename
     LIMIT %(limit)s OFFSET %(offset)s
"""
BROWSE_FILES = """
    SELECT c.filename, d.kind, d.page_count, c.digest, 1, 0, ''
      FROM public.policy_library_current c
      JOIN public.policy_library_document d ON d.digest = c.digest
     WHERE d.kind <> 'training' AND (%(kind)s = '' OR d.kind = %(kind)s)
     ORDER BY c.filename LIMIT %(limit)s OFFSET %(offset)s
"""


def excerpt(body, terms):
    """Show original text around the match even if a PDF inserted spaces into a code."""
    text = " ".join(body.split())
    if not text or not terms:
        return ""
    compact, positions = [], []
    for index, ch in enumerate(text):
        folded = unicodedata.normalize("NFKC", ch).casefold()
        for char in folded:
            if not char.isspace():
                compact.append(char)
                positions.append(index)
    compact = "".join(compact)
    start = 0
    for needle in ["".join(terms), *terms]:
        found = compact.find(needle)
        if found >= 0:
            start = max(0, positions[found] - 48)
            break
    end = start + 160
    return ("…" if start else "") + text[start:end] + ("…" if end < len(text) else "")


def library_present(cur):
    cur.execute("""SELECT to_regclass('public.policy_library_document') IS NOT NULL
                      AND to_regclass('public.policy_library_current') IS NOT NULL
                      AND to_regclass('public.policy_library_page') IS NOT NULL""")
    return cur.fetchone()[0]


def origins_for(cur, digests):
    origins = {}
    if not digests:
        return origins
    cur.execute("SELECT to_regclass('public.policy_library_origin') IS NOT NULL")
    if cur.fetchone()[0]:
        cur.execute("""SELECT digest, url, method FROM public.policy_library_origin
                        WHERE digest = ANY(%s) ORDER BY digest, method, url""", (digests,))
        for digest, url, method in cur.fetchall():
            if method in ORIGIN_LABELS:
                origins.setdefault(digest, []).append({
                "url": url, "method": method, "label": ORIGIN_LABELS[method], "onlineVerified": method == "official_download",
                })
    return origins


def search(query="", kind="", offset=0):
    terms = list(dict.fromkeys(unicodedata.normalize("NFKC", query).casefold().split()))
    if (len(query) > 120 or len(terms) > 8 or kind and kind not in KINDS
            or not 0 <= offset <= 100000):
        raise ValueError("请输入 120 字以内的关键词，或检查资料类别和翻页位置。")
    params = {"phrase": "".join(terms), "terms": terms, "kind": kind,
              "offset": offset, "limit": PAGE_SIZE + 1}
    result = {"ok": True, "available": False, "items": [], "nextOffset": None,
              "notice": "来源为本机归档。适用日期和条件请核对正式文件，整理材料仅供参考。"}
    with trade_store.database() as db, db.cursor() as cur:
        if not library_present(cur):
            return result
        cur.execute(FIND_FILES if terms else BROWSE_FILES, params)
        rows = cur.fetchall()
        origins = origins_for(cur, list(dict.fromkeys(row[3] for row in rows[:PAGE_SIZE])))
    result["available"] = True
    if len(rows) > PAGE_SIZE:
        result["nextOffset"] = offset + PAGE_SIZE
    for filename, kind, count, digest, page, rank, body in rows[:PAGE_SIZE]:
        result["items"].append({
            "filename": filename, "kind": kind, "sha256": digest, "page": page,
            "pageCount": count, "excerpt": excerpt(body, terms) if rank else "",
            "match": ("body" if rank else "filename") if terms else "catalog",
            "origins": origins.get(digest, []),
            "url": f"{PATH}/{digest}.pdf#page={page}",
        })
    return result


def read_pdf(digest):
    with trade_store.database() as db, db.cursor() as cur:
        if not library_present(cur):
            return None
        cur.execute("""SELECT c.filename, d.pdf FROM public.policy_library_current c
                       JOIN public.policy_library_document d ON d.digest = c.digest
                       WHERE c.digest = %s AND d.kind <> 'training' ORDER BY c.filename LIMIT 1""", (digest,))
        row = cur.fetchone()
        return (row[0], bytes(row[1])) if row else None


def local_request(handler):
    if not handler.app.local or not ipaddress.ip_address(handler.client_address[0]).is_loopback:
        return False
    port = handler.server.server_port
    names = ("127.0.0.1", "localhost", "[::1]")
    hosts = {f"{name}:{port}" for name in names}
    if port == 80:
        hosts.update(names)
    return (handler.headers.get("Host", "").lower() in hosts
            and not any(key.lower().startswith("x-forwarded-")
                        or key.lower() in {"via", "forwarded", "x-real-ip"}
                        for key in handler.headers))


def serve(handler, route):
    import os
    import published_policy_library
    if os.getenv("HAINAN_RAG_PUBLISHED") == "1":
        return published_policy_library.serve(handler, route, PATH)
    if not local_request(handler):
        handler.fail(404, "没有这项资源")
        return
    try:
        if route == PATH + "/rag":
            import policy_rag_assistant
            if not policy_rag_assistant.enabled():
                handler.fail(404, "没有这项资源")
                return
            params = parse_qs(urlsplit(handler.path).query, max_num_fields=1)
            question = params.get("q", [""])[0].strip()
            if set(params) != {"q"} or not 1 <= len(question) <= 300:
                raise ValueError("请输入 1 至 300 字的法规问题。")
            from policy_rag_search import search as rag_search
            handler.json(200, {"items":rag_search(question), "source":"本机法规库"})
            return
        if route == PATH:
            params = parse_qs(urlsplit(handler.path).query, keep_blank_values=True, max_num_fields=3)
            if set(params) - {"q", "kind", "offset"} or any(len(v) != 1 for v in params.values()):
                raise ValueError("查询参数无效。")
            position = params.get("offset", ["0"])[0]
            if not re.fullmatch(r"[0-9]{1,6}", position):
                raise ValueError("翻页位置无效。")
            handler.json(200, search(params.get("q", [""])[0], params.get("kind", [""])[0], int(position)))
            return
        name = route[len(PATH) + 1:]
        if re.fullmatch(r"[a-f0-9]{64}\.pdf", name):
            item = read_pdf(name[:-4])
            if item:
                filename, pdf = item
                handler.send_body(200, pdf, "application/pdf", {
                    "Content-Disposition": f"inline; filename=\"{name}\"; filename*=UTF-8''{quote(filename, safe='')}",
                    "Cache-Control": "private, no-store", "X-Frame-Options": "SAMEORIGIN",
                })
                return
        handler.fail(404, "找不到这份资料。")
    except ValueError as exc:
        handler.fail(400, str(exc))
    except trade_store.CatalogUnavailable:
        handler.fail(503, "本地资料库暂时无法连接。")
