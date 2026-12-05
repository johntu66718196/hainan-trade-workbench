"""Build the hash-bound publication manifest from the local archive and three reviewed public originals."""

import argparse
import hashlib
import importlib.util
import ipaddress
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from psycopg2.extras import execute_values

from trade_licences import LICENCES
from trade_store import database

OLD_RECEIPT = "d760e38d60ba55d2a7445642e37914f82b52616529985ec2a3dd934e8463a070"
INDUSTRIAL_PDF = (
    "https://www.ndrc.gov.cn/xxgk/zcfb/fzggwl/202312/P020231229700886191069.pdf"
)
INDUSTRIAL_DIGEST = "4cdda25d69d62405d20abea276e2058fab7766e0a2feb80569bef287f44d2170"
HAINAN = (
    "https://www.hainan.gov.cn/hainan/szfbgtwj/202507/34db38ab60e9494296ff974330cf0297"
)
EX_FILES = (
    "http://www.customs.gov.cn/customs/fileDir/resource/cms/article/2480148/6916581/"
)
FORMS = (
    "8c662540320d4bec9f97b08e152898a1",
    "958bc7afb4574a339aac6aeefc35e9fa",
    "27cf300de7d149639cad87eaa74d8f62",
    "b49e0fdf5407449d98e95cbdf73aa6d8",
    "feede54a8b1e40ff94ac5bd728e7121b",
)
FORMS_PREFIX = (
    "8df570d0be14",
    "34c7f5a6ab32",
    "c008dddc0ccd",
    "5ce6672f881f",
    "e4f32ef6ac6e",
)
# Short keys below resolve only within the immutable OLD_RECEIPT. Each entry
# was matched to an issuer publication, its listed annex, or an official copy.
REVIEWED = {
    "83dce673cd29": EX_FILES + "2025123117385435318.xlsx",
    "415b8d95d8c3": EX_FILES + "2025123117390782659.xlsx",
    "cc7cc86c5346": "https://www.customs.gov.cn/customs/302249/2480148/6176885/index.html",
    "8d5ef198bef6": "https://www.customs.gov.cn/customs/302249/2480148/6176885/index.html",
    "a79a475e111d": "https://picpolicy.mofcom.gov.cn/file/20260204/14741770186703873.xlsx",
    "b31cbbf0fbbb": "https://iitb.hainan.gov.cn/iitb/xnyqcfa/202606/3e28a7c205f64ef88d291395f7a94b4d/files/ae601c074e0f4d98868120bfed7fbfb1.docx",
    "10ccdd9f05c9": "https://www.tid.gov.hk/en/tradecircular/files/2025/ci6342025a.pdf",
    "7b3798c6fceb": "http://www.customs.gov.cn/customs/2025-07/23/article_2025121223525725650.html",
    "717bf711ca95": "http://www.customs.gov.cn/customs/2025-12/31/article_2025123119403025129.html",
    "7a9dd9c8f4e6": "https://www.ndrc.gov.cn/xxgk/zcfb/ghxwj/202403/t20240301_1364306.html",
    "d34f86987ca0": HAINAN + ".shtml",
    "bb90a5daa563": "https://zj.singlewindow.cn/detail/article/2026_1/1_6/1767777745749_1.shtml",
    **{
        prefix: HAINAN + "/files/" + name + ".docx"
        for prefix, name in zip(FORMS_PREFIX, FORMS)
    },
}
# Pre-existing official downloads, separate from the original 142-PDF receipt.
# Keep this list fixed so later, unreviewed downloads cannot silently enter a release.
EXTRA_PUBLIC = {
    "a9946a3aa85c",
    "97e19c7b7d15",
    "cbcfaecc6f15",
    "a6283d13a214",
    "4e0b7d6fee27",
}
PRIVATE_REASON = {
    "training": "赛题或练习，保留本机教学使用",
    "technical": "项目内部技术、审计或复算资料",
    "reference": "项目整理稿、备忘或台账，保留本机",
    "link": "导航或资料线索，保留本机",
    "historical": "历史资料或已废止政策整理，保留本机核对",
}


