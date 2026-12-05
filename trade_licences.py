"""商务部 2026 年进出口许可证目录。税号供检索，名称、限定及贸易方向决定适用范围。"""
from collections import Counter
from dataclasses import dataclass, field
from hashlib import sha256
from html.parser import HTMLParser
import re
from unicodedata import normalize
from urllib.parse import urljoin, urlsplit


LICENCES = {
    "import": {
        "publication_url": "https://xkzj.mofcom.gov.cn/tzgg/art/2026/art_7ad4508a20f04807b4926134a6f9d10c.html",
        "title": "进口许可证管理货物目录（2026年）",
        "year": 2026, "effective_from": "2026-01-01", "filename": "licence-import-2026.pdf",
        "sha256": "a43d541d6c5863fb6106e50a5562b17b88e7e5349ff5a89d5870185f5296b4ee",
    },
    "export": {
        "publication_url": "https://xkzj.mofcom.gov.cn/tzgg/art/2026/art_c21114e6c05b42fb8aeb86fe8734aa61.html",
        "title": "出口许可证管理货物目录（2026年）",
        "year": 2026, "effective_from": "2026-01-01", "filename": "licence-export-2026.pdf",
        "sha256": "c28b850eabed4ae8ba811dc41a04b2d01a32b1320df0d0edbeffd3aaa10fd500",
    },
}
HS = re.compile(r"(?<!\d)[0-9]{10}(?!\d)")


def _edition(direction):
    if direction not in LICENCES:
        raise ValueError("目录方向须为 import 或 export")
    return LICENCES[direction]


def _compact(text):
    return "".join(normalize("NFKC", text).split())


class _Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.href = None
        self.label = []
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.href = dict(attrs).get("href")
            self.label = []

    def handle_data(self, data):
        if self.href is not None:
            self.label.append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self.href is not None:
            self.links.append((_compact("".join(self.label)), self.href))
            self.href = None


def read_licence(direction, fetch):
    """Resolve a current attachment from its official publication. fetch(url) returns bytes.

    Caller enforces size, redirect, timeout and host policy and parses the PDF before publishing.
    sha256 returned is the fetched digest; LICENCES stores the digest of the bundled reference.
    """
    edition = _edition(direction)
    url = edition["publication_url"]
    links = _Links()
    links.feed(fetch(url).decode("utf-8-sig"))
    links.close()
    label = _compact(edition["title"] + ".pdf")
    targets = {urljoin(url, href) for text, href in links.links if text == label}
    if len(targets) != 1:
        raise ValueError("公告缺少唯一对应年度、方向的 PDF 附件")
    attachment = targets.pop()
    host = urlsplit(attachment)
    if host.scheme != "https" or host.hostname != urlsplit(url).hostname or host.username or host.password or host.port not in (None, 443):
        raise ValueError("附件地址超出本公告的官方来源")
    data = fetch(attachment)
    if not data.startswith(b"%PDF-"):
        raise ValueError("公告附件未返回 PDF")
    return {**edition, "attachment_url": attachment, "pdf": data, "sha256": sha256(data).hexdigest()}


def _cell(value):
    return "".join(line.strip() for line in (value or "").splitlines())


def _product_name(value):
    # In the export edition several complete mixture names share a single
    # cell and are separated only by line breaks, not punctuation.
    lines = [line.strip() for line in (value or "").splitlines() if line.strip()]
    if len(lines) > 1 and all(line.endswith("的混合物") for line in lines):
        return "；".join(lines)
    return "".join(lines)


@dataclass
class _Subcategory:
    text: str = ""


@dataclass
class _Group:
    section: int
    category: str
    subcategory: _Subcategory
    description: str
    codes: list = field(default_factory=list)


def _notes(tail, direction):
    # These notes determine which rows the register actually regulates.
    parts = re.split(r"(?m)^\s*(\d+)[.、]\s*", tail.strip())
    if parts[0]:
        raise ValueError("目录末尾存在未识别的说明文字")
    result = {int(number): _cell(value) for number, value in zip(parts[1::2], parts[2::2])}
    expected = (("第1项", "制成品"), ("第1项", "加工贸易", "免于"), ("第1项", "货样"),
                ("第2至第14项", "旧机电"), ("商品名称", "参考")) if direction == "import" else (
                ("第35项", "制成品"), ("货物种类", "货物名称", "参考"))
    if len(parts) != 1 + 2 * len(expected) or set(result) != set(range(1, len(expected) + 1)):
        raise ValueError("目录末尾说明数量或编号变化")
    for number, phrases in enumerate(expected, 1):
        if not all(x in _compact(result[number]) for x in phrases):
            raise ValueError(f"目录说明第 {number} 条范围发生变化，须重新核对")
    return result


