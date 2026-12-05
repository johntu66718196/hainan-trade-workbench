"""Rebuild the browser registry from four reviewed Hainan Commerce originals, or --check it."""
import argparse
import hashlib
import json
from pathlib import Path

from refresh_public_lists import HN, PILOT, PDFS, SUPPLIERS, database, pilot_rows, supplier_rows


TARGET = Path(__file__).resolve().parents[1] / "public-company-notices.json"
APPROVED = {
    HN + "202512/c87ca8f4560f4c0cb5be3be9822878fb.shtml": "ace7366deedbc4a39c4168cedae25305308c837b8fe4555d77f8f8fc5c9bd48d",
    HN + "202601/cbad3f8f5f9244b0954900d87c5120f6.shtml": "b19f7394b113859c34c2b82b13760b32870fa312b69782260e8f91465c8d5719",
    HN + "202611/dbb1cc3bc0fb42d7a00ef8b874c7c462.shtml": "2dedc4105f0e269f92431a5c4bc762b4d062e352adc27b60e5c7816b6d4bc20c",
    PILOT: "cbcfaecc6f159f41a69360fa610cc2c56d8d91c7a0318c48f5cba6f783a6776b",
}


def export():
    result = {"supplier": [], "filing": []}
    with database() as db, db.cursor() as cur:
        for url, digest in APPROVED.items():
            cur.execute("""SELECT COALESCE(n.html, d.pdf) FROM hn_notice_publication n
                JOIN hn_notice_current c USING(source_url,digest)
                LEFT JOIN policy_library_document d ON d.digest=n.archive_pdf
                WHERE n.source_url=%s AND n.digest=%s""", (url, digest))
            entry = cur.fetchone()
            if not entry or hashlib.sha256(bytes(entry[0])).hexdigest() != digest:
                raise ValueError(f"官方原件发生变动，须复核：{url}")
            body = bytes(entry[0])
            if url == PILOT:
                import fitz
                with fitz.open(stream=body, filetype="pdf") as doc:
                    rows = pilot_rows(doc)
                day = PDFS[PILOT][1]
                records = [{"company": row[0], "page": row[6]} for row in rows]
                kind = "filing"
            else:
                day, companies = SUPPLIERS[url]
                rows = supplier_rows(body, day, companies)
                records = [{"company": row[0], "creditCode": row[2], "goods": row[3],
                            "effective": row[5]} for row in rows]
                kind = "supplier"
            result[kind].append({"published": day, "sourceUrl": url, "sha256": digest, "records": records})
    return json.dumps(result, ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the release snapshot against archived originals")
    args = parser.parse_args()
    output = export().encode("utf-8")
    if args.check:
        existing = TARGET.read_text(encoding="utf-8").encode("utf-8")
        if existing != output:
            raise SystemExit("公开名录与已核验原件不一致")
    else:
        TARGET.write_bytes(output)
    print("公开名录 SHA256", hashlib.sha256(output).hexdigest())
