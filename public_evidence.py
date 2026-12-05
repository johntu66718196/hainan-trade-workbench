"""Choose evidence from fetched text or identified, reviewed catalogue summaries."""
from __future__ import annotations

import re
import unicodedata
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from policy_store import official


def normal(value):
    return unicodedata.normalize("NFKC", value).casefold().strip()


def contains(text, term):
    term = normal(term)
    if not term:
        return False
    if term.isascii():
        return re.search(r"(?<![a-z0-9])" + re.escape(term) + r"(?![a-z0-9])", text) is not None
    return term in text


def official_key(url):
    if not isinstance(url, str) or not official(url):
        return ""
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
             if not k.lower().startswith("utm_") and k.lower() not in ("spm", "fromsource")]
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path or "/", urlencode(query), ""))


DIRECTIONS = {
    "export": ("出口", "出境", "进出口", "进出境", "出入境", "销往境外", "卖到国外", "外销", "export", "exports", "exporting"),
    "import": ("进口", "进境", "入境", "进出口", "进出境", "出入境", "import", "imports", "importing"),
    "domestic": ("内销", "内地", "岛内销售", "境内销售", "domestic sale", "mainland"),
}

# A question and a source often use different words for the same customs operation.
# These are facets of a question. A facet match never substitutes for a named product.
FACETS = (
    ("流程", "全路径", "物流", "步骤", "手续", "申报", "报关", "运输", "通关", "查验", "放行", "托运", "清关", "declaration", "clearance"),
    ("归类", "商品编码", "海关编码", "税号", "税则号列", "hs编码", "hs code", "tariff classification"),
    ("税率", "最惠国税率", "协定税率", "暂定税率", "tariff rate"),
    ("许可证", "许可", "批准", "检疫", "监管证件", "濒危", "cites", "permit", "quarantine"),
    ("单证", "随附单据", "申报资料", "申报材料", "随附材料", "报关资料", "证明文件", "证书", "所需文件"),
    ("增值率", "加工增值", "增值比例", "免关税", "免进口关税", "免征进口关税"),
    ("原产地", "原产国", "origin"),
    ("备案", "登记", "注册", "公示", "统一社会信用代码", "登记地", "registration"),
    ("价格", "计价", "完税价格", "估价", "成交价格", "valuation"),
)

NOISE = {
    "海南", "产品", "商品", "货物", "企业", "公司", "贸易", "政策", "海关", "进口", "出口",
    "内销", "规定", "相关", "资料", "具体", "信息", "流程", "办理", "物流", "问题", "要求",
    "有哪些", "怎么办", "怎么做", "怎么操作", "怎么", "什么", "可以", "是否", "这批货",
}


def strings(value, limit=4, width=100):
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, (list, tuple)):
        return []
    return list(dict.fromkeys(v.strip()[:width] for v in value if isinstance(v, str) and v.strip()))[:limit]


def subject_terms(subjects):
    return [x for x in strings(subjects) if len(normal(x)) >= 2 and normal(x) not in NOISE]


def direction_from(question):
    text = normal(question)
    matches = [key for key, markers in DIRECTIONS.items() if any(contains(text, word) for word in markers)]
    return matches[0] if len(matches) == 1 else ""


def question_terms(question, subjects, topics):
    text = normal(question)
    for subject in subjects:
        text = text.replace(normal(subject), " ")
    # Fallback to intact terms from the question. Arbitrary two-character substrings
    # are common in equipment tables and cannot establish what an article is about.
    split = r"[^\w\u4e00-\u9fff]+|请问|请教|我想知道|帮我了解|介绍一下|给我介绍|是什么|是指什么|什么意思|怎么|如何|哪些|能否|可以|是否|有关|需要|关于|我们|这个|这批|有什么"
    terms = [normal(t) for t in strings(topics) if len(t.strip()) >= 2]
    terms.extend(re.split(split, text))
    specific = [t.strip() for t in terms if len(t.strip()) >= 2 and t.strip() not in NOISE]
    facets = [facet for facet in FACETS if any(contains(text, word) for word in facet)]
    if re.search(r"含义|定义|什么意思|是什么|是指什么|什么叫", text):
        facets.append(("指", "是", "表示", "意味着", "用于", "用来", "means", "refers to", "defined"))
    if re.search(r"全路径|全流程|从.{1,8}到.{1,8}流程", text):
        facets.append(("许可", "检疫", "批准", "清关", "监管证件", "申报", "报关", "放行", "运输", "托运"))
    return list(dict.fromkeys(specific)), facets


def unscoped_anchors(question):
    """Keep distinctive words if the planner omitted a named subject."""
    discard = NOISE | {word for facet in FACETS for word in facet} | {
        word for markers in DIRECTIONS.values() for word in markers
    } | {"请告诉我", "请问", "请教", "我想了解", "我想知道", "什么意思", "是什么", "相关",
         "如何", "哪里", "能否", "规定", "具体", "一般", "办理", "有哪些", "哪些", "注意",
         "怎么", "需要", "什么", "查询", "有什么", "步骤", "可以", "对于", "有什么区别",
         "全路径", "全程", "比较", "对比", "是否", "涉及", "准备", "这批", "这些", "材料"}
    splitter = "|".join(re.escape(word) for word in sorted(discard, key=len, reverse=True))
    return [v for v in re.split(splitter + r"|[的和与从到对要把有个吗呢\W_]+", normal(question))
            if len(v) >= 2]


