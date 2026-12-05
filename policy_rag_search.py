"""Retrieve locally indexed policy passages, with exact citations and no network access."""

import collections
from contextlib import closing
import re
import sqlite3
import unicodedata
from pathlib import Path

from policy_rag_terms import normalize, tokens


# This is a vocabulary of legal concepts, not a list of accepted user questions.
# The first entry is the term used in source documents. These terms nominate
# candidates; none are ever inserted into the quoted text.
CONCEPTS = (
    (
        "微小加工",
        r"微小加工|简单加工|(?:更?换|重新|拆|改|重新做)(?:个|一下|了|装)?包装|分装|[贴换](?:个|一下)?标[签识]?|贴牌|简[单易]切割|简单研磨|掺水|稀释|重新打包",
    ),
    ("更换包装", r"换.{0,2}包装|重新包装|重新打包|改包装"),
    ("粘贴标签", r"贴(?:个|一下)?标(?:签)?|换标(?:签)?"),
    ("内销", r"内销|[销卖送运发]往?到?(?:大陆|内地)|进入内地|二线进"),
    ("料件", r"料件|零部件|进口原料|进口零件|进口配件"),
    ("原产地", r"原产地|产地证明|原产国|哪里生产"),
    ("加工增值", r"加工增值|加工后增值|增值比例|增值率|增值门槛"),
    (
        "计算公式",
        r"计算公式|计算方法|分[子母]|用什么[做作]基数|怎么算(?:出|出来)?|如何计算",
    ),
    ("暂定税率", r"暂定税率|临时税率|暂行进口税率"),
    ("非全税目", r"非全税目|\bex\b|ex范围"),
    ("商品编号", r"商品编号|商品编码|海关编码|税号|税则号列|hs\s*(?:编码|code)"),
    ("进口许可证", r"进口许可证|进口许可|进口要[办领]什么证"),
    ("出口许可证", r"出口许可证|出口许可|出口要[办领]什么证"),
    ("鼓励类产业", r"鼓励类|鼓励发展产业|鼓励产业"),
    ("享惠主体", r"享惠主体|享受优惠的企业|企业白名单"),
    ("进口征税商品", r"进口征税商品|征税清单|产品黑名单|商品黑名单"),
    ("禁止限制", r"禁止限制|禁止进出口|禁限|禁止进口|禁止出口"),
    ("备案", r"备案|办理登记|先登记|报备"),
)
CONCEPTS = tuple((label, re.compile(pattern)) for label, pattern in CONCEPTS)
# Generic framing is weak evidence of the user's topic (海南 + 规定 is not a hit).
_NOISE = re.compile(
    r"海南(?:自由贸易港|自贸港)?|海关总署|有(?:哪|什)[些么]|哪[份个]|哪条|给我|我[们司]?|请(?:问|查|找)?|帮忙|帮我|想(?:问|查)|要不要|用不用|可不可以|可以|能不能|能否|应该|是否|怎么|如何|哪些|什么|具体|出处|原文|根据|关于|政策|规定|公告|通知|目前|如果|假如|我们|企业|公司|的|在|和|及|与|了|吗|呢|啊|请|？|[?，。；、：:！\s]+"
)
_GENERIC = set(
    tokens(
        "加工增值 贸易 进口 出口 海关 关税 税收 货物 税率 内销 生产 制造 试点 申请 企业 商品 适用 管理 办法 流程 条件 暂行 征收 编码 公告 监管 享受 征税 免税 免关税 免征 规定 资料 办理"
    )
)
_YEAR_NO = re.compile(
    r"(?:(?P<year>(?:19|20)\d{2})\s*[年〕\]）)]?\s*)?第?\s*(?P<num>\d{1,3})\s*号"
)
_ART = re.compile(r"第\s*([零〇一二三四五六七八九十百千两\d]+)\s*条")
_CODE = re.compile(r"(?<!\d)\d{8,10}(?!\d)")
_STRONG_DOMAIN = re.compile(
    r"进出口|进口|出口|关税|税率|税号|海关|增值|零关税|免税|原产地|料件|备案|进口许可|出口许可|征税|税则|海南自贸港|海南自由贸易港"
)
_ROLES = {"document": 5, "attachment": 4, "reprint": 1, "commentary": 0}
_PROVINCES = re.compile(
    r"北京|天津|上海|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|内蒙古|广西|西藏|宁夏|新疆|香港|澳门|台湾"
)
_LOCAL_PUBLISHER = re.compile(
    r"(北京|天津|上海|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|内蒙古|广西|西藏|宁夏|新疆)(?:省|市|自治区)(?:人民政府|商务|财政|税务|发展改革|市场监督|工业和)"
)
_VALID_HASH = re.compile(r"[a-f0-9]{64}")
_LOCATE_DOCUMENT = re.compile(
    r"哪[个份部项](?:文件|规定|公告|通知|办法|政策)|找.{0,5}(?:文件|公告|原文)|给.{0,3}出处"
)
_PREFIX = re.compile(r"([\u3400-\u9fff、 \t]{1,120})\s*([〔\[【]?)$")
_PREFIX_INTRO = re.compile(
    r"请(?:帮我)?|什么是|想知道|告诉我|解释(?:一下)?|介绍(?:一下)?|了解|帮我|"
    r"依据|根据|按照|依照|参照|参考|参阅|对照|援引|引用|按|关于|查一查|查一下|查询|查找|查阅|"
    r"想看|读一下|核对|核实|查|找|读|看"
)
_ISSUE_MARKER = re.compile(
    r"(?:联合|共同)?(?:发布|印发)?的?(?:公告|通告|令)$|(?:联合|共同)?(?:发布|印发)的?$"
)
_AUTHORITY_END = re.compile(r"(?:[部厅局署委办会府院]|等[一二三四五六七八九十\d]+部门)$")
_JOINT_SEPARATOR = re.compile(r"、|(?<=[部厅局署委办会府院])(?:会同|联合|以及|和|与|及|\s+)")
_AUTHORITY_ALIASES = {
    "国家发展和改革委员会": "国家发展改革委",
    "国家税务总局": "税务总局",
    "国务院关税税则委员会": "税委会",
}
_ARCHIVE_REQUEST = {
    "historical": re.compile(r"历史|废止|旧版|旧文件|试点阶段|2024年试点"),
    "training": re.compile(r"比赛|练习|题卡|模拟题|黑客松"),
    "technical": re.compile(r"技术资料|提取稿|校验清单|哈希|审计脚本|代码|复算脚本"),
    "reference": re.compile(
        r"资料归档|资料台账|资料清单|资料索引|归档笔记|整理稿|对照表|备忘"
    ),
    "link": re.compile(r"网页入口|官网入口|官网链接|发布页|官网地址"),
}
_ORIGIN_TITLE = re.compile(r"原产(?:于|自)([\u3400-\u9fff]{2,12}?)的")
_PRODUCT_RULE = re.compile(r"许可证|许可|税率|税号|商品编码|海关编码|税则归类")
_PRODUCT_AFTER_FLOW = re.compile(
    r"(?:进口|出口)(?:一批|这批|一票)?([\u3400-\u9fff]{2,18}?)(?=要不要|是否|能否|需要|用不用|必须|需不需要|要办|可否|该办|的许可|的税率|能不能)"
)
_MONTH_SPEC = r"((?:19|20)\d{2})年([零〇一二三四五六七八九十\d]+)月"
_QUERY_MONTH = re.compile(_MONTH_SPEC)
_DATE_WINDOW = re.compile(
    _MONTH_SPEC + r"(?:[零〇一二三四五六七八九十廿\d]+日)?(?:至|到|—|–)" + _MONTH_SPEC
)


