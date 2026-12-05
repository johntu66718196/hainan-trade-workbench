"""Read-only DSH tools for the five policy questions asked at the trade desk."""
import re
from unicodedata import normalize

import harness_runtime
import trade_store
from policy_store import official


# The planner may request the same operations in any language. Patterns provide
# an inexpensive fast path when the visitor already supplied a commodity code.
TOOLS = {
    "tariff_rate": ("lookup_tariff_rate", {"tariff", "provisional"}, r"税率|关税是多少|几个点|几成税|几个税点"),
    "provisional_scope": ("check_provisional_scope", {"provisional"}, r"暂定|暂税|非全税目|\bex\b|ex范围|ex限定"),
    "licence_scope": ("check_licence_scope", {"licence-import", "licence-export"}, r"许可证|办证|进出口限制|禁止进口|禁止出口|禁限"),
    "industry_screen": ("screen_encouraged_industry", {"industry", "national", "foreign"}, r"鼓励类|鼓励产业|鼓励发展|产业目录"),
    "policy_watch": ("read_policy_changes", {"tariff-notices", "licence-notices"}, r"(?:政策|公告|规定|规则).{0,10}(?:变[化更]|修订|更新|调整|废止|过期)|(?:最近|最新|近期|新增|这周|本周|本月).{0,18}(?:政策|公告|修订)|政策监测"),
}
CODE = re.compile(r"(?<!\d)(?:\d{10}|\d{8})(?!\d)")
YEAR = re.compile(r"(?<!\d)((?:19|20)\d{2})(?:\s*年|[-/]\d{1,2})")
GENERIC = re.compile(r"^(?:政策|公告|政策变化|政策公告|海南|自贸港|海南自贸港|海南自由贸易港|进口|出口|关税|税率|税号|税收|货物|产品|许可证|鼓励类(?:产业)?|暂定税率|最新公告|进出口|海南政策|海关公告)$")
UNSPECIFIED_GOODS = re.compile(
    r"(?:(?:这些|那些|这|那|该|此|本|上述|前述|它们|它)|(?:我司|公司|我们|客户|进口|出口|原厂|采购|本次)|"
    r"(?:一批|一个|一台|一种|一件|一款|[批个种款件台组]|的)|"
    r"(?:样品|设备|配件|备件|制成品|半成品|成品|部件|零件|商品|货物|产品|物料|货品|原料|料件|材料|机器|型号|货))+"
)


def select_operations(question, plan=None):
    plan = plan or {}
    proposed = plan.get("policyTools") or []
    selected = [name for name in proposed if isinstance(name, str) and name in TOOLS] if isinstance(proposed, list) else []
    for name, (_, _, pattern) in TOOLS.items():
        if re.search(pattern, question, re.I):
            selected.append(name)
    selected = list(dict.fromkeys(selected))
    if "provisional_scope" in selected and "tariff_rate" in selected and not re.search("最惠国|普通税率|协定|原产地|分别", question):
        selected.remove("tariff_rate")
    return selected[:3]


def _subject_terms(question, topic, plan):
    codes = CODE.findall(question)
    if not codes and not (plan or {}).get("subjects") and re.fullmatch(r"(?:那|那么|这个|该|它的|那它的)?(?:进口|出口|暂定|实际|适用)?(?:税率|许可证|EX范围)(?:呢|是多少|怎么查)?[？?。 ]*", question, re.I):
        codes = CODE.findall((plan or {}).get("customerTopic") or topic)
    if codes:
        return list(dict.fromkeys(codes))[:2]
    # Preserve entity identity. A long model search query may contain several
    # entities; only use the named subject grounded in this turn or its topic.
    plan = plan or {}
    context = normalize("NFKC", question + " " + (plan.get("customerTopic") or ""))
    named = [s for s in plan.get("subjects", []) if isinstance(s, str) and s in context]
    if not named:
        for pattern in (r"[“「《]([^”」》]{2,40})[”」》]", r"(?:品名|商品名称|产品名称)[:：]([^，,。；;?？]{2,36})",
                        r"(?:进口|出口)([\w㐀-鿿]{2,24}?)(?:要不要|需要|要办|需办|是否需要)",
                        r"(?:在海南|我们想|我们)(?:生产|加工|制造|研发)([\w㐀-鿿]{2,24}?)(?:属于|算不算|能算|符合|能进)",
                        r"^([\w㐀-鿿]{2,24}?)(?:进口|出口)(?:需要|要不要|要办|需办|是否)"):
            match = re.search(pattern, question)
            if match:
                named.append(match[1])
                break
    return [s for s in dict.fromkeys(named) if 2 <= len(s) <= 50
            and not GENERIC.fullmatch(s) and not UNSPECIFIED_GOODS.fullmatch(s)][:2]