METADATA = re.compile(r"^[|｜*\s]*(?:Title|URL|Published Time|标题|名称|文件名(?:称)?|信息名称|网页地址|来源|"
                      r"信息来源|发布机构|发文字号|索引号|分类|主题分类|发布(?:时间|日期)|成文日期|有效性|关键词)"
                      r"\s*[*：:|｜]", re.I)


def passages(body):
    # Skip titles, navigation, markdown table dividers and markdown links. A
    # fetched title/snippet alone is not an excerpt from the body of the page.
    body = re.sub(r"<(script|style|title|h[1-6])\b[^>]*>.*?</\1>", " ", body[:60000], flags=re.I | re.S)
    body = re.sub(r"</?(?:p|div|tr|br|li)\b[^>]*>", "\n", body, flags=re.I)
    body = re.sub(r"<[^>]{1,500}>", "", body)
    for line in body[:60000].splitlines():
        line = line.strip()
        if not line or line.startswith(("#", "![", "[")) or METADATA.match(line):
            continue
        if not re.search(r"[，。！？；.!?:：,;]|\s\|", line) and len(line) < 55:
            continue
        for excerpt in re.split(r"(?<=[。！？!?；;])|(?<=\.)\s+(?=[A-Z])", line):
            excerpt = excerpt.strip()
            if (12 <= len(excerpt) <= 350 and not METADATA.match(excerpt)
                    and not excerpt.endswith((":", "：")) and not re.search(r"https?://|\]\(", excerpt)):
                yield excerpt


def directional_excerpt(excerpt, direction):
    """Keep the exact fragment for the requested direction in mixed import/export notices."""
    if direction not in ("import", "export"):
        return excerpt
    both = re.compile(r"进出口|进出境|出入境|imports?\s+and\s+exports?|exports?\s+and\s+imports?", re.I)
    opposite = "import" if direction == "export" else "export"
    def explicit(fragment, flow):
        single = both.sub(" ", normal(fragment))
        return any(contains(single, word) for word in DIRECTIONS[flow])
    if not explicit(excerpt, opposite):
        return excerpt
    for fragment in re.split(r"[，,]", excerpt):
        if explicit(fragment, direction) and not explicit(fragment, opposite):
            return fragment.strip()
    return ""


def passage_score(excerpt, subject, direction, terms, facets, anchors=()):
    text = normal(excerpt)
    if subject and not contains(text, subject):
        return 0
    if anchors and not any(contains(text, word) for word in anchors):
        return 0
    markers = DIRECTIONS.get(direction, ())
    if markers and not any(contains(text, word) for word in markers):
        return 0
    if subject and markers:
        clauses = re.split(r"[，,]", text)
        bound = any(contains(clause, subject) and any(contains(clause, word) for word in markers) for clause in clauses)
        if not bound:
            return 0
    matched_terms = sum(contains(text, term) for term in terms)
    matched_facets = sum(any(contains(text, word) for word in facet) for facet in facets)
    if facets and not matched_facets:
        return 0
    if not subject and not matched_terms and not matched_facets:
        return 0
    if not facets and terms and not matched_terms:
        return 0
    return 1 + matched_terms + 2 * matched_facets


# Hosting an article on an agency's website does not give the article legal force.
# Require both a formal document title and issuing language in the fetched body.
COMMENTARY_TITLE = re.compile(r"新闻|培训|讲座|授课|宣讲|研讨|座谈|交流会|解读|政策直通车|答记者问|答复|问答|图解|一图读懂|报道|访谈|案例|发布会|普法|提醒|征求意见|草案|press release|workshop|training|explainer|\bdraft\b", re.I)
REPORTED_EVENT = re.compile(r"记者(?:从|获悉|了解|报道)|(?:举办|开展|组织|召开|参加).{0,18}(?:培训|研讨会|讲座|宣讲会|交流会)|(?:讲解|介绍)了.{0,25}(?:审批|申报|手续|流程)|在.{0,18}(?:培训班|会议上)|通过此次培训")
FORMAL_TITLE = re.compile(r"(?:公告|令)\s*(?:[（(]?\d{4}[）)]?年?\s*)?第\s*[零一二三四五六七八九十百\d]+\s*号|(?:办法|条例|实施细则|规定|税则|决定|法律)\s*[》）)]?$|关于.{2,85}(?:的通知|的通告|的公告)\s*[》）)]?$")
ISSUING_TEXT = re.compile(r"第[一二三四五六七八九十百\d]+条|(?:现|特此|本)(?:公告|通告)|(?:现将|现予).{0,65}(?:公布|发布|印发)|自.{2,35}(?:施行|执行|实施)|(?:公布|印发)之日起|通知如下")


