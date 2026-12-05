"""Transfer a consistent public trade catalogue snapshot between the project databases.

Export reads a PG repeatable-read snapshot. Apply verifies hashes and table layouts,
merges facts in a single transaction, and leaves machine-specific job/audit logs alone.
The five government-published attachments needed by the register are selected by
their recorded public URLs and content hashes; the private PDF library is excluded.
"""
import argparse
import ast
import hashlib
import io
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED

import psycopg2
from psycopg2 import sql

TABLES = (
    "trade_source", "trade_revision", "trade_item", "trade_attachment",
    "trade_rate_publication", "trade_rate_evidence", "trade_notice_text_version", "trade_notice_text_read",
    "trade_medical_batch", "trade_medical_fact", "trade_medical_batch_fact", "trade_medical_state",
    "trade_quality_document", "trade_quality_sample", "trade_quality_batch", "trade_quality_branch",
    "trade_quality_state", "trade_quality_visit",
    "policy_library_document", "hn_notice_publication", "hn_notice_member", "hn_notice_current",
)
PDF = "policy_library_document"
OFFICIAL = {"dofcom.hainan.gov.cn", "www.mofcom.gov.cn", "picpolicy.mofcom.gov.cn", "www.tid.gov.hk"}
HERE = Path(__file__).resolve().parent
VERSION = 1


def names(columns):
    return sql.SQL(",").join(map(sql.Identifier, columns))


def layout(cur, table):
    cur.execute("""SELECT attname FROM pg_attribute WHERE attrelid=to_regclass(%s) AND attnum>0
                   AND NOT attisdropped ORDER BY attnum""", ("public." + table,))
    cols = [r[0] for r in cur.fetchall()]
    cur.execute("""SELECT a.attname FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey)
                   WITH ORDINALITY AS k(num,ord) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num
                   WHERE i.indrelid=to_regclass(%s) AND i.indisprimary ORDER BY k.ord""", ("public." + table,))
    keys = [r[0] for r in cur.fetchall()]
    if not cols or not keys:
        raise RuntimeError("Missing public catalogue table or primary key: " + table)
    return cols, keys


def stream_rows(cur, table, cols, keys, subset=False):
    table_id = sql.Identifier("public", table)
    guards = []
    if table == PDF:
        guards.append(sql.SQL("EXISTS (SELECT 1 FROM public.hn_notice_publication n WHERE n.archive_pdf = t.digest)"))
    if subset:
        guards.append(sql.SQL("EXISTS (SELECT 1 FROM incoming s WHERE {})").format(
            sql.SQL(" AND ").join(sql.SQL("s.{0}=t.{0}").format(sql.Identifier(k)) for k in keys)))
    query = sql.SQL("COPY (SELECT {} FROM {} t {} ORDER BY {}) TO STDOUT").format(
        names(cols), table_id, sql.SQL("WHERE ") + sql.SQL(" AND ").join(guards) if guards else sql.SQL(""), names(keys))
    data = io.BytesIO()
    cur.copy_expert(query.as_string(cur), data)
    return data.getvalue()


def db_options(cur):
    cur.execute("SET LOCAL TIME ZONE 'UTC'")
    cur.execute("SET LOCAL DateStyle TO ISO, YMD")
    cur.execute("SET LOCAL bytea_output TO hex")
    cur.execute("SET LOCAL search_path TO public, pg_catalog")


def assert_public(cur):
    cur.execute("""SELECT p.source_url,p.digest,p.archive_pdf,d.pdf,p.html FROM hn_notice_publication p
                   LEFT JOIN policy_library_document d ON d.digest=p.archive_pdf""")
    for url, digest, file_digest, pdf, html in cur:
        target = urlsplit(url)
        body = pdf if file_digest else html
        if (target.scheme != "https" or target.hostname not in OFFICIAL or target.username or not body
                or hashlib.sha256(body).hexdigest() != digest or (file_digest and file_digest != digest)):
            raise RuntimeError("A notice source or original file could not be verified")


def schema_text(filename):
    tree = ast.parse((HERE/filename).read_text("utf-8-sig"))
    return next(ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign)
                and any(isinstance(var, ast.Name) and var.id == "SCHEMA" for var in node.targets))


def manifest_entry(data, cols, keys):
    return {"columns": cols, "keys": keys, "rows": data.count(b"\n"), "sha256": hashlib.sha256(data).hexdigest()}


def export(db, archive):
    db.set_session(readonly=True, isolation_level="REPEATABLE READ")
    records = {}
    with db, db.cursor() as cur, ZipFile(archive, "x", compression=ZIP_DEFLATED) as out:
        db_options(cur)
        assert_public(cur)
        for t in TABLES:
            cols, keys = layout(cur,t)
            data = stream_rows(cur,t,cols,keys)
            records[t] = manifest_entry(data,cols,keys)
            out.writestr(t+".copy",data)
        out.writestr("manifest.json", json.dumps({"version": VERSION, "tables":records}).encode())
    return {t: {k:r[k] for k in ("rows","sha256")} for t,r in records.items()}


