"""Explain one versioned, server-selected public record through DeepSeek Harness."""
import re
from urllib.parse import urlsplit

from goods_names import heading_clues, match_basis
from assistant_service import PRIVATE_REFERENCE
from harness_runtime import HarnessUnavailable, run_trade_record


SCOPE = {
    "tariff": "这条年度税则记录提供候选商品编码和品名。实际税率还需核对原产地、业务日期和适用税率表。",
    "provisional": "这条记录来自进口暂定税率表。适用范围由税号、表列商品说明和相应年度共同决定。",
    "industry": "这是海南鼓励类产业目录的项目线索，项目内容和适用限制需要与实际生产业务逐项比对。",
    "foreign": "这条目录适用于鼓励外商投资项目，需核实投资性质、所在地及具体建设内容。",
    "national": "这是全国产业结构调整目录的条目。请按原文的鼓励类或限制类条件对照项目，淘汰类需另查原件。",
    "licence-import": "这是进口许可证目录中的候选记录。请按进口方向、商品具体用途和目录备注核对办证范围。",
    "licence-export": "这是出口许可证目录中的候选记录。请按出口方向、商品具体用途和目录备注核对办证范围。",
    "tariff-notices": "公告标题提供后续查证线索，实际变动及实施日期要到原文和附件核实。",
    "licence-notices": "这是许可证局公告索引中的标题线索。适用方向、办证范围和生效日期应查看公告正文及附件。",
}
PUBLIC_TEXT = ("sourceId", "kind", "title", "code", "detail", "edition", "freshness")

