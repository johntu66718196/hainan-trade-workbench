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
import time
from datetime import datetime
from http.client import HTTPException
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import lead_service as leads  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("urls", nargs="*")
    parser.add_argument("--discover", action="store_true")
    parser.add_argument("--reading")
    args = parser.parse_args()
    key = os.getenv("DEEPSEEK_API_KEY", "").strip()
    old = {lead["url"]: lead for lead in leads.snapshot()["leads"]}
    notes = json.loads(Path(args.reading).read_text("utf-8")) if args.reading else {}
    notes = {leads.notice_url(url): points for url, points in notes.items()}
    urls = list(old) + [leads.notice_url(url) for url in args.urls]
    if args.discover:
        if not key:
            parser.error("--discover 需要 DEEPSEEK_API_KEY")
        for item in leads.PRODUCTS:
            urls += leads.discover(key, item["words"][0])
    book = []
    for url in dict.fromkeys(urls):
        try:
            lead, text = leads.read_page(url)
            given = notes.get(url) or old.get(url, {}).get("reading")
            if given:
                kept = leads.verified_points(given, text)
                lead.update(reading=kept, method="程序提取，阅读要点经原文核对")
                for dropped in [p for p in given if p not in kept]:
                    print("  未在原文中找到，已丢弃:", dropped, file=sys.stderr)
            elif key:
                lead = leads.enrich(key, lead, text)
            book.append(lead)
            print("ok ", lead["budget"]["yuan"], lead["title"])
        except (ValueError, OSError, RuntimeError, HTTPException) as error:
            print("skip", url, error, file=sys.stderr)
        time.sleep(leads.GAP)
    result = {"checkedAt": datetime.now(leads.BEIJING).isoformat(timespec="seconds"), "source": leads.SOURCE, "leads": book}
    leads.SNAPSHOT.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", "utf-8")
    print(len(book), "条线索写入", leads.SNAPSHOT.name)


if __name__ == "__main__":
    main()
