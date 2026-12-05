"""Document roles for the local PDF library, independent of effective legal status."""

import re
import unicodedata
from pathlib import PureWindowsPath


def classify(filename: str) -> str:
    """Return a source role; 'document' denotes a candidate policy text only.

    Neither the filename nor this classification verifies currency, provenance,
    the completeness of an attachment, or a company's eligibility.
    """
    title = unicodedata.normalize("NFKC", PureWindowsPath(filename).stem)
    if title.startswith(("比赛数据", "比赛资料")):
        return "training"
    if title.startswith("技术资料"):
        return "technical"
    if title.startswith("网页入口") or "发布页及附件链接" in title:
        return "link"
    # A new pilot notice may be current. Only use explicit historical markers.
    if any(word in title for word in ("已废止试点", "试点阶段报道", "2024年试点期")):
        return "historical"
    if title.startswith("资料"):
        return "reference"
    if any(word in title for word in ("解读", "报道", "通讯第")):
        return "commentary"
    if any(word in title for word in ("转载", "国务院公报版", "中国政府网版", "税务总局政策法规库")):
        return "reprint"
    if "附件" in title or re.search(r"关税调整方案附\d", title):
        return "attachment"
    if title == "中华人民共和国进出口税则(2026)":
        return "attachment"  # Identified as an attachment on the cover.
    if any(word in title for word in ("公告", "通知", "通告", "发布令", "海关总署令", "商救济进一函")):
        return "document"
    return "reference"
