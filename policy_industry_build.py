"""Read the three numbered lists in the NDRC 2024 national directory.

Input is the official PDF, not a prior partial index. Build dependency: PyMuPDF.
The authority's 352 / 231 / 422 totals are published in
https://www.ndrc.gov.cn/xxgk/jd/jd/202312/t20231229_1363020.html
"""
from collections import Counter
from hashlib import sha256
import re

import fitz


URL = "https://www.ndrc.gov.cn/xxgk/zcfb/fzggwl/202312/P020231229700886191069.pdf"
TITLE = "产业结构调整指导目录（2024年本）"
KINDS = {"鼓励类":"encouraged", "限制类":"restricted", "淘汰类":"obsolete"}
COUNTS = {"encouraged":352, "restricted":231, "obsolete":422}
PREAMBLES = {10:("第一类","鼓励类"), 84:("第二类","限制类"), 106:("第三类","淘汰类")}
# Review edition changes explicitly. A missing row in one industry must not be
# cancelled out by an unrelated extra row in another industry.
SECTION_COUNTS = {
    "encouraged":(26,5,4,7,5,7,3,7,4,3,12,11,5,17,2,7,8,4,24,10,2,4,5,5,4,
                  4,4,14,7,6,10,6,2,2,5,4,5,8,6,3,5,13,8,5,5,4,16,8,5,6),
    "restricted":(14,5,3,13,1,21,9,7,10,6,59,31,18,1,9,13,1,10),
    "obsolete":(9,13,1,10,23,27,5,17,8,26,2,34,19,36,25,1,10,8,9,7,1,5,1,9,5,71,3,26,3,4,1,3),
}
CHAPTER = re.compile(r"^[一二三四五六七八九十]+、")
SECTION = re.compile(r"^（[一二三四五六七八九十]+）")
# The item marker in the PDF is fullwidth, unlike decimal points in specifications.
# Text extraction may insert a space before the marker (notably item 30 on p.134).
ITEM = re.compile(r"^([0-9]+)\s*．(.+)$")


def lines(page):
    value = page.get_text()
    if len(value) > 16384 or "\ufffd" in value or "\x00" in value:
        raise ValueError(f"第 {page.number+1} 页含异常文本")
    text = [line.strip() for line in value.splitlines() if line.strip()]
    if len(text) < 2 or text[0] != str(page.number + 1):
        raise ValueError(f"第 {page.number+1} 页页码不符")
    return text[1:]


def contents(pdf):
    entries = []
    markers = []
    for index in range(4, 9):
        for line in lines(pdf[index]):
            if line == "目录":
                continue
            if line in ("第一类", "第二类", "第三类"):
                markers.append(line)
                continue
            match = re.fullmatch(r"(.+?)\.{2,}\s*(\d+)", line)
            if not match:
                raise ValueError(f"目录第 {index+1} 页出现未识别标题")
            entries.append((match[1], int(match[2])))
    if len(entries) != 105 or markers != ["第一类","第二类","第三类"]:
        raise ValueError("目录应有三类、七十个大标题和三十二个分标题")
    if [(label,n) for label,n in entries if label in KINDS] != [(head[1],n) for n,head in PREAMBLES.items()]:
        raise ValueError("目录中的类别起始页与 2024 年本不符")
    return entries


def projects(pdf):
    toc = contents(pdf)
    headings, rows = [], []
    kind = chapter = section = ""
    number = 0
    segments = None
    for index in range(toc[0][1]-1, len(pdf)):
        page = index + 1
        text = lines(pdf[index])
        if page in PREAMBLES:
            if tuple(text[:2]) != PREAMBLES[page] or not "".join(text[2:]).startswith(text[1]+"主要是"):
                raise ValueError(f"第 {page} 页类别总说明不符")
            kind = KINDS[text[1]]
            headings.append((text[1], page))
            chapter = section = ""
            segments = None
            continue
        if not chapter and not CHAPTER.match(text[0]):
            # The third category's preamble continues mid-sentence on p.107.
            if page == 107 and not any(ITEM.match(s) or CHAPTER.match(s) or SECTION.match(s) for s in text):
                continue
            raise ValueError(f"第 {page} 页缺少行业标题")
        for line in text:
            if CHAPTER.match(line) or SECTION.match(line):
                if section and not number:
                    raise ValueError(f"空章节 {section}")
                headings.append((line, page))
                if CHAPTER.match(line):
                    chapter = line
                    section = "" if kind == "obsolete" else chapter
                elif kind == "obsolete" and chapter:
                    # Both equipment and products restart their subsection numbering.
                    section = chapter + line
                else:
                    raise ValueError(f"第 {page} 页分标题缺少上级行业")
                number = 0
                segments = None
                continue
            item = ITEM.match(line)
            if item:
                if not section or int(item[1]) != number+1:
                    raise ValueError(f"第 {page} 页 {section} 项号不连续，预期 {number+1}，读取 {item[1]}")
                number = int(item[1])
                segments = []
                rows.append([kind, section, number, segments])
                line = item[2]
                if not line.strip():
                    raise ValueError(f"第 {page} 页第 {number} 项缺少正文")
            if segments is None:
                raise ValueError(f"第 {page} 页出现无所属条目的正文")
            if not segments or segments[-1][0] != page:
                segments.append([page, ""])
            segments[-1][1] += line
    if headings != toc:
        raise ValueError("正文标题或起始页与目录不一致")
    if Counter(row[0] for row in rows) != COUNTS or len({tuple(row[:3]) for row in rows}) != sum(COUNTS.values()):
        raise ValueError("各类条目总数或章节项号与 2024 年本不符")
    for label, expected in SECTION_COUNTS.items():
        counts = Counter(row[1] for row in rows if row[0] == label)
        if tuple(counts.values()) != expected:
            raise ValueError(f"{label} 分行业条目数与 2024 年本不符")
    return rows


def parse_pdf(raw: bytes) -> dict:
    """Parse downloaded bytes without I/O. The caller verifies the authority and publication URL."""
    if not isinstance(raw,bytes) or not raw.startswith(b"%PDF-") or len(raw) > 16*1024*1024:
        raise ValueError("产业目录应为 16 MiB 以内的 PDF 附件")
    if not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError("产业目录 PDF 缺少结束标记")
    try:
        with fitz.open(stream=raw,filetype="pdf") as pdf:
            if not pdf.is_pdf or pdf.needs_pass or pdf.is_repaired or len(pdf) != 140:
                raise ValueError("应提供完整的 140 页产业结构调整指导目录（2024年本）")
            # The attachment has a cover and a preface, but not the order's own
            # publication number. The latter belongs to the issuing notice.
            if re.sub(r"\s+", "", pdf[0].get_text()) != TITLE:
                raise ValueError("产业目录封面或版次不符")
            intro = re.sub(r"\s+", "", "".join("".join(lines(pdf[n])) for n in range(1,4)))
            if TITLE not in intro or "国发〔2005〕40号" not in intro:
                raise ValueError("产业目录前言及其所引文件与 2024 年本不符")
            rows = projects(pdf)
    except (fitz.FileDataError, RuntimeError, IndexError, TypeError, OSError) as exc:
        raise ValueError("无法读取产业目录 PDF，需人工复核") from exc
    return {"title":TITLE, "url":URL, "sha256":sha256(raw).hexdigest(),
            "edition":"2024年本", "rows":rows}
