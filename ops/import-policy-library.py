"""Import a local reference collection as immutable PDFs with searchable pages."""
import argparse
import hashlib
import ipaddress
import json
from pathlib import Path
import sys
import unicodedata

import fitz
from psycopg2.extras import execute_values

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from policy_library_metadata import classify
from policy_library_provenance import read_labeled_pages, read_provenance
from trade_store import database

SCHEMA = """
CREATE TABLE IF NOT EXISTS policy_library_document (
    digest text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
    filename text NOT NULL, kind text NOT NULL, pdf bytea NOT NULL,
    page_count integer NOT NULL CHECK (page_count > 0),
    byte_count integer NOT NULL CHECK (byte_count = octet_length(pdf)),
    loaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS policy_library_page (
    digest text NOT NULL REFERENCES policy_library_document,
    page integer NOT NULL CHECK (page > 0), body text NOT NULL, search_text text NOT NULL,
    PRIMARY KEY (digest, page)
);
CREATE TABLE IF NOT EXISTS policy_library_import (
    id text PRIMARY KEY, file_count integer NOT NULL, root_name text NOT NULL,
    loaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS policy_library_member (
    import_id text NOT NULL REFERENCES policy_library_import,
    filename text NOT NULL, digest text NOT NULL REFERENCES policy_library_document,
    PRIMARY KEY (import_id, filename)
);
CREATE TABLE IF NOT EXISTS policy_library_current (
    filename text PRIMARY KEY, digest text NOT NULL REFERENCES policy_library_document
);
CREATE TABLE IF NOT EXISTS policy_library_origin (
    digest text NOT NULL REFERENCES policy_library_document, url text NOT NULL,
    method text NOT NULL, PRIMARY KEY (digest, url, method)
);
"""


def normalized(text):
    return "".join(unicodedata.normalize("NFKC", text).casefold().split())


def read_pages(data, filename):
    with fitz.open(stream=data, filetype="pdf") as doc:
        if doc.needs_pass or not doc.page_count:
            raise ValueError(f"无法读取 PDF：{filename}")
        pages = []
        for page in doc:
            # Keep layout whitespace and page breaks in the stored text. Compact
            # whitespace only in the separate search column (split CJK glyphs).
            body = page.get_text("text", sort=True).replace("\x00", "")
            pages.append((page.number + 1, body, normalized(body)))
        return pages


def load(folder):
    folder = folder.resolve(strict=True)
    files = sorted(folder.rglob("*"), key=lambda path: path.as_posix())
    files = [p for p in files if p.is_file() and p.suffix.lower() == ".pdf"]
    if not files:
        raise ValueError("目录内没有 PDF")
    manifest = []
    added = 0
    with database("write") as conn, conn.cursor() as cur:
        cur.execute("SELECT current_database(), host(inet_server_addr())")
        db, host = cur.fetchone()
        if db != "hainan_trade_catalog" or host is None or not ipaddress.ip_address(host).is_loopback:
            raise ValueError("需要连接本机的 hainan_trade_catalog 数据库")
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('hainan-policy-library-import'))")
        cur.execute(SCHEMA)
        for path in files:
            name = path.relative_to(folder).as_posix()
            data = path.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            manifest.append((name, digest))
            cur.execute("SELECT page_count FROM policy_library_document WHERE digest=%s", (digest,))
            if cur.fetchone() is not None:
                continue
            pages = read_pages(data, name)
            cur.execute("""INSERT INTO policy_library_document
                (digest, filename, kind, pdf, page_count, byte_count) VALUES (%s,%s,%s,%s,%s,%s)""",
                (digest, name, classify(name), data, len(pages), len(data)))
            execute_values(cur, """INSERT INTO policy_library_page (digest,page,body,search_text)
                VALUES %s""", ((digest, *page) for page in pages), page_size=80)
            added += 1

        receipt = hashlib.sha256(json.dumps(manifest, ensure_ascii=False,
                               separators=(",", ":")).encode("utf-8")).hexdigest()
        cur.execute("""INSERT INTO policy_library_import(id,file_count,root_name)
            VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""", (receipt, len(files), folder.name))
        if cur.fetchone():
            execute_values(cur, "INSERT INTO policy_library_member(import_id,filename,digest) VALUES %s",
                           ((receipt, name, digest) for name, digest in manifest))
        # Supersede a changed file by name, retaining previous bytes and import receipts.
        # Do not remove records for files omitted from a later partial delivery.
        execute_values(cur, """INSERT INTO policy_library_current(filename,digest) VALUES %s
            ON CONFLICT (filename) DO UPDATE SET digest=excluded.digest
            WHERE policy_library_current.digest IS DISTINCT FROM excluded.digest""", manifest)

        origins = [(digest, url, "ledger_sha256")
                   for digest, urls in read_provenance(folder).items() for url in urls]
        origins.extend((digest, url, "pdf_source_link")
                       for digest, url in read_labeled_pages(folder).items())
        if origins:
            execute_values(cur, """INSERT INTO policy_library_origin(digest,url,method)
                VALUES %s ON CONFLICT DO NOTHING""", origins)

        cur.execute("""SELECT count(*), coalesce(sum(d.page_count),0), coalesce(sum(d.byte_count),0),
            (SELECT count(*) FROM policy_library_member m JOIN policy_library_page p USING(digest)
             WHERE m.import_id=%s)
            FROM policy_library_member m JOIN policy_library_document d USING(digest)
            WHERE m.import_id=%s""", (receipt, receipt))
        count, page_count, byte_count, stored_pages = cur.fetchone()
        if count != len(files) or page_count != stored_pages:
            raise RuntimeError("文件和页数校验失败，已取消本次导入")
    return {"receipt": receipt, "files": count, "new_files": added, "pages": int(page_count),
            "bytes": int(byte_count)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    print(json.dumps(load(parser.parse_args().folder), ensure_ascii=False))