def _direction(question, planned):
    inbound, outbound = "进口" in question, "出口" in question
    if inbound != outbound:
        return "import" if inbound else "export"
    if inbound and outbound:
        return "all"
    return planned if planned in ("import", "export") else "all"


# A generic alert query can use the monitor without a commodity name. Only
# remove domain words and conversational filler; any residual subject keeps
# product-specific or unrelated changes out of this fast path.
_WATCH_WORDS = re.compile(
    r"海南自由贸易港|海南自贸港|自由贸易港|自贸港|海南|进出口|进口|出口|关税|税收|海关|税则|"
    r"政策|公告|规定|规则|修订|更新|变化|变更|调整|废止|过期|新增|监测|"
    r"最近|近期|目前|现在|最新|今天|这周|本周|本月|公布|发布|消息|情况|动向|"
    r"有没有|有哪些|有什么|有无|是否|哪些|什么|查一下|帮我|请问|看看|查查|请|有|新|的|过|了|吗|呢|[?？。!！\s]"
)


def _general_watch(question):
    return bool(re.search(r"政策|公告|规定|规则", question)) and not _WATCH_WORDS.sub("",question)


_ACTIVITIES = (
    (re.compile(r"生产|制造|加工|组装|装配"), re.compile(r"生产|制造|加工|组装|装配|再制造")),
    (re.compile(r"研发|研究|试验"), re.compile(r"研发|研究|试验|创新")),
    (re.compile(r"检测|检验|认证"), re.compile(r"检测|检验|认证|评价")),
    (re.compile(r"维修|修理|维护"), re.compile(r"维修|修理|维护")),
)


def _activity_rank(title, question):
    groups = [source for cue, source in _ACTIVITIES if cue.search(question)]
    return sum(bool(source.search(title)) for source in groups)


def _reference(row):
    url = row.get("url", "")
    if not official(url):
        return None
    detail = row.get("detail", "")
    verified = row.get("noticeEvidence") or {}
    if (verified.get("status") == "verified" and verified.get("ref") == row.get("ref")
            and verified.get("url") == url and verified.get("excerpt")):
        detail = verified["excerpt"]
    return {"sourceId": row["sourceId"], "ref": row["ref"], "title": row["title"],
            "detail": detail[:900], "code": row["code"], "page": row.get("page"),
            "edition": row["edition"], "url": url, "freshness": row["freshness"]}


def _watch(catalog, terms):
    monitor = catalog.get("monitor") or {}
    rule = monitor.get("ruleEvidence") or {}
    rows = []
    for c in rule.get("candidates", []):
        if not official(c.get("url")) or not c.get("title"):
            continue
        if terms and not any(t in c["title"] for t in terms):
            continue
        rows.append({"sourceId": "monitor", "ref": "", "title": c["title"], "detail": c.get("reason") or "修订线索待核。",
                     "code": "", "page": None, "edition": "", "url": c["url"], "freshness": "待核线索"})
    return {"status": rule.get("status", ""), "checkedAt": rule.get("checkedAt") or "",
            "lastFinishedAt": monitor.get("lastFinishedAt") or "", "detail": rule.get("detail", "")}, rows