def _number(text):
    text = text.strip()
    if text.isdecimal():
        return int(text)
    digits = dict(zip("零一二三四五六七八九", range(10)))
    digits.update({"〇": 0, "两": 2})
    total = digit = 0
    for ch in text:
        if ch in digits:
            digit = digits[ch]
        elif ch in "十百千":
            total += (digit or 1) * {"十": 10, "百": 100, "千": 1000}[ch]
            digit = 0
    return total + digit


def _references(text):
    # Keep year and serial number paired. A number without a year can refer to
    # multiple editions; each result keeps its original, dated document title.
    # Token normalization joins adjacent Chinese words, including joint issuers
    # separated by a space. Keep that boundary while reading the citation.
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"(?<=[部厅局署委办会府院]),\s*(?=[\u3400-\u9fff])", "、", text)
    refs = []
    for match in _YEAR_NO.finditer(text):
        leading = text[:match.start()].rstrip()
        if not match["year"] and leading.endswith(("月", "路", "街", "巷")):
            continue
        prefix = ""
        named = _PREFIX.search(leading)
        if named:
            wording = _PREFIX_INTRO.split(named[1])[-1].strip()
            name = _ISSUE_MARKER.sub("", wording).strip()
            if named[2] or name != wording or _AUTHORITY_END.search(name):
                issuers = set()
                for part in _JOINT_SEPARATOR.split(name):
                    issuer = re.sub(r"\s+", "", part).removeprefix("中华人民共和国")
                    if issuer and issuer not in ("第", "文件", "海关税"):
                        issuers.add(_AUTHORITY_ALIASES.get(issuer, issuer))
                prefix = "、".join(sorted(issuers))
        refs.append((match["year"], match["num"], prefix))
    return refs


