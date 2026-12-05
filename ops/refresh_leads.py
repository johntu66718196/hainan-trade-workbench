"""Rebuild leads-snapshot.json by reading each official notice again.

    python ops/refresh_leads.py                 re-read the notices already in the snapshot
    python ops/refresh_leads.py URL [URL ...]   add notices by their page address
    python ops/refresh_leads.py --discover      also search for new notices (needs DEEPSEEK_API_KEY)
    python ops/refresh_leads.py --reading FILE  merge reading notes {url: [{point, quote}]}; unquoted notes are dropped
"""
import argparse
import json
import os
import sys
import tempfile
import time
from datetime import datetime
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import lead_service as leads  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("urls", nargs="*")
    parser.add_argument("--discover", action="store_true")
    parser.add_argument("--reading")
    args = parser.parse_args()
    key = os.getenv("DEEPSEEK_API_KEY", "").strip()
    # Curated municipal and corporate notices have different source formats.
    old = {lead["url"]: lead for lead in leads.notice_index()["leads"]}
    notes = json.loads(Path(args.reading).read_text("utf-8")) if args.reading else {}
    notes = {leads.notice_url(url): points for url, points in notes.items()}
    urls = list(old) + [leads.notice_url(url) for url in args.urls]
    if args.discover:
        if not key:
            parser.error("--discover 需要 DEEPSEEK_API_KEY")
        words = [item["words"][0] for item in leads.PRODUCTS] + ["泵站备件", "工业测量设备", "口内扫描仪", "救护车"]
        for word in words:
            urls += leads.discover(key, word)
    book = []
    reads = 0
    for url in dict.fromkeys(urls):
        try:
            lead, text = leads.read_page(url)
            reads += 1
            given = notes.get(url) or old.get(url, {}).get("reading")
            if given:
                kept = leads.verified_points(given, text)
                lead.update(reading=kept, method="程序提取，阅读要点经原文核对")
                for dropped in [p for p in given if p not in kept]:
                    print("  未在原文中找到，已丢弃:", dropped, file=sys.stderr)
            elif key:
                try:
                    lead = leads.enrich(key, lead, text)
                except (OSError, HTTPException, ValueError, RuntimeError) as error:
                    print("reading unavailable", url, error, file=sys.stderr)
            book.append(lead)
            print("ok ", lead["budget"]["yuan"], lead["title"])
        except (OSError, HTTPException) as error:
            gone = isinstance(error, HTTPError) and error.code in (404, 410)
            if not gone and url in old:
                book.append(old[url])
            print("gone" if gone else "unavailable", url, error, file=sys.stderr)
        except (ValueError, RuntimeError) as error:
            print("skip", url, error, file=sys.stderr)
        time.sleep(leads.GAP)
    if not reads and book and len(book) == len(old):
        print("本次未读到新的公告原文，保留上次的核对时间。", file=sys.stderr)
        return
    result = {"checkedAt": datetime.now(leads.BEIJING).isoformat(timespec="seconds"), "source": leads.SOURCE, "leads": book}
    draft = tempfile.NamedTemporaryFile(mode="w", dir=leads.SNAPSHOT.parent, encoding="utf-8", delete=False)
    path = Path(draft.name)
    try:
        with draft:
            json.dump(result, draft, ensure_ascii=False, indent=1)
            draft.write("\n")
        path.replace(leads.SNAPSHOT)
    finally:
        path.unlink(missing_ok=True)
    print(len(book), "条线索写入", leads.SNAPSHOT.name)


if __name__ == "__main__":
    main()
