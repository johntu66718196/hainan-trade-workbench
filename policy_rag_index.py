"""Build a local page-traceable policy index from one verified PDF import batch."""
from contextlib import closing
from collections import Counter, defaultdict
from dataclasses import dataclass
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import sqlite3
import unicodedata
from uuid import uuid4

from local_runtime import windows_state
from policy_rag_terms import tokens

FORMAT = "policy-rag-v1.3"
# Tokenization changes invalidate both the term body and its FTS postings.
TOKENIZER = hashlib.sha256(Path(__file__).with_name("policy_rag_terms.py").read_bytes()).hexdigest()
NUMBER = r"[零〇一二三四五六七八九十百千两0-9]+"
ARTICLE = re.compile(r"^第\s*(" + NUMBER + r")\s*条(?:之(" + NUMBER + r"))?")
CHAPTER = re.compile(r"^第\s*" + NUMBER + r"\s*[章节编]")
SECTION = re.compile(r"^[一二三四五六七八九十百]+、")
ITEM = re.compile(r"^([0-9]{1,4}[.、．])(?=[^\d.])")
ROW = re.compile(r"^(?:\d{1,5}\s+(?:ex\s+)?)?(?P<code>\d{6}|\d{8,10}|\d{4}\.\d{2,6})(?=\s|$)", re.I)
FOOTER = re.compile(r"^(?:[-—]\s*\d+\s*[-—]|\d+\s*/\s*\d+|第\s*\d+\s*页(?:\s*[/，,共]\s*\d+\s*页?)?)$")
HEADER = re.compile(r"税则|税号|号列|商品名称|货品名称|最惠国税率|序号")
LIMIT = 1250


def index_path():
    custom = os.getenv("HAINAN_POLICY_RAG_INDEX")
    if custom:
        return Path(custom)
    if os.name == "nt":
        return windows_state(Path("policy-rag-v1")) / "index.sqlite3"
    return Path.home() / ".local/share/HainanTrade/policy-rag-v1/index.sqlite3"


@dataclass(frozen=True)
class Source:
    digest: str
    filename: str
    kind: str
    page_count: int


@dataclass(frozen=True)
class Chunk:
    page_start: int
    page_end: int
    article: str
    body: str
    context: str


def norm(text):
    return unicodedata.normalize("NFKC", text).strip()


