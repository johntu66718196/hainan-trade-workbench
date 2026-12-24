"""Read the public page selected by an exact topic, independently of legal evidence."""
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import hashlib
import json
import logging
from pathlib import Path
import re
import unicodedata


SOURCE = Path(__file__).with_name("policy-cases.js")
INDEX = Path(__file__).with_name("policy_case_context.json")
BEIJING = timezone(timedelta(hours=8))


def beijing_today():
    return datetime.now(BEIJING).date()


def _digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _field(text, limit):
    if (not isinstance(text, str) or not text or len(text) > limit or text != text.strip()
            or re.search(r"[<>\x00-\x1f\ufffd]|https?://|www\.", text, re.I)):
        raise ValueError("invalid public text")
    return text


@lru_cache(maxsize=2)
def _index(raw, source_digest):
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("invalid index")
    checksum = data.pop("contentSha256", None)
    if (data.get("schema") != 1 or data.get("sourceSha256") != source_digest
            or _digest(json.dumps(data,ensure_ascii=False,separators=(",",":"))) != checksum):
        raise ValueError("stale index")
    checked = date.fromisoformat(data["checked"])
    if checked.isoformat() != data["checked"] or not isinstance(data["cases"], list) or len(data["cases"]) != 15:
        raise ValueError("invalid edition")
    pages, ids = {}, set()
    for case in data["cases"]:
        ids.add(_field(case["id"],30))
        title = _field(case["title"],40)
        if not isinstance(case["variants"], list) or len(case["variants"]) != 3:
            raise ValueError("invalid variants")
        for item in case["variants"]:
            label = _field(item["label"],24)
            key = " ".join(unicodedata.normalize("NFKC",title+" · "+label).split())
            if key in pages or len(key)>80:
                raise ValueError("ambiguous selection")
            page = {"scope":_field(case["scope"],80), "lead":_field(case["lead"],180), "selected":label}
            if "timing" in item:
                page["timing"] = _field(item["timing"],180)
            pages[key] = page
    if len(ids)!=15:
        raise ValueError("duplicate case")
    return checked,pages


def lookup(topic,public_text):
    if not topic:
        return None
    try:
        # 只核对同包网页资源的摘要。使用通用换行读取，与离线导出脚本一致。
        checked,pages = _index(INDEX.read_text("utf-8"),_digest(SOURCE.read_text("utf-8")))
        today = beijing_today()
        if checked>today or topic not in pages:
            return None
        page = pages[topic]
        for value in page.values():
            public_text(value,180)
        return {**page, "checked":checked.isoformat(), "today":today.isoformat(),
                "role":"仅供理解本页公开示例，不能作为用户事实或法规依据。本轮原话优先。资料核对日和北京时间均不代表业务日期，适用条件和生效日需核原文。"}
    except (OSError,ValueError,KeyError,TypeError,RecursionError) as error:
        logging.getLogger(__name__).warning("政策阅读背景不可用，沿用普通公开问答（%s）",type(error).__name__)
        return None


def attach(target,page,limit):
    if not page:
        return
    # 保留原始问题和完整证据，给格式重试提示留空间。超限只省去可选背景。
    candidate = json.dumps({**target,"policyPage":page},ensure_ascii=False,separators=(",",":"))
    if len(candidate.encode("utf-8")) <= limit-256:
        target["policyPage"] = page
