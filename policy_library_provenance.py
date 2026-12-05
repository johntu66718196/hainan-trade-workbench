"""Recover original-file links attested by the supplied PDF ledgers, offline."""

import hashlib
import re
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit

# PyMuPDF (fitz) is imported where a PDF is read, so importing this module needs no optional package.


def _official_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
        host = parts.hostname or ""
        trusted = host.endswith((".gov.cn", ".gov.hk")) or host in {
            "gov.cn", "gov.hk", "www.singlewindow.cn",
        }
        return bool(
            trusted and parts.scheme in {"https", "http"} and parts.path.strip("/")
            and not parts.username and not parts.password and parts.port in {None, 80, 443}
        )
    except ValueError:
        return False


def _ledger_rows(page):
    import fitz
    links = [link for link in page.get_links() if link.get("uri")]
    for table in page.find_tables().tables:
        rows = table.extract()
        headers = ["".join((cell or "").split()) for cell in rows[0]]
        url_columns = [i for i, name in enumerate(headers) if name in {"来源网址", "公开来源"}]
        if len(url_columns) != 1 or "SHA-256" not in headers or "字节" not in headers:
            continue
        url_col = url_columns[0]
        for row, values in zip(table.rows[1:], rows[1:]):
            digest = "".join((values[headers.index("SHA-256")] or "").split()).lower()
            size = "".join((values[headers.index("字节")] or "").split())
            if not re.fullmatch(r"[0-9a-f]{64}", digest) or not re.fullmatch(r"[0-9]+", size):
                continue
            if not row.cells[url_col]:
                continue
            rect = fitz.Rect(row.cells[url_col])
            # Rows repeat across pages. Bind both the visible URL and its link
            # annotations to this row's URL cell; never join neighbouring rows.
            url = "".join(page.get_textbox(rect).split())
            targets = {
                link["uri"] for link in links
                if rect.contains((link["from"].tl + link["from"].br) / 2)
            }
            if targets == {url} and _official_url(url):
                yield digest, int(size), url


def read_provenance(folder: Path | str) -> dict[str, list[str]]:
    """Return SHA-256 -> official source URL from local ledger evidence.

    Both the byte count and hash must match an actual local PDF. Ambiguous
    source rows are omitted. This makes no claim about the current online file.
    """
    import fitz

    folder = Path(folder)
    expected = defaultdict(set)
    for ledger in sorted(folder.rglob("资料台账*校验值*.pdf")):
        with fitz.open(ledger) as doc:
            for page in doc:
                for digest, size, url in _ledger_rows(page):
                    expected[size, digest].add(url)
    sizes = {size for size, _digest in expected}
    matches = {}
    for path in folder.rglob("*.pdf"):
        size = path.stat().st_size
        if size in sizes:
            with path.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            urls = expected.get((size, digest), set())
            if len(urls) == 1:
                matches[digest] = sorted(urls)
    return matches


def read_labeled_pages(folder: Path | str) -> dict[str, str]:
    """Return SHA-256 -> official webpage explicitly labelled 原网页 by the PDF.

    This identifies the page credited by the supplied copy. It does not
    certify that the PDF is byte-identical to a file hosted at that URL.
    """
    import fitz

    results = {}
    for path in Path(folder).rglob("*.pdf"):
        with fitz.open(path) as doc:
            if not doc.page_count or doc.needs_pass:
                continue
            page = doc[0]
            if not page.search_for("原网页"):
                continue
            targets = {
                link.get("uri") for link in page.get_links()
                if page.get_textbox(link["from"]).strip() == "原网页"
            }
        if len(targets) == 1:
            url = targets.pop()
            if url and _official_url(url):
                with path.open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
                results[digest] = url
    return results