def split_pages(pages):
    """Keep legal articles and tariff rows intact across printed line wraps."""
    label, context, mode = "", "", "prose"
    chapter, header, lead = "", "", ""
    lines = []
    length = 0

    def flush():
        nonlocal lines, length
        if not lines:
            return
        # Chinese paragraph wraps are typographic. Keep table line breaks and
        # spacing because they carry column meanings (especially EX conditions).
        if mode == "row":
            body = "\n".join(text for _, text in lines)
        else:
            body = re.sub(r"(?<=[\u3400-\u9fff])\n(?=[\u3400-\u9fff])", "", "\n".join(text for _, text in lines))
        yield Chunk(lines[0][0], lines[-1][0], label, body, context)
        lines.clear()
        length = 0

    for page in pages:
        pg, raw = page[:2]
        if len(page) == 3 and page[2]:
            yield from flush()
            yield from page[2]
            header = next((c.context for c in reversed(page[2]) if c.context), "")
            label, context, mode, chapter, lead = "", "", "prose", "", ""
            continue
        text_lines = [s.strip() for s in raw.splitlines() if s.strip()]
        if text_lines and FOOTER.fullmatch(text_lines[-1]):
            text_lines.pop()
        row_at = next((i for i, line in enumerate(text_lines) if ROW.match(norm(line))), None)
        starts_table = False
        if row_at is not None:
            prelude = text_lines[:row_at]
            starts_table = any(HEADER.search(line) for line in prelude)
            if starts_table:
                yield from flush()
                header = "\n".join(prelude)
                # Index the table caption itself for title/subject lookups.
                if header:
                    yield Chunk(pg, pg, "表头", header, "")
                text_lines = text_lines[row_at:]
        if mode == "prose" and not label and lines:
            yield from flush()
        if mode == "row" and row_at is None:
            yield from flush()
            mode, label, context, header = "prose", "", "", ""
        for line in text_lines:
            clean = norm(line)
            row = ROW.match(clean)
            article = ARTICLE.match(clean)
            section = SECTION.match(clean)
            item = ITEM.match(clean)
            is_chapter = CHAPTER.match(clean)
            # A row is identifiable by the code with its own ordinal / original
            # table header, not just by an eight-digit number starting a sentence.
            subcode = (row and mode == "row" and row.start("code") == 0
                       and clean == row["code"] and "海关商品编号" in header and "税则号列" in header)
            if row and not subcode and (starts_table or mode == "row" or row.start("code") > 0):
                yield from flush()
                mode, label, context = "row", "税则号列 " + row["code"].replace(".", ""), header
                lead = ""
            elif article or is_chapter or section or (item and mode != "row"):
                yield from flush()
                mode = "prose"
                if article:
                    label = re.sub(r"\s+", "", article.group())
                elif is_chapter or section:
                    # A section can start with a complete rule as opposed to a
                    # standalone heading. Keep its actual words, not an invented one.
                    label = clean if len(clean) <= 55 else (is_chapter or section).group()
                    chapter = label
                else:
                    label = item.group(1)
                context = chapter if chapter != label else ""
                lead = clean[:200]
            elif mode == "row" and re.match(r"^(?:注[:：]|注\s*[1-9][：:]|备注[:：]|附件\s*[一二三四五六七八九十0-9]+\s*[:：]?)", clean):
                yield from flush()
                mode, label, context, lead = "prose", "", "", ""
            if mode != "row" and lines and length + len(line) > LIMIT:
                yield from flush()
                # Repeat the true lead-in for long articles with subclauses.
                context = " ".join(dict.fromkeys(x for x in (chapter, lead) if x and x != label))
            lines.append((pg, line))
            length += len(line)
    yield from flush()