def _notice_context(item, record):
    # This tool needs one short quotation. Never forward the stored article,
    # diagnostics, order data, or arbitrary new columns from an evidence row.
    for field, limit in (('kind',80),('title',280),('detail',180),('edition',60),('freshness',90),('code',10)):
        record[field] = record[field][:limit]
    record['freshness'] = '公告索引状态：'+record['freshness']
    evidence = item.get('noticeEvidence')
    if (not isinstance(evidence,dict) or evidence.get('ref') != item['ref']
            or evidence.get('url') != item['url'] or evidence.get('status') not in ('verified','failed')):
        return SCOPE['tariff-notices']
    verified = evidence['status']=='verified'
    excerpt = evidence.get('excerpt')
    if not isinstance(excerpt,str) or not excerpt.strip() or not evidence.get('versionId'):
        return SCOPE['tariff-notices'] if verified else '最近未能取得这份公告的正文，目前只有公告索引，请核对官方原件及附件。'
    scope = '已核对本条公告正文。' if verified else '最近一次正文核对失败，以下为此前留存的原文。'
    record['freshness'] = '正文已核对' if verified else '最近未能复核，保留此前正文'
    details = ['正文摘录：'+excerpt[:200]]
    document = evidence.get('documentNo')
    if isinstance(document,str) and 0<len(document)<=48:
        details.append('文号：'+document)
    scope += '适用对象和申报日期仍须与本票逐项核对。'
    start, quote = evidence.get('effectiveOn'),evidence.get('effectiveQuote')
    if isinstance(start,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',start) and isinstance(quote,str) and 0<len(quote)<=100:
        details.append('正文所载起始日 '+start+'，日期原句：'+quote)
    else:
        details.append('未取得可引用的起始日，请查相应条款。')
    record['detail'] = '\n'.join(details)
    return scope


TOPICS = {"exemption":"享惠资格", "date":"适用日期", "scope":"商品范围", "rate":"适用税率", "licence":"许可证"}


def bind_candidate(item, name):
    if not isinstance(name, str) or not 2 <= len(name) <= 60:
        raise ValueError("请重新选择商品候选。")
    if item.get("sourceId") != "tariff":
        return item
    basis = match_basis(heading_clues(name), item["code"], item["title"], name)
    if not basis:
        return item
    return {**item, "candidateName":name, "matchBasis":basis}


def explain(key, item, visitor_question="", previous_topic=""):
    if not isinstance(previous_topic, str) or previous_topic and previous_topic not in TOPICS:
        raise ValueError("请重新选择公开记录后提问。")
    # Only the selected versioned public row and the explicitly submitted question enter the tool call.
    if (not isinstance(visitor_question, str) or len(visitor_question) > 480 or PRIVATE_REFERENCE.search(visitor_question)
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]|[\w.+-]+@[\w.-]+|1[3-9]\d{9}|(?:银行账号|信用代码|客户名称|身份证)|有限公司|(?:我们(?:公司|这批|的订单)|本票|本批|这单).{0,24}(?:合同|采购价|报价|客户|底价)|(?:底价|报价|合同价|采购单价|成交价)\s*(?:为|是|[:：])?\s*\d", visitor_question)):
        raise ValueError("请用 480 字以内描述公开商品或条目问题，隐去客户、合同和联系方式。")
    if not isinstance(item, dict) or not re.fullmatch(r"[a-f0-9]{32}", str(item.get("ref", ""))):
        raise ValueError("这条公开记录已失效，请重新查找。")
    scope = SCOPE.get(item.get("sourceId"))
    url = item.get("url", "")
    try:
        target = urlsplit(url)
        official = target.scheme in {"https", "http"} and (target.hostname or "").endswith(".gov.cn")
    except (TypeError, ValueError):
        official = False
    if not scope or not official or not isinstance(item.get("title"), str) or not item["title"].strip():
        raise ValueError("这类公开记录暂不支持助手解读，可打开官方原文。")
    record = {k: item.get(k) or "" for k in PUBLIC_TEXT}
    if any(not isinstance(v, str) or len(v) > 4000 for v in record.values()):
        raise ValueError("公开记录格式异常，请查看原文。")
    if item["sourceId"] == "tariff-notices":
        scope = _notice_context(item, record)
    if item["sourceId"] == "tariff":
        rates = re.search(r"税则表列最惠国税率 ([0-9.]+%)，普通税率 ([0-9.]+%)", record["detail"])
        if rates:
            scope = f"税则在这个候选号列下列出最惠国税率 {rates[1]}、普通税率 {rates[2]}。实际税率需结合原产地、协定、暂定税率和业务日期核对。"
        checked = item.get('rateCheck')
        if checked:
            scope = (f"两份官方原件均对应这个号列。表列最惠国税率 {checked['mfn']}%、普通税率 "
                     f"{checked['general']}%，另列进口暂定税率 {checked['temporary']}%。"
                     "适用哪种税率，还须核对货物、原产地、业务日期及贸易措施。")
    if item["sourceId"] == "provisional":
        rates = re.search(r"表列最惠国税率 ([^，。]{1,80})，进口暂定税率 ([^。]{1,80})。", record["detail"])
        if rates:
            scope = f"该条列出的最惠国税率为 {rates[1]}，进口暂定税率为 {rates[2]}。须对照品名、用途和业务日期核实适用范围。"
        if re.search(r"(?<![a-z])EX(?![a-z])", record["detail"], re.I):
            scope += "其中 EX 只覆盖表中具体列名的部分货物。"
    if item.get("candidateName") and item.get("matchBasis"):
        record["searchedProduct"] = item["candidateName"]
        record["conditionToCheck"] = item["matchBasis"]
    record["scope"] = scope
    if visitor_question.strip():
        record["visitorQuestion"] = visitor_question.strip()
        if previous_topic:
            record["previousTopic"] = TOPICS[previous_topic]
    run = run_trade_record(key, record)
    if run.get("usedTools") != ["get_trade_record"] or not run.get("guidance", "").strip():
        raise HarnessUnavailable("本次没有取得所选公开记录的解读，请重试。")
    question = run["guidance"]
    if item["sourceId"] == "tariff-notices" and "正文所载起始日" in record["detail"]:
        # Keep an inclusive starting instant inclusive when the question paraphrases it.
        question = re.sub(r"(起始(?:日期|日|时点|时刻|时间))(?:之后|以后)", r"\1或其后", question)
        instant = re.search(r"\d{4}年\d{1,2}月\d{1,2}日(?:\d{1,2}时(?:\d{1,2}分)?)?",item["noticeEvidence"]["effectiveQuote"])
        if instant:
            question = re.sub(re.escape(instant[0])+r"(?:之后|以后)",instant[0]+"或其后",question)
    return {
        "ok": True, "engine": "deepseek-harness", "guidance": question if visitor_question.strip() else scope + question,
        "receipt": {"id": run["runId"], "version": run["runtimeVersion"], "tools": run["usedTools"]},
        "source": {"title": item["title"], "url": url, "page": item.get("page")},
    }