def _read_document(doc, direction):
    title = _compact(_edition(direction)["title"])
    section = 0
    category = ""
    sub = _Subcategory()
    groups = []
    last_row_page = 0
    tail = []
    notes_started = False
    for page_no, page in enumerate(doc, 1):
        text = page.get_text()
        page_label, _, body = text.partition("\n")
        if page_label.strip() != str(page_no) or (page_no == 1 and title not in _compact(body[:55])):
            raise ValueError("目录版次、方向或连续页码校验失败")
        if notes_started:
            tail.append(body)
            continue
        if "说明：" in body:
            body, _, footer = body.partition("说明：")
            notes_started = True
            tail.append(footer)
        tables = page.find_tables().tables
        if len(tables) != 1:
            raise ValueError(f"第 {page_no} 页未识别唯一商品表")
        header, *rows = tables[0].extract()
        header = [_cell(x) for x in header]
        if header not in (["序号", "货物种类", "海关商品编号", "货物名称", "单位"],
                          ["序号", "货物种类", "", "海关商品编号", "货物名称", "单位"]):
            raise ValueError(f"第 {page_no} 页表头已变化")
        index = header.index("海关商品编号")
        seen = []
        for row_no, row in enumerate(rows, 1):
            section_text, category_text = map(_cell, row[:2])
            subtype = _cell(row[2]) if index == 3 else ""
            codes = (row[index] or "").split()
            name = _product_name(row[index + 1])
            first_continuation = row_no == 1 and last_row_page == page_no - 1
            if section_text:
                if section_text != str(section + 1) or not category_text:
                    raise ValueError("货物种类序号或类名不连续")
                section += 1
                category = category_text
                sub = _Subcategory()
            elif category_text or not section:
                raise ValueError("货物种类无法关联到序号")
            if not codes and subtype and name and first_continuation and not section_text:
                # A vertically merged subtype was itself split over pages.
                sub.text += subtype
            elif subtype:
                sub = _Subcategory(subtype)
            if not all(HS.fullmatch(code) for code in codes):
                raise ValueError(f"第 {page_no} 页无法解析商品编号")
            if codes and name:
                groups.append(_Group(section, category, sub, name))
            else:
                if not groups or groups[-1].section != section or groups[-1].subcategory is not sub:
                    raise ValueError("合并单元格无法归属到商品")
                if not codes and name and (first_continuation or row[index] is None):
                    # Inside a page, a vertically merged code can cover distinct listed names.
                    groups[-1].description += ("" if first_continuation else "；") + name
                elif not (codes and not name and (first_continuation or row[index + 1] is None)):
                    raise ValueError("商品名称或编号缺失，无法确认其范围")
            groups[-1].codes.extend((code, page_no) for code in codes)
            seen.extend(codes)
            last_row_page = page_no
        if Counter(seen) != Counter(HS.findall(body)):
            raise ValueError(f"第 {page_no} 页十位税号未通过独立全文核对")
    expected_sections = 14 if direction == "import" else 43
    if section != expected_sections or not notes_started:
        raise ValueError("目录未包含完整种类或末尾说明")
    return groups, _notes("\n".join(tail), direction)


def parse_licence(pdf_bytes, direction):
    """Return one labelled record per printed ten-digit code, preserving leading zeros and scope."""
    _edition(direction)
    if not isinstance(pdf_bytes, bytes) or not pdf_bytes.startswith(b"%PDF-"):
        raise ValueError("输入须为原始目录 PDF")
    import pymupdf  # Only PDF parsing needs PyMuPDF; importing the catalogue stays dependency-free.
    try:
        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
            if doc.needs_pass or doc.is_repaired:
                raise ValueError("目录 PDF 加密或已损坏")
            groups, notes = _read_document(doc, direction)
    except (RuntimeError, IndexError) as exc:
        raise ValueError("目录版式或 PDF 数据异常") from exc
    result = []
    counts = Counter()
    for group in groups:
        if direction == "import":
            applicable = (1, 2, 3, 5) if group.section == 1 else (4, 5)
        else:
            applicable = (1, 2) if group.section == 35 else (2,)
        category = group.category + (" / " + group.subcategory.text if group.subcategory.text else "")
        detail = f"目录第 {group.section} 项 · {category}。货物名称：{group.description}。"
        detail += "".join(f"目录说明 {i}：{notes[i]}" for i in applicable)
        for code, page in group.codes:
            counts[(group.section, code)] += 1
            key = f"{direction}:{group.section}:{code}:{counts[(group.section, code)]}"
            result.append({"key": key, "code": code, "title": group.description, "detail": detail, "page": page})
    return result