def _phrases(text):
    return [
        part
        for s in _NOISE.split(text)
        for part in re.findall(r"[\u3400-\u9fff]+|[a-z0-9]+", s)
        if len(part) >= 2
    ]


def _matched_span(phrases, material):
    # In a long colloquial sentence most filler never appears in the law. A
    # long, distinctive phrase (e.g. a product next to a regulated process)
    # is stronger evidence than counting unrelated isolated character pairs.
    for size in (8, 7, 6, 5):
        for phrase in phrases:
            for pos in range(len(phrase) - size + 1):
                part = phrase[pos : pos + size]
                if part in material and len(set(tokens(part)) - _GENERIC) >= 2:
                    return size
    return 0


def _candidate_rows(db, words, vec_ids):
    # Only alphanumeric/bigram tokens enter MATCH; binding the quoted expression
    # keeps arbitrary syntax from the question out of the FTS expression.
    expr = " OR ".join(
        '"' + t.replace('"', '""') + '"' for t in dict.fromkeys(words) if t
    )
    rows = {}
    if expr:
        ranked = db.execute(
            """SELECT c.*, bm25(chunk_fts,4.0,3.0,1.0) AS bm
                      FROM chunk_fts JOIN chunks c ON c.id=chunk_fts.rowid
                      WHERE chunk_fts MATCH ? ORDER BY bm LIMIT 130""",
            (expr,),
        )
        rows.update((row["id"], (row, rank)) for rank, row in enumerate(ranked))
    if vec_ids:
        placeholders = ",".join("?" for _ in vec_ids)
        for row in db.execute(
            f"SELECT * FROM chunks WHERE id IN ({placeholders})", tuple(vec_ids)
        ):
            rows.setdefault(row["id"], (row, None))
    return rows


def _passage(row, text, words):
    # A sheet header or a cross-page paragraph may be long. Centre the excerpt
    # on this question and avoid prepending unrelated page text to a code row.
    body = row["body"].strip()
    if len(body) <= 1300:
        return body
    needles = (
        list(_CODE.findall(text))
        + [name for name, rx in CONCEPTS if rx.search(text)]
        + words
    )
    pos = 0
    for needle in needles:
        if not needle:
            continue
        match = re.search(r"\s*".join(re.escape(char) for char in needle), body, re.I)
        if match:
            pos = match.start()
            break
    start = max(0, pos - 200)
    return (
        ("…" if start else "")
        + body[start : start + 1150]
        + ("…" if start + 1150 < len(body) else "")
    )


def _document_matches(title, refs):
    available = _references(title)
    return any(
        num == found
        and (not year or year == edition)
        and (not authority or issuing == authority)
        for year, num, authority in refs
        for edition, found, issuing in available
    )


def _temporal_match(query, body):
    """Rank a passage with an explicit effective period for the requested month.

    A matching range only selects evidence. Eligibility within its first/last
    month still depends on the exact transaction date in the cited source.
    """
    when = _QUERY_MONTH.search(query)
    if not when:
        return 0
    target = int(when[1]) * 12 + _number(when[2])
    windows = _DATE_WINDOW.findall(re.sub(r"\s+", "", body))
    if any(
        int(a) * 12 + _number(b) <= target <= int(c) * 12 + _number(d)
        for a, b, c, d in windows
    ):
        return 16
    return -16 if windows else 0