def official(url):
    p = urlsplit(url)
    host = p.hostname or ""
    return (
        p.scheme in ("http", "https")
        and not p.username
        and not p.password
        and p.port in (None, 80, 443)
        and (
            host in ("gov.cn", "gov.hk", "www.singlewindow.cn", "zj.singlewindow.cn")
            or host.endswith((".gov.cn", ".gov.hk"))
        )
    )


def register_batch(cur, members, title):
    members = sorted(members)
    if len({n for n, d in members}) != len(members) or len(
        {d for n, d in members}
    ) != len(members):
        raise ValueError("Duplicate archive filename or digest")
    rec = hashlib.sha256(
        json.dumps(members, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()
    cur.execute(
        "INSERT INTO policy_library_import(id,file_count,root_name) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id",
        (rec, len(members), title),
    )
    if cur.fetchone():
        execute_values(
            cur,
            "INSERT INTO policy_library_member(import_id,filename,digest) VALUES %s",
            [(rec, n, d) for n, d in members],
        )
    cur.execute(
        "SELECT filename,digest FROM policy_library_member WHERE import_id=%s", (rec,)
    )
    if sorted(cur.fetchall()) != members:
        raise ValueError("Stored receipt mismatch")
    return rec


def prepare_extra(industry):
    extra = {}
    for src in LICENCES.values():
        title = src["title"] + "（附件）.pdf"
        extra[title] = (
            ROOT / "trade_sources" / src["filename"],
            src["sha256"],
            src["publication_url"],
        )
    extra["产业结构调整指导目录（2024年本，附件）.pdf"] = (
        industry,
        INDUSTRIAL_DIGEST,
        INDUSTRIAL_PDF,
    )
    return extra


def build(industry, output):
    extra = prepare_extra(industry)
    importer_spec = importlib.util.spec_from_file_location(
        "local_archive_importer", ROOT / "ops/import-policy-library.py"
    )
    importer = importlib.util.module_from_spec(importer_spec)
    importer_spec.loader.exec_module(importer)
    rows = []
    with database("write") as db, db.cursor() as cur:
        cur.execute("SELECT current_database(),host(inet_server_addr())")
        name, host = cur.fetchone()
        if name != "hainan_trade_catalog" or not ipaddress.ip_address(host).is_loopback:
            raise ValueError("Local catalog required")
        cur.execute(
            "SELECT pg_advisory_xact_lock(hashtext('hainan-policy-library-import'))"
        )
        cur.execute(
            "SELECT m.filename,m.digest FROM policy_library_member m JOIN policy_library_current c USING(filename,digest) WHERE m.import_id=%s",
            (OLD_RECEIPT,),
        )
        original = cur.fetchall()
        if len(original) != 142:
            raise ValueError(
                "Source receipt or current rows changed, review them before publication"
            )
        cur.execute(
            """SELECT DISTINCT c.filename,c.digest FROM policy_library_current c JOIN policy_library_origin o USING(digest)
                       WHERE o.method='official_download' AND c.digest <> ALL(%s)""",
            ([d for n, d in original],),
        )
        preexisting = sorted(
            (n, d) for n, d in cur.fetchall() if d[:12] in EXTRA_PUBLIC
        )
        if len(preexisting) != len(EXTRA_PUBLIC):
            raise ValueError("Reviewed regulatory downloads missing")
        for fname, (pdf, digest, url) in extra.items():
            raw = pdf.read_bytes()
            if hashlib.sha256(raw).hexdigest() != digest or not official(url):
                raise ValueError("Source integrity: " + fname)
            cur.execute(
                "SELECT digest FROM policy_library_current WHERE filename=%s", (fname,)
            )
            existing = cur.fetchone()
            if existing and existing[0] != digest:
                raise ValueError("Conflicting active file: " + fname)
            cur.execute(
                "SELECT digest FROM policy_library_document WHERE digest=%s", (digest,)
            )
            if not cur.fetchone():
                pages = importer.read_pages(raw, fname)
                cur.execute(
                    "INSERT INTO policy_library_document(digest,filename,kind,pdf,page_count,byte_count) VALUES (%s,%s,%s,%s,%s,%s)",
                    (digest, fname, "attachment", raw, len(pages), len(raw)),
                )
                execute_values(
                    cur,
                    "INSERT INTO policy_library_page(digest,page,body,search_text) VALUES %s",
                    [(digest, *row) for row in pages],
                )
            cur.execute(
                "INSERT INTO policy_library_current(filename,digest) VALUES (%s,%s) ON CONFLICT DO NOTHING",
                (fname, digest),
            )
            cur.execute(
                "INSERT INTO policy_library_origin(digest,url,method) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                (digest, url, "reviewed_publisher_reference"),
            )
        extras = [(n, ds) for n, (_, ds, _) in extra.items()]
        added = {ds: u for _, ds, u in extra.values()}
        incr = register_batch(cur, extras, "2026-12 经核对新增的三项官方目录")
        members = original + preexisting + extras
        combined = register_batch(cur, members, "海南税贸本机公私分级资料集")
        oldids = {d for n, d in original}
        moreids = {d for n, d in preexisting}
        for fname, digest in sorted(members):
            cur.execute(
                "SELECT kind,page_count,byte_count FROM policy_library_document WHERE digest=%s",
                (digest,),
            )
            kind, pages, size = cur.fetchone()
            cur.execute(
                "SELECT url,method FROM policy_library_origin WHERE digest=%s ORDER BY method,url",
                (digest,),
            )
            sources = [(u, m) for u, m in cur.fetchall() if official(u)]
            source, method = next(iter(sources), ("", ""))
            if digest in added:
                source, method = added[digest], "reviewed_publisher_reference"
            if not source and digest in oldids and digest[:12] in REVIEWED:
                source, method = REVIEWED[digest[:12]], "reviewed_publisher_reference"
                cur.execute(
                    "INSERT INTO policy_library_origin(digest,url,method) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                    (digest, source, method),
                )
            allow = bool(
                source
                and official(source)
                and kind in ("document", "attachment", "reprint", "commentary")
            )
            reason = (
                "收录公开政策文本或官方附件的归档版。"
                if allow
                else PRIVATE_REASON.get(
                    kind, "原件与权威发布页关联不足，或为第三方转载，保留本机"
                )
            )
            if allow and kind in ("commentary", "reprint"):
                reason = "政府部门公开解读或转载，明示来源类型"
            rows.append(
                {
                    "sha256": digest,
                    "filename": fname,
                    "kind": kind,
                    "pages": pages,
                    "bytes": size,
                    "publicSearch": allow,
                    "publicPdf": allow,
                    "cloudAllowed": allow,
                    "sourceUrl": source,
                    "sourceMethod": method,
                    "reason": reason,
                    "originBatch": (
                        "original"
                        if digest in oldids
                        else "official_lists"
                        if digest in moreids
                        else "added_public"
                    ),
                }
            )
        public = register_batch(
            cur,
            [(r["filename"], r["sha256"]) for r in rows if r["cloudAllowed"]],
            "海南税贸已核对公开资料",
        )
    manifest = {
        "schema": 1,
        "archiveReceipt": combined,
        "publicReceipt": public,
        "originalReceipt": OLD_RECEIPT,
        "additionReceipt": incr,
        "documents": rows,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_name(f".{output.name}.{uuid4().hex}.tmp")
    try:
        tmp.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8"
        )
        tmp.replace(output)
    finally:
        tmp.unlink(missing_ok=True)
    return manifest


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--industry-pdf", required=True, type=Path)
    cli.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).with_name("policy-rag-public-manifest.json"),
    )
    args = cli.parse_args()
    result = build(args.industry_pdf, args.output)
    print(
        json.dumps(
            {k: v for k, v in result.items() if k != "documents"}
            | {
                "documents": len(result["documents"]),
                "public": sum(r["cloudAllowed"] for r in result["documents"]),
            }
        )
    )
