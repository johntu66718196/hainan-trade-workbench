"""Parse the Ministry of Finance's 财关税〔2025〕13号 attachment in memory."""
from bisect import bisect_right
from hashlib import sha256
import re

import fitz


URL = "https://www.mof.gov.cn/jrttts/202507/P020250729554525102058.pdf"
NOTICE_URL = "https://www.mof.gov.cn/jrttts/202507/t20250729_3968915.htm"
TITLE = "进口征税商品清单"
HEADER = ["序号", "税则号列[注1]", "商品名称[注2]", "最惠国税率(%)[注3]"]
FOOTNOTE = (
    "注：1.税则号列为《中华人民共和国进出口税则（2025）》的税则号列。"
    "2.商品名称仅供参考，具体商品范围以《中华人民共和国进出口税则（2025）》中的税则号列对应的商品范围为准。"
    "3.该表中的（%）仅适用于从价税。"
)
PAGE_COUNTS = (
    54, 57, 57, 57, 57, 57, 57, 56, 57, 57, 57, 57, 57, 56, 57, 57, 56, 57, 57, 55, 56, 42,
    51, 57, 57, 57, 57, 57, 57, 57, 55, 52, 56, 56, 56, 56, 31, 28, 28, 56, 57, 57, 50, 5,
)


def _table(page):
    number = page.number + 1
    # The name and tariff cells wrap independently. Use the actual horizontal
    # rules, never the preceding / following line of PDF text as a boundary.
    bounds = sorted({(r.y0 + r.y1) / 2 for r in
                     (d["rect"] for d in page.get_drawings()) if r.width > 500})
    if len(bounds) != PAGE_COUNTS[number - 1] + 2 or any(
            b - a < 10 for a, b in zip(bounds, bounds[1:])):
        raise ValueError(f"第 {number} 页表格行数或版式有变，请复核附件")
    grid = [[""] * 4 for _ in bounds[1:]]
    outside = []
    columns = (38, 83, 167, 448, 551)
    for block in page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
        for line in block["lines"]:
            x, y, right, bottom = line["bbox"]
            value = "".join(span["text"] for span in line["spans"]).strip()
            if not value or len(value) > 256 or re.search(r"[\x00-\x1f\ufffd]", value):
                raise ValueError(f"第 {number} 页有异常文本")
            row = bisect_right(bounds, (y + bottom) / 2) - 1
            if not 0 <= row < len(grid):
                outside.append(value)
                continue
            col = bisect_right(columns, (x + right) / 2) - 1
            if not 0 <= col < 4 or x < columns[col] - 1 or right > columns[col + 1] + 1:
                raise ValueError(f"第 {number} 页单元格跨栏")
            grid[row][col] += value
    expected = "附件：" + TITLE if number == 1 else FOOTNOTE if number == len(PAGE_COUNTS) else ""
    if grid[0] != HEADER or "".join(outside) != expected + str(number):
        raise ValueError(f"第 {number} 页标题、页码、表头或脚注不符")
    return grid[1:]


def _rows(pdf):
    rows = []
    for page in pdf:
        for serial, code, name, rate in _table(page):
            ordinal = len(rows) + 1
            if serial != str(ordinal) or not re.fullmatch(r"[0-9]{8}", code) or (rows and code <= rows[-1][0]):
                raise ValueError(f"第 {ordinal} 项序号或税号格式、顺序异常")
            if not 2 <= len(name) <= 180 or not re.search(r"[\u3400-\u9fff]", name):
                raise ValueError(f"第 {ordinal} 项商品名称缺失或异常")
            if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?(?:元/(?:千克|平方米))?", rate):
                raise ValueError(f"第 {ordinal} 项税率栏异常，请复核版式")
            rows.append([code, name, page.number + 1, ordinal])
    if len(rows) != 2323:
        raise ValueError("进口征税商品清单应有 2323 个税目")
    return rows


def _tariff_review(rows):
    # 2026 tariff nomenclature, not an amendment to the Hainan list.
    # [old code, newer subheadings requiring human review, attachment PDF page].
    changes = [
        ["27101911", ["27101913", "27101914"], 3],
        ["27101923", ["27101925", "27101926"], 4],
        ["85081100", ["85081110", "85081190"], 6],
        ["85098090", ["85098030", "85098090"], 6],
    ]
    codes = {row[0] for row in rows}
    if any(old not in codes or any(c in codes and c != old for c in new) for old, new, _ in changes):
        raise ValueError("附件与 2026 年税目调整对应关系不符，请复核版本")
    return {
        "year": 2026,
        "url": "https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/t20251229_3980625.htm",
        "sourceUrl": "https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251229510521800793.pdf",
        "sha256": "a92a08a5f236af4f6b637ccaf678b14ba00fedb6d9ddb2c4b2e00f1010aa89bf",
        "rows": changes,
        "note": "税则税目调整只提示跨年复核。85098090 的部分商品另列 85098030，原号范围调整见附4第7页。",
    }


def parse_pdf(raw: bytes) -> dict:
    """Parse bytes offline. The caller must check the official origin and notice version."""
    if not isinstance(raw, bytes) or not raw.startswith(b"%PDF-") or len(raw) > 8 * 1024 * 1024:
        raise ValueError("请提供 8 MiB 以内的进口征税商品清单 PDF")
    if not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError("进口征税商品清单 PDF 缺少结束标记")
    try:
        with fitz.open(stream=raw, filetype="pdf") as pdf:
            if not pdf.is_pdf or pdf.needs_pass or pdf.is_repaired or len(pdf) != len(PAGE_COUNTS):
                raise ValueError("请提供完整的财关税〔2025〕13号附件，共 44 页")
            rows = _rows(pdf)
    except (fitz.FileDataError, RuntimeError, IndexError, KeyError, TypeError, OSError) as exc:
        raise ValueError("无法读取进口征税商品清单 PDF，请人工复核") from exc
    return {
        "title": TITLE, "url": NOTICE_URL, "sourceUrl": URL,
        "edition": "财关税〔2025〕13号附件（2025年税则）",
        "issuedAt": "2025-07-18", "publishedAt": "2025-07-23",
        "effectiveFrom": "2025-12-18", "tariffYear": 2025, "checkedAt": "2026-12-25",
        "sha256": sha256(raw).hexdigest(), "tariffReview": _tariff_review(rows),
        "notes": [
            "商品名称仅供参考，范围以 2025 年税则相应税目为准。跨年申报请复核当年税则和政策调整。",
            "本表只覆盖第13号通知第一条第（一）项。实施贸易救济措施的货物也在征税目录内。",
            "未查到不代表零关税。还需核对享惠主体、进口商品、适用措施和用途等条件。"
        ],
        "rows": rows,
    }