def _score(
    row,
    rank,
    cosine,
    query,
    phrases,
    original,
    distinct,
    concepts,
    refs,
    articles,
    codes,
    provinces,
):
    title = normalize(row["filename"])
    heading = normalize(row["article"])
    body = normalize(row["body"])
    material = title + " " + heading + " " + body
    # A general licence or deadline provision cannot establish whether this
    # named product appears in the controlled list. Keep an honest empty set.
    product = _PRODUCT_AFTER_FLOW.search(query) if _PRODUCT_RULE.search(query) else None
    if product and not refs and not codes:
        name = product[1]
        generic = {
            "货物",
            "商品",
            "料件",
            "原料",
            "企业",
            "产品",
            "手续",
            "申请",
            "许可证",
        }
        if name not in generic and name not in material and name[-2:] not in material:
            return
    if refs and not _document_matches(row["filename"], refs):
        return
    if articles and not articles.intersection(
        _number(n) for n in _ART.findall(heading)
    ):
        return
    if codes and not codes.intersection(_CODE.findall(body)):
        return
    locations = _LOCAL_PUBLISHER.findall(title)
    if locations and provinces and not provinces.intersection(locations):
        return
    kind = row["kind"]
    if kind not in _ROLES and (
        kind not in _ARCHIVE_REQUEST or not _ARCHIVE_REQUEST[kind].search(query)
    ):
        return
    terms = set(tokens(material))
    fraction = len(original & terms) / max(len(original), 1)
    distinctive = len(distinct & terms) / max(len(distinct), 1)
    span = _matched_span(phrases, material)
    origin_match = False
    for place in _ORIGIN_TITLE.findall(title):
        # The question and document must independently agree on the origin
        # and a subject in the passage. The country alone cannot support it.
        substantive = {
            t
            for t in distinct & set(tokens(body)) - set(tokens(place))
            if len(t) >= 2 and not t.isdigit() and t not in title
        }
        if place in query and substantive:
            origin_match = True
        # A country-specific measure for one product cannot establish how
        # another product from the same country is treated. An explicit goods
        # phrase must find an independent product anchor in the passage.
        goods = re.search(
            re.escape(place)
            + r"(?:产的|生产的|的)([\u3400-\u9fff]{2,18}?)(?=进口|出口|能否|是否|受|要|能|可|加税|免税|[，,。?？]|$)",
            query,
        )
        if goods and not refs:
            goods_terms = set(tokens(goods[1])) - _GENERIC
            if goods_terms and not goods_terms.intersection(terms):
                return
    period = _temporal_match(query, body)
    concept_hits = [name for name in concepts if name in material]
    hits = [p for p in phrases if len(p) >= 3 and p in material]
    strong = bool(refs or codes)
    # Generic terms and a plausible model expansion alone cannot validate a hit.
    if not strong and not (
        span
        or origin_match
        or hits
        or concept_hits
        or len(distinct & terms) >= 2
        and distinctive >= 0.47
        or distinctive >= 0.8
        and len(distinct) == 1
        and fraction >= 0.65
    ):
        return
    if (
        not strong
        and distinct
        and distinctive < 0.32
        and not (
            origin_match
            or span >= 6
            or len(concept_hits) >= 2
            or cosine >= 0.79
            and concept_hits
        )
    ):
        return
    if (
        not strong
        and not hits
        and not concepts
        and not _STRONG_DOMAIN.search(query)
        and distinctive < 0.74
    ):
        return
    intrinsic = (
        20 * fraction
        + 14 * distinctive
        + 2 * span
        + 6 * len(hits)
        + sum(4 for p in hits if p in title)
    )
    weighted_concepts = sum(
        2 if name in ("内销", "料件", "备案") else 7 for name in concept_hits
    )
    for name in concept_hits:
        if name in body and name not in ("内销", "料件", "备案"):
            weighted_concepts += 3
    fts_bonus = 8 / (1 + (rank or 0) * 0.045) if rank is not None else 0
    dense_bonus = 16 * max(0, min(1, (cosine - 0.45) / 0.4))
    specificity = 6 if codes and row["kind"] == "attachment" else 0
    title_lookup = _LOCATE_DOCUMENT.search(query) and not articles and not codes
    if title_lookup and row["page_start"] == 1 and not heading:
        specificity += 14
    if (
        refs
        and not articles
        and not codes
        and not re.search(r"附件|附表|税则号列|清单|表格", query)
    ):
        if kind == "attachment":
            specificity -= 25
        elif row["page_start"] == 1 and not heading:
            specificity += 15
    if "原发页" in title or "公告版" in title:
        specificity += 3
    elif "打印存档" in title:
        specificity -= 2
    return (
        intrinsic
        + weighted_concepts
        + fts_bonus
        + dense_bonus
        + _ROLES.get(kind, -1)
        + specificity
        + period
    )