SCHEMA = (
    "CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    """CREATE TABLE IF NOT EXISTS documents(filename TEXT PRIMARY KEY,digest TEXT NOT NULL,
       kind TEXT NOT NULL,page_count INTEGER NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY,digest TEXT NOT NULL,filename TEXT NOT NULL,
       kind TEXT NOT NULL,article TEXT NOT NULL,page_start INTEGER NOT NULL,page_end INTEGER NOT NULL,
       body TEXT NOT NULL,context TEXT NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS rag_chunks_filename ON chunks(filename)",
    "CREATE INDEX IF NOT EXISTS rag_chunks_digest_article ON chunks(digest,article)",
    "CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(title,heading,terms)",
)


def build(path, receipt, documents, read_pages):
    """Update a dedicated SQLite file in one transaction; unchanged PDF pages are never re-read."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not documents or len({doc.filename for doc in documents}) != len(documents):
        raise ValueError("资料批次为空或包含重复文件名")
    with closing(sqlite3.connect(path, timeout=30)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        present = {r[0] for r in db.execute("select name from sqlite_master where type='table'")}
        if present and not {"metadata","documents","chunk_fts","chunks"} <= present:
            raise ValueError("请选择本工具专用的索引文件")
        for stmt in SCHEMA:
            db.execute(stmt)
        meta = dict(db.execute("SELECT key,value FROM metadata"))
        old = {name: (digest, kind, count) for name, digest, kind, count in
               db.execute("SELECT filename,digest,kind,page_count FROM documents")}
        reuse = meta.get("version") == FORMAT and meta.get("tokenizer") == TOKENIZER
        kept = {doc.filename for doc in documents if reuse and old.get(doc.filename) ==
                (doc.digest,doc.kind,doc.page_count)}
        for name in old.keys() - kept:
            db.execute("DELETE FROM chunk_fts WHERE rowid IN (SELECT id FROM chunks WHERE filename=?)", (name,))
            db.execute("DELETE FROM chunks WHERE filename=?", (name,))
            db.execute("DELETE FROM documents WHERE filename=?", (name,))
        for doc in documents:
            if doc.filename in kept:
                continue
            pages = list(read_pages(doc))
            if not pages or [page[0] for page in pages] != list(range(1, doc.page_count+1)):
                raise ValueError("PDF 页码与归档不符：" + doc.filename)
            db.execute("INSERT INTO documents(filename,digest,kind,page_count) VALUES(?,?,?,?)",
                       (doc.filename,doc.digest,doc.kind,doc.page_count))
            title = " ".join(tokens(Path(doc.filename).stem))
            chunk_count = 0
            for part in split_pages(pages):
                key = db.execute("INSERT INTO chunks(digest,filename,kind,article,page_start,page_end,body,context) "
                                 "VALUES(?,?,?,?,?,?,?,?)", (doc.digest,doc.filename,doc.kind,part.article,
                                 part.page_start,part.page_end,part.body,part.context)).lastrowid
                db.execute("INSERT INTO chunk_fts(rowid,title,heading,terms) VALUES(?,?,?,?)",
                           (key,title," ".join(tokens(part.article + " " + part.context))," ".join(tokens(part.body))))
                chunk_count += 1
            if not chunk_count:
                raise ValueError("PDF 没有可索引正文：" + doc.filename)
        count = db.execute("SELECT count(*) FROM chunks").fetchone()[0]
        unchanged = reuse and kept == set(old) and len(kept) == len(documents) and meta.get("receipt") == receipt
        generation = meta.get("generation") if unchanged else None
        report = dict(version=FORMAT, generation=generation or uuid4().hex, receipt=receipt,
                      files=len(documents),pages=sum(d.page_count for d in documents),chunks=count)
        db.executemany("INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)",
                       [(k,str(value)) for k,value in {**report,"tokenizer":TOKENIZER}.items()])
        return {**report, "indexed": len(documents)-len(kept), "index": str(path)}


def folder_receipt(folder):
    folder = Path(folder).resolve(strict=True)
    files = sorted((p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() == ".pdf"),
                   key=lambda p:p.as_posix())
    if not files:
        raise ValueError("目录内没有 PDF")
    pairs = []
    for p in files:
        with p.open("rb") as stream:
            pairs.append((p.relative_to(folder).as_posix(), hashlib.file_digest(stream,"sha256").hexdigest()))
    return hashlib.sha256(json.dumps(pairs, ensure_ascii=False, separators=(",",":")).encode()).hexdigest()


@dataclass(frozen=True)
class Glyph:
    x: float
    y: float
    char: str
    font: str
    size: float
    rise: float
    right: float


def glyph_rows(glyphs):
    rows = defaultdict(list)
    for g in glyphs:
        rows[round(2*g.y)/2].append(g)
    return [rows[k] for k in sorted(rows)]


def misplaced_fonts(rows):
    # Some substitute Chinese fonts have a different ascent but the original
    # baseline matches exactly. A backwards jump between fonts is evidence of
    # PDF paint order disagreeing with the geometric reading order.
    for line in rows:
        glyphs = [g for g in line if g.char.strip()]
        if glyphs and max(g.rise for g in glyphs)-min(g.rise for g in glyphs) > .3:
            if any(a.font != b.font and a.x > b.x+1 for a,b in zip(glyphs,glyphs[1:])):
                return True
    return False


def page_glyphs(page):
    import fitz
    glyphs = []
    for block in page.get_text("rawdict",flags=fitz.TEXTFLAGS_RAWDICT & ~fitz.TEXT_PRESERVE_IMAGES)["blocks"]:
        for line in block.get("lines", []):
            if abs(line["dir"][0]-1) > .02 or abs(line["dir"][1]) > .02:
                continue
            for span in line["spans"]:
                for c in span["chars"]:
                    x, y = c["origin"]
                    size = max(1,span["size"])
                    glyphs.append(Glyph(x,y,c["c"],span["font"],size,
                                        (y-c["bbox"][1])/size,c["bbox"][2]))
    return glyphs


def lines_from_glyphs(rows):
    return "\n".join("".join(g.char for g in sorted(row,key=lambda g:g.x)).strip() for row in rows).strip()


def corrected_layout(number, raw, glyphs, tables):
    """Only publish recovered text if all nonspace glyphs are accounted for."""
    rows = glyph_rows(glyphs)
    if not misplaced_fonts(rows):
        return raw, []

    def review():
        return "", [Chunk(number,number,"原件核对","本页排版需要直接查看 PDF 原件。","")]

    if Counter("".join(raw.split())) != Counter(g.char for g in glyphs if g.char.strip()):
        return review()
    if not tables:
        # Separate text columns mounted on identical baselines can lack borders.
        # A repeated vertical gutter is ambiguous; retain the page for review.
        gutters = []
        for line in rows:
            ordered = sorted((g for g in line if g.char.strip()),key=lambda g:g.x)
            for i in range(3,len(ordered)-3):
                a,b = ordered[i-1:i+1]
                if b.x-a.right > max(65,4*a.size):
                    gutters.append((a.right,b.x))
        if any(sum(a < (lo+hi)/2 < b for a,b in gutters) >= 4 for lo,hi in gutters):
            return review()
        return lines_from_glyphs(rows), []
    if len(tables) != 1:
        return review()
    table = tables[0]
    cells = {(i,j):box for i,row in enumerate(table.rows)
             for j,box in enumerate(row.cells) if box}
    contents = defaultdict(list)
    for g in glyphs:
        if not g.char.strip():
            continue
        x,y=(g.x+g.right)/2,g.y-g.size*.3
        if y < table.bbox[1]:
            contents["pre"].append(g)
        elif y >= table.bbox[3]:
            contents["post"].append(g)
        else:
            owners = [cell for cell,(x0,y0,x1,y1) in cells.items() if x0 <= x < x1 and y0 <= y < y1]
            if len(owners) != 1:
                return review()
            contents[owners[0]].append(g)
    result = []
    if contents["pre"]:
        result.append(Chunk(number,number,"",lines_from_glyphs(glyph_rows(contents["pre"])),""))
    for i,row in enumerate(table.rows):
        fields = [lines_from_glyphs(glyph_rows(contents[i,j])) for j in range(len(row.cells))]
        if any(fields):
            result.append(Chunk(number,number,f"表格第{i+1}行"," | ".join(fields),""))
    if contents["post"]:
        result.append(Chunk(number,number,"",lines_from_glyphs(glyph_rows(contents["post"])),""))
    return ("", result) if result else review()


def needs_table_geometry(text):
    head = "".join(text[:1600].split())
    return "序号" in head and any(a in head and b in head for a,b in (
        ("所在市县", "企业名称"), ("商品类别", "关税配额税率"), ("海关商品编号", "税则号列"),
        ("海关商品编号", "货物名称"),
    ))


def geometric_rows(page, number):
    """Resolve vertically merged city/category/code cells using their PDF rectangles."""
    import fitz
    tables = page.find_tables().tables
    if len(tables) != 1:
        return []
    table = tables[0]
    values = table.extract()
    header_idx = next((i for i,row in enumerate(values)
                       if "序号" in ["".join((cell or "").split()) for cell in row]), None)
    if header_idx is None:
        return []
    headers = ["".join((cell or "").split()) for cell in values[header_idx]]
    key_idx = next((i for i,h in enumerate(headers)
                    if h in {"税则号列","企业名称","海关商品编号"}), None)
    if key_idx is None:
        return []
    context = " | ".join(headers)
    top, bottom = table.bbox[1], table.bbox[3]
    above = page.get_text("text", clip=fitz.Rect(0,0,page.rect.width,top), sort=True).strip()
    below = page.get_text("text", clip=fitz.Rect(0,bottom,page.rect.width,page.rect.height), sort=True).strip()
    title = "\n".join(" ".join(v for v in row if v) for row in values[:header_idx])
    result = [Chunk(number,number,"表头","\n".join(x for x in (above,title,context) if x),"")]
    spans = {}
    data_rows = 0
    for row_index in range(header_idx+1, len(values)):
        cells = values[row_index]
        boxes = table.rows[row_index].cells
        if len(cells) != len(headers) or len(boxes) != len(headers):
            return []
        # The shortest cell on this row identifies its own vertical interval.
        # A merged rectangle can extend across several subsequent physical rows.
        actual = [box for box in boxes if box]
        if not actual:
            continue
        y = max(box[1] for box in actual) + 0.1
        content = []
        for col, (cell, bbox) in enumerate(zip(cells, boxes)):
            text = (cell or "").strip()
            if bbox:
                spans[col] = (bbox[1],bbox[3],text)
            elif col in spans:
                y0,y1,merged = spans[col]
                if y0 <= y < y1:
                    text = merged
            content.append(text)
        if not any(content):
            continue
        if not re.fullmatch(r"\d+", content[headers.index("序号")]) or not content[key_idx]:
            # Preserve notes/title cells but never convert them into a named record.
            result.append(Chunk(number,number,"表注"," | ".join(x for x in content if x),""))
            continue
        key = content[key_idx].replace("\n","")
        label = headers[key_idx] + " " + key
        result.append(Chunk(number,number,label," | ".join(content),context))
        data_rows += 1
    if below and not FOOTER.fullmatch(below):
        result.append(Chunk(number,number,"",below,""))
    return result if data_rows else []


def build_archive(path, receipt):
    from trade_store import database
    if not re.fullmatch("[0-9a-f]{64}", receipt):
        raise ValueError("请输入完整的导入回执 SHA-256")
    with database() as db, db.cursor() as cur:
        cur.execute("SELECT current_database(),host(inet_server_addr())")
        name, host = cur.fetchone()
        if name != "hainan_trade_catalog" or not host or not ipaddress.ip_address(host).is_loopback:
            raise ValueError("索引仅从本机 hainan_trade_catalog 资料库构建")
        cur.execute("SELECT file_count FROM policy_library_import WHERE id=%s", (receipt,))
        receipt_row = cur.fetchone()
        cur.execute("""SELECT m.digest,m.filename,d.kind,d.page_count FROM policy_library_member m
                       JOIN policy_library_document d USING(digest)
                       JOIN policy_library_current c ON m.filename=c.filename AND m.digest=c.digest
                       WHERE m.import_id=%s ORDER BY m.filename""", (receipt,))
        docs = [Source(*r) for r in cur]
        if not receipt_row or not docs or receipt_row[0] != len(docs):
            raise ValueError("导入回执缺失或与当前原件不一致，请核对目录和导入批次")
        def read_pages(doc):
            cur.execute("SELECT page,body FROM policy_library_page WHERE digest=%s ORDER BY page", (doc.digest,))
            pages = cur.fetchall()
            import fitz
            cur.execute("SELECT pdf FROM policy_library_document WHERE digest=%s", (doc.digest,))
            with fitz.open(stream=bytes(cur.fetchone()[0]),filetype="pdf") as original:
                for i,(pg,raw) in enumerate(pages):
                    cell_rows = geometric_rows(original[i], pg) if needs_table_geometry(raw) else []
                    if cell_rows:
                        pages[i] = (pg,raw,cell_rows)
                        continue
                    # Cheap candidate check for the fallback face embedded in the
                    # supplied PDFs. Exact span metrics, paint order and character
                    # inventory above decide whether any page needs a correction.
                    fonts = {font[3] for font in original.get_page_fonts(i)}
                    if len(fonts) > 1 and any("NotoSansSC-Thin" in name for name in fonts):
                        page = original[i]
                        glyphs = page_glyphs(page)
                        if misplaced_fonts(glyph_rows(glyphs)):
                            text, chunks = corrected_layout(pg,raw,glyphs,page.find_tables().tables)
                            pages[i] = (pg,text,chunks)
            return pages
        return build(path, receipt, docs, read_pages)