def apply(db, archive, require_exact=False, expected_current=None):
    result = {}
    with db, db.cursor() as cur, ZipFile(archive) as inp:
        db_options(cur)
        cur.execute("SET LOCAL lock_timeout='12s'")
        cur.execute("SET LOCAL statement_timeout='120s'")
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('hainan-public-catalog-publish'))")
        manifest = json.loads(inp.read("manifest.json"))
        if manifest.get("version") != VERSION or list(manifest["tables"]) != list(TABLES):
            raise ValueError("Unexpected catalogue manifest")
        cur.execute(schema_text("import-policy-library.py").split(";", 1)[0])
        cur.execute(schema_text("refresh_public_lists.py"))
        cur.execute(sql.SQL("LOCK {} IN SHARE ROW EXCLUSIVE MODE").format(
            sql.SQL(",").join(sql.Identifier("public",t) for t in TABLES)))
        if expected_current:
            current = {}
            for t in TABLES:
                cols,keys = layout(cur,t)
                current[t] = hashlib.sha256(stream_rows(cur,t,cols,keys)).hexdigest()
            if fingerprint(current) != expected_current:
                raise ValueError("Cloud catalogue changed; review the current snapshot before publishing")
        for t in TABLES:
            cols, keys = layout(cur,t)
            data = inp.read(t+".copy")
            expected = manifest_entry(data,cols,keys)
            if expected != manifest["tables"][t]:
                raise ValueError("Catalogue signature or layout mismatch: "+t)
            table = sql.Identifier("public",t)
            cur.execute(sql.SQL("CREATE TEMP TABLE incoming ON COMMIT DROP AS SELECT * FROM {} WITH NO DATA").format(table))
            cur.copy_expert(sql.SQL("COPY incoming ({}) FROM STDIN").format(names(cols)).as_string(cur), io.BytesIO(data))
            # Never move a deliberately pinned cloud source to another edition.
            if t == "trade_source":
                cur.execute("""SELECT a.key FROM trade_source a JOIN incoming b USING(key)
                               WHERE a.pinned AND (a.active_digest IS DISTINCT FROM b.active_digest OR NOT b.pinned)""")
                if cur.fetchone():
                    raise ValueError("Pinned cloud edition differs from the incoming snapshot")
            values = [c for c in cols if c not in keys]
            update = sql.SQL("NOTHING")
            if values:
                update = sql.SQL("UPDATE SET {} WHERE ROW({}) IS DISTINCT FROM ROW({})").format(
                    sql.SQL(",").join(sql.SQL("{0}=EXCLUDED.{0}").format(sql.Identifier(c)) for c in values),
                    names_qualified("dest",values),names_qualified("excluded",values))
            cur.execute(sql.SQL("INSERT INTO {} AS dest ({}) SELECT {} FROM incoming ON CONFLICT ({}) DO {}")
                        .format(table,names(cols),names(cols),names(keys),update))
            changed = cur.rowcount
            # The document membership FK table is synchronized later in dependency order.
            if t != PDF:
                actual = stream_rows(cur,t,cols,keys,subset=True)
                if hashlib.sha256(actual).hexdigest() != expected["sha256"]:
                    raise ValueError("Read-back mismatch: "+t)
            cur.execute("DROP TABLE incoming")
            result[t] = {"rows":expected["rows"],"sha256":expected["sha256"],"changed":changed}
        assert_public(cur)
        audit_tables = TABLES if require_exact else ("trade_source", "trade_medical_state", "trade_quality_state", "hn_notice_current", PDF)
        for t in audit_tables:
            cols,keys = layout(cur,t)
            if hashlib.sha256(stream_rows(cur,t,cols,keys)).hexdigest() != manifest["tables"][t]["sha256"]:
                raise ValueError("Active scope differs between source and destination: "+t)
        cur.execute(sql.SQL("GRANT SELECT ON {} TO catalog_read").format(
            sql.SQL(",").join(sql.Identifier("public",t) for t in TABLES)))
    return result


def names_qualified(prefix, cols):
    return sql.SQL(",").join(sql.Identifier(prefix,c) for c in cols)


def fingerprint(hashes):
    return hashlib.sha256(json.dumps(hashes, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("mode",choices=("export","apply"))
    cli.add_argument("archive",type=Path)
    cli.add_argument("--env-file",type=Path,help="Path to existing project PG role environment file")
    cli.add_argument("--receipt",type=Path)
    cli.add_argument("--expect-current",help="Full digest from the last read-only cloud check")
    cli.add_argument("--require-exact",action="store_true",help="Roll back if any cloud-only row remains")
    args=cli.parse_args()
    role="read" if args.mode=="export" else "write"
    env="HAINAN_TRADE_PG_"+role.upper()
    if args.env_file:
        dsn=next(line[len(env)+1:] for line in args.env_file.read_text("utf8").splitlines() if line.startswith(env+"="))
    else:
        sys.path.insert(0,str(HERE.parent))
        from trade_store import dsn as connection_string
        dsn=connection_string(role)
    conn=psycopg2.connect(dsn,connect_timeout=5)
    try:
        result = (export(conn,args.archive) if args.mode == "export" else
                  apply(conn,args.archive,args.require_exact,args.expect_current))
    finally:
        conn.close()
    receipt={"mode":args.mode,"tables":result,"fingerprint":fingerprint({t:r["sha256"] for t,r in result.items()})}
    if args.receipt:
        args.receipt.write_text(json.dumps(receipt,ensure_ascii=False,indent=2),encoding="utf8")
    print(f"{args.mode}: {len(result)} tables; " + ", ".join(f"{t}={result[t]['rows']}" for t in
          ("trade_source","trade_item","trade_rate_evidence","trade_quality_sample","hn_notice_member",PDF)))


if __name__=="__main__":
    main()