def document_strength(doc):
    if doc["level"] != "本次读取官方正文":
        return "context"
    title = re.split(r"\s+[-|]\s+|_", normal(doc["title"]), maxsplit=1)[0]
    body = doc["body"][:12000]
    if (COMMENTARY_TITLE.search(title) or REPORTED_EVENT.search(body[:2500])
            or re.search(r"失效|废止|已撤销", title)):
        return "context"
    return "binding" if FORMAL_TITLE.search(title) and ISSUING_TEXT.search(body) else "context"


# The publisher's location can rule out an unrelated local guide, but cannot
# establish that a rule applies to the requested province or shipment.
PROVINCIAL_DOMAINS = {
    "北京":"beijing", "天津":"tj", "河北":"hebei", "山西":"shanxi", "内蒙古":"nmg",
    "辽宁":"ln", "吉林":"jl", "黑龙江":"hlj", "上海":"shanghai", "江苏":"jiangsu",
    "浙江":"zj", "安徽":"ah", "福建":"fujian", "江西":"jiangxi", "山东":"shandong",
    "河南":"henan", "湖北":"hubei", "湖南":"hunan", "广东":"gd", "广西":"gx",
    "海南":"hainan", "重庆":"cq", "四川":"sc", "贵州":"guizhou", "云南":"yn",
    "西藏":"xizang", "陕西":"shaanxi", "甘肃":"gansu", "青海":"qinghai", "宁夏":"nx", "新疆":"xinjiang",
}


def provincial_scope(text):
    return [place for place in PROVINCIAL_DOMAINS if place in text]


def outside_local_scope(doc, requested, strength):
    if not requested:
        return False
    host = urlsplit(doc["url"]).hostname or ""
    publisher = next((place for place, code in PROVINCIAL_DOMAINS.items()
                      if host.endswith("." + code + ".gov.cn") or host == code + ".gov.cn"), "")
    if not publisher:
        # City-level sites can have their own domain. A local handbook whose
        # opening text never establishes the requested province is only a lead elsewhere.
        opening = doc["title"] + " " + doc["body"][:1500]
        local_guidance = re.search(r"本市|本县|本区|市级|县级|市[\u4e00-\u9fff]{1,12}(?:办公室|人民政府|商务局|林业局)", opening)
        return bool(strength == "context" and local_guidance and
                    not any(place in opening for place in requested))
    if publisher in requested:
        return False
    if any(place in doc["title"] for place in requested):
        return False
    national = strength == "binding" and re.match(r"(中华人民共和国|海关总署|国务院|商务部|财政部)", doc["title"])
    return not national


def select_sources(documents, question, subjects, direction, topics, regions):
    subjects = subject_terms(subjects)
    direction = direction or direction_from(question)
    terms, facets = question_terms(question, subjects, topics)
    anchors = unscoped_anchors(question) if not subjects else []
    by_subject = {s: [] for s in subjects or [""]}
    for doc in documents:
        url = doc.get("url", "")
        ident = official_key(url)
        if not ident:
            continue
        strength = document_strength(doc)
        if outside_local_scope(doc, regions, strength):
            continue
        heading = re.sub(r"[\W_]+", "", normal(doc["title"]))
        for excerpt in passages(doc["body"]):
            excerpt = directional_excerpt(excerpt, direction)
            if len(excerpt) < 12 or re.sub(r"[\W_]+", "", normal(excerpt)) == heading:
                continue
            for subject, rows in by_subject.items():
                score = passage_score(excerpt, subject, direction, terms, facets, anchors)
                if score:
                    title = doc["title"]
                    if "|" in title or len(title) > 115:
                        title = (subject or "相关资料") + " · 查看原文"
                    level = doc["level"] if strength == "binding" else doc["level"] + " · 参考线索"
                    item = {"title":title, "url":url, "detail":excerpt, "level":level,
                            "subject":subject, "strength":strength}
                    if doc.get("checkedAt"):
                        item["checkedAt"] = doc["checkedAt"]
                    rows.append((score + (100 if strength == "binding" else 0), ident, item))
    # Round-robin prevents evidence for the first item in a comparison from
    # crowding out the others. An official document appears only once.
    ranked = []
    for rows in by_subject.values():
        unique = {}
        for score, ident, item in sorted(rows, key=lambda row: -row[0]):
            unique.setdefault(ident, (ident, item))
        ranked.append(list(unique.values()))
    selected = []
    by_url, seen_quotes = {}, set()
    for rank in range(max(map(len, ranked), default=0)):
        for rows in ranked:
            if rank >= len(rows):
                continue
            ident, item = rows[rank]
            quote = normal(item["detail"])
            if ident in by_url:
                prior = by_url[ident]
                if item["subject"] and item["subject"] not in prior["subject"].split("、"):
                    prior["subject"] += "、" + item["subject"]
                    if quote not in normal(prior["detail"]):
                        prior["detail"] += "\n另一段原文：" + item["detail"]
                        seen_quotes.add(quote)
                continue
            if quote in seen_quotes or len(selected) >= 4:
                continue
            seen_quotes.add(quote)
            item = {"id":f"E{len(selected) + 1}", **item}
            selected.append(item)
            by_url[ident] = item
    return selected