def consult(question, receipt, *, plan=None, catalog_provider=None, topic=""):
    if not isinstance(question, str) or (plan and (plan.get("action") not in (None, "public") or plan.get("itinerary"))):
        return None
    text = normalize("NFKC", question)
    operations = select_operations(text, plan)
    if not operations or text.lstrip().startswith(("本机法规库", "查本机法规库", "只查本机法规库")):
        return None
    terms = _subject_terms(text, topic, plan)
    generic_watch = operations == ["policy_watch"] and _general_watch(text)
    if len(terms) > 1 or (not terms and not (operations == ["policy_watch"] and generic_watch)):
        # Comparing multiple products requires attributing each rule to its own item.
        return None
    if re.search(r"反倾销|反补贴|保障措施|加征|协定税率|自贸协定|原产地规则", text) and "tariff_rate" in operations:
        # The annual tariff cannot settle an origin-specific measure or treaty.
        return None
    if re.search(r"濒危|野生动植物|两用物项|危险化[学品]|检疫许可证|药品进口", text) and "licence_scope" in operations:
        # Special permits have separate authorities and lists.
        return None
    if "licence_scope" in operations and re.search(r"禁止|禁限|限制(?:进|出)口", text):
        # A licence record alone cannot establish whether the goods are prohibited.
        return None
    direction = _direction(text, (plan or {}).get("direction"))
    years = set(YEAR.findall(text))
    records = []
    try:
        for t in terms:
            records.extend(trade_store.search(t, direction)["items"])
    except trade_store.CatalogUnavailable:
        if operations != ["policy_watch"]:
            return None
    sections, links, executed = [], [], []
    for op in operations:
        name, sources, _ = TOOLS[op]
        if op in ("tariff_rate", "provisional_scope") and direction == "export":
            # These two catalogues describe imports. The RAG also holds export duties.
            continue
        rows = []
        for row in records:
            if row["sourceId"] not in sources:
                continue
            annual = row["sourceId"] in ("tariff", "provisional", "licence-import", "licence-export")
            if annual and years and row["edition"].isdigit() and row["edition"] not in years:
                continue
            if row["sourceId"] == "foreign" and not re.search("外资|外商|外国投资", text):
                continue
            if row["sourceId"] == "national" and "限制类" in row["detail"].split(" · ")[0] and op == "industry_screen":
                # The same file includes restrictive entries, which cannot support eligibility.
                continue
            if row["sourceId"] in ("licence-import", "licence-export") and row["sourceId"] != "licence-" + direction:
                continue
            candidate = _reference(row)
            if candidate and candidate not in rows:
                rows.append(candidate)
        if op == "industry_screen":
            rows.sort(key=lambda r: (_activity_rank(r["title"], text), r["sourceId"] == "industry"), reverse=True)
            if rows and _activity_rank(rows[0]["title"], text):
                rows = [r for r in rows if _activity_rank(r["title"], text)]
        monitor = {}
        if op == "policy_watch" and catalog_provider:
            monitor, candidates = _watch(catalog_provider(), terms)
            rows = candidates + rows
        if not rows and not (op == "policy_watch" and generic_watch and monitor.get("status")):
            continue
        packet = {"records": rows[:4], "monitor": monitor, "general": generic_watch,
                  "direction": direction, "terms": terms}
        run = harness_runtime.native_tool([str(harness_runtime.SCRIPTS / "business-policy.mjs"), op], packet, name, 14000)
        if not isinstance(run.get("answer"), str) or not run["answer"]:
            raise harness_runtime.HarnessUnavailable("本次政策工具没有返回可用资料。")
        sections.append(run["answer"])
        executed.append({k: run[k] for k in ("runId", "callId", "usedTools", "modelCalls")})
        for i in run.get("cites", []):
            if not isinstance(i, int) or i < 0 or i >= len(packet["records"]):
                raise harness_runtime.HarnessUnavailable("本次政策引用未能核对。")
            row = packet["records"][i]
            url = row["url"]
            if row["page"] and ".pdf" in url.lower():
                url = url.split("#")[0] + f"#page={row['page']}"
            label = row["title"] + (f" · 第 {row['page']} 页" if row["page"] else "")
            link = {"title": label, "url": url, "detail": row["detail"], "page": row["page"],
                    "edition": row["edition"], "freshness": row["freshness"], "ref": row["ref"]}
            if link not in links:
                links.append(link)
    if not sections:
        return None
    missing = [label for op, label in (("tariff_rate", "适用税率"), ("provisional_scope", "暂定税率范围"),
                                      ("licence_scope", "许可证范围"), ("industry_screen", "产业目录"),
                                      ("policy_watch", "政策变化")) if op in operations
               and TOOLS[op][0] not in {r["usedTools"][0] for r in executed}]
    if missing:
        sections.append("关于" + "、".join(missing) + "，本轮还缺能直接对应的原文。")
    if receipt is not None:
        receipt.setdefault("businessTools", []).extend(executed)
    return {"action": "public", "topic": ((plan or {}).get("topic") or question)[:78], "source": "官方目录与政策监测",
            "evidenceMode": "business-tools", "answer": "\n\n".join(sections), "links": links,
            "trace": {"queries": terms, "bodiesRead": len(links), "citations": len(links),
                      "retrieval": "business-tools", "tools": [r["usedTools"][0] for r in executed]}}
