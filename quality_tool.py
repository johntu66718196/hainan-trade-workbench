"""Re-read the source table selected by the company's public quality-inspection lookup."""
import re
from datetime import date, datetime

from medical_registry import normalized
from registry_tool import _digest, run_tool_only

TOOL = "read_quality_inspection"
ARTICLE = re.compile(r"https://amr\.hainan\.gov\.cn/zjfwcs/zlcc/\d{6}/t\d{8}_\d+\.html")
FIELDS = ("producer", "sampledEntity", "product", "model", "batch", "rowNumber", "tableCaption", "result", "failedItems")
RESULTS = {"nonconforming": "样品不合格", "conforming": "样品所检项目符合相关标准", "not_stated": "该行未列明检验结论"}


def source_fields(source):
    if not isinstance(source, dict):
        raise ValueError("缺少官方抽查公告。")
    info = {k: source.get(k) for k in ("url", "title", "publishedAt", "checkedAt", "sha256")}
    if not all(isinstance(v, str) and 0 < len(v) <= 300 for v in info.values()) or not ARTICLE.fullmatch(info["url"]):
        raise ValueError("无法对应海南省市场监管局质量抽查公告。")
    _digest(info["sha256"])
    date.fromisoformat(info["publishedAt"])
    if datetime.fromisoformat(info["checkedAt"].replace("Z", "+00:00")).tzinfo is None:
        raise ValueError("取证时间缺少时区。")
    return info


def verified_row(row):
    from quality_registry import _col, derive_record
    if not isinstance(row, dict):
        raise ValueError("缺少原始表行。")
    header, cells, caption = row.get("header"), row.get("cells"), row.get("tableCaption")
    if (not all(isinstance(a, list) and 2 <= len(a) <= 24 and
                all(isinstance(s, str) and len(s) <= 400 for s in a) for a in (header, cells))
            or len(cells) != len(header) or not isinstance(caption, str) or len(caption) > 400):
        raise ValueError("公告表头、标题或单元格不完整。")
    source = source_fields(row.get("source"))
    reading = derive_record(header, cells, caption, source)
    if (not isinstance(reading, dict) or reading.get("result") not in RESULTS
            or any(k not in reading or reading[k] != row.get(k) for k in FIELDS)):
        raise ValueError("资料与公告所属表格或批次不一致。")
    info = {k: reading[k] for k in FIELDS}
    info["source"] = source
    producer_cell = next(cell for label, cell in zip(header, cells) if _col(label) == "producer")
    attribution = "产品标签标注的生产企业" if normalized(producer_cell).endswith("(标签标注)") else "标称生产企业"
    return dict(info, header=header, cells=cells), dict(
        info, producerAttribution=attribution, producerSourceText=producer_cell, quote=" ｜ ".join(cells))


def run_quality_tool(match_result, edition):
    _digest(edition)
    if not isinstance(match_result, dict) or match_result.get("activeDigest") != edition:
        raise ValueError("查询资料与批次不一致。")
    rows, status, scope = match_result.get("records"), match_result.get("status"), match_result.get("scope")
    if (status != "matched" or not isinstance(rows, list) or not 1 <= len(rows) <= 12
            or not isinstance(scope, str) or not 1 <= len(scope) <= 500):
        raise ValueError("本次未精确匹配可核对的企业和产品原行。")
    raw, expected = zip(*(verified_row(row) for row in rows))
    if len({(normalized(row["producer"]), normalized(row["product"])) for row in raw}) != 1:
        raise ValueError("本次核对的行涉及不同标称生产企业或品名。")
    return run_tool_only(TOOL, "quality-tool.mjs", status, edition, scope, raw, expected)