def search(question, *, queries=(), limit=4, path=None):
    try:
        return _search(question, queries=queries, limit=limit, path=path)
    except sqlite3.OperationalError as exc:
        if getattr(exc, "sqlite_errorcode", 0) & 255 in (
            sqlite3.SQLITE_BUSY,
            sqlite3.SQLITE_LOCKED,
            sqlite3.SQLITE_CANTOPEN,
        ):
            return []
        raise


def _search(question, *, queries, limit, path):
    if (
        not isinstance(question, str)
        or not 1 <= len(question.strip()) <= 1000
        or limit <= 0
    ):
        return []
    if path is None:
        from policy_rag_index import index_path

        path = index_path()
    path = Path(path)
    if not path.is_file():
        return []
    query = normalize(question)
    refs = _references(question)
    articles = {_number(n) for n in _ART.findall(query)}
    subject_text = _ART.sub("", query) if articles and not refs else query
    if (
        articles
        and not refs
        and not re.sub(
            r"[，,。；;？?！!\s]|我想知道|请问|说的|解释一下|是什么意思|什么意思|是什么|写了什么|具体|内容|呢|吗",
            "",
            subject_text,
        )
    ):
        return []
    phrases = _phrases(subject_text)
    original = set(t for p in phrases for t in tokens(p))
    distinct = original - _GENERIC
    concepts = [name for name, regex in CONCEPTS if regex.search(query)]
    codes = set(_CODE.findall(query))
    provinces = set(_PROVINCES.findall(query))
    expansion = [
        term
        for q in list(queries or ())[:4]
        if isinstance(q, str)
        for term in tokens(q[:200])
    ]
    words = list(
        dict.fromkeys(
            [*tokens(query), *(w for c in concepts for w in tokens(c)), *expansion]
        )
    )[:140]
    vec = {}
    if not (refs or codes) and (_STRONG_DOMAIN.search(query) or concepts or expansion):
        try:
            from policy_rag_vectors import nearest

            vec = dict(nearest(path, question, limit=28))
        except ImportError:
            pass
    scored = []
    with closing(
        sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1.5)
    ) as db:
        db.row_factory = sqlite3.Row
        rows = _candidate_rows(db, words, vec)
        if refs:
            # A short serial number such as 158 can appear in many unrelated
            # tables and outrank the requested act; always inspect its own chunks.
            for _, number, _ in refs[:3]:
                for row in db.execute(
                    "SELECT * FROM chunks WHERE filename LIKE ?",
                    ("%" + number + "号%",),
                ):
                    rows.setdefault(row["id"], (row, None))
        for row, rank in rows.values():
            if not _VALID_HASH.fullmatch(row["digest"]):
                continue
            score = _score(
                row,
                rank,
                float(vec.get(row["id"], 0)),
                query,
                phrases,
                original,
                distinct,
                concepts,
                refs,
                articles,
                codes,
                provinces,
            )
            if score is not None:
                scored.append((score, row))
    scored.sort(key=lambda x: (-x[0], x[1]["page_start"], x[1]["id"]))
    result = []
    seen = set()
    cited_articles = set()
    counts = collections.Counter()
    for score, row in scored:
        digest = row["digest"]
        detail = _passage(row, query, phrases)
        signature = re.sub(r"\s+", "", normalize(detail))
        if signature in seen or counts[digest] >= 2:
            continue
        if score < scored[0][0] * 0.64:
            break
        # Reprints of an already retrieved official article do not add evidence.
        # Keep distinct passages from the original, e.g. long articles in parts.
        rule = (tuple(_references(row["filename"])), row["article"])
        if row["kind"] == "reprint" and rule[0] and rule[1] and rule in cited_articles:
            continue
        if row["kind"] == "document":
            cited_articles.add(rule)
        if (
            row["kind"] == "attachment"
            and row["context"]
            and "税则号列" in row["article"]
        ):
            detail = row["context"].splitlines()[-1] + "\n" + detail
        seen.add(signature)
        counts[digest] += 1
        p = row["page_start"]
        result.append(
            {
                "title": row["filename"].removesuffix(".pdf"),
                "article": row["article"],
                "page": p,
                "pageEnd": row["page_end"],
                "detail": detail,
                "kind": row["kind"],
                "digest": digest,
                "url": f"/api/policies/library/{digest}.pdf#page={p}",
                "score": round(score, 2),
            }
        )
        if len(result) >= min(int(limit), 12):
            break
    return result
