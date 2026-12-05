"""Evidence access for an explicitly enabled, loopback-only policy RAG preview."""
from contextlib import closing, contextmanager
from contextvars import ContextVar
import os
import re
import sqlite3
import unicodedata

import published_policy_library
from policy_rag_index import NUMBER, index_path
from policy_rag_search import CONCEPTS, _document_matches, _number, _references, search
from policy_rag_terms import tokens
from policy_store import official
from model_budget import QuotaReached
import harness_runtime

_access = ContextVar("local_policy_library_access", default=False)
_DATE_CHECK = re.compile(r"现行|最新|还收|还有效|还适用|还能免|现在|目前|截至|到期|(?:19|20)\d{2}\s*年.{0,8}(?:月份?|适用|仍|还)")
_LOOKUP = re.compile(r"哪份|哪一份|哪条|出处|原文|文件名|文件号|文号|在哪一页|给我.{0,4}(?:公告|条文)")
_OTHER = re.compile(r"怎么填|哪一格|下一步按钮|打不开|答非所问|运费上限|帮我报价|厂家电话")
_ROLES = {"document":"法规公告原件","attachment":"原文附件","reprint":"转载资料","commentary":"政策解读",
          "reference":"参考资料","historical":"历史资料","training":"练习材料","technical":"技术资料","link":"资料线索"}


def enabled():
    if os.getenv("HAINAN_RAG_PUBLISHED") == "1":
        return published_policy_library.active()
    return (os.getenv("HAINAN_POLICY_RAG") == "1" and os.getenv("TRUST_PROXY","").lower() not in ("1","true","yes")
            and os.getenv("HOST","127.0.0.1") in ("127.0.0.1","localhost","::1"))


@contextmanager
def local_request(allowed):
    token = _access.set(bool((allowed or os.getenv("HAINAN_RAG_PUBLISHED") == "1") and enabled()))
    try:
        yield
    finally:
        _access.reset(token)


def active():
    return _access.get()


def source(row, ordinal):
    page, end = int(row["page"]), int(row["pageEnd"])
    digest = row["digest"]
    if page < 1 or end < page or not re.fullmatch(r"[0-9a-f]{64}",digest):
        raise ValueError("Invalid archive locator")
    role = row["kind"]
    locator = (row["article"]+" · " if row["article"] else "") + (f"第 {page} 页" if page == end else f"第 {page}–{end} 页")
    name = row["title"].removesuffix(".pdf")
    return {"id":f"E{ordinal}", "title":name+" · "+locator, "filename":name, "article":row["article"],
            "detail":row["detail"], "level":_ROLES.get(role,"参考资料"), "kind":role,
            "strength":"binding" if role in ("document","attachment") else "context",
            "url":f"/api/policies/library/{digest}.pdf#page={page}", "sha256":digest, "page":page, "pageEnd":end}


def _public_ids(sources):
    """Only send excerpts already attributed to a public official URL to the existing online model."""
    from policy_library_query import origins_for
    from policy_store import official
    import trade_store
    candidates = [s["sha256"] for s in sources if s["kind"] in ("document","attachment")]
    if not candidates:
        return set()
    try:
        with trade_store.database() as db, db.cursor() as cur:
            origins = origins_for(cur, candidates)
        return {k for k, rows in origins.items() if any(official(i["url"]) for i in rows)}
    except trade_store.CatalogUnavailable:
        return set()


def lookup_question(topic, question):
    if not topic or "本机法规库" in question[:8]:
        return question
    if not topic.startswith("归档法规·"):
        return ""
    if re.fullmatch(r"(?:那|那么|这个|这份|这条|它|刚才的)?[，, ]*(?:原文呢|看原文|给我原文|出处呢|是哪一条|第几页|在哪一页|页码呢|是哪份公告)[？?。 ]*", question):
        return topic.removeprefix("归档法规·")
    # A fresh, self-contained question can search the archive on the same chat.
    if len(question) >= 8 and not re.search(r"^(?:那[它这]|这[个份条]|它)|刚才|上面|上一个", question):
        return question
    return ""


_ARTICLE = re.compile(r"第\s*("+NUMBER+r")\s*条(?:\s*之\s*("+NUMBER+r"))?")
_SUBDIVISION = re.compile(r"第\s*("+NUMBER+r")\s*([款项目])")
_ITEM = re.compile(r"[（(]("+NUMBER+r")[）)]")


def article_request(question):
    """A document number and a specified provision, including a bare citation."""
    text = unicodedata.normalize("NFKC", question)
    if not _ARTICLE.search(text) or not _references(text):
        return False
    # Referencing a rule while asking to edit or calculate does not turn the task into a quotation.
    form_task = re.search(r"填表|[回代]填|(?:替|帮|给)我填|填(?:入|上|进)|怎么填|测算|算一算|算.{0,5}(?:税额|利润|毛利)|省多少",text)
    return not form_task or bool(re.search(r"原文|摘录|出处|页码|条文|具体规定|怎么规定|哪一页",text))


def _article_key(match):
    return tuple(_number(part) if part else None for part in match.groups())


def _approved_provision(question):
    """Read from the reviewed original's own page-linked chunks, independent of model search results."""
    text = unicodedata.normalize("NFKC", question)
    refs, articles = _references(text), list(_ARTICLE.finditer(text))
    units = list(_SUBDIVISION.finditer(text))
    if (len(set(refs)) != 1 or len(articles) != 1 or len(units) > 1 or
            re.search(r"(?:至|到|及|和|、|或|[-—~～])\s*(?:第\s*)?"+NUMBER+r"\s*[条款项目]", text)):
        return None
    requested = _article_key(articles[0])
    if units and units[0][2] != "项":
        # Paragraphs and sub-items have no reliable boundaries in this archive's layout.
        return None
    with closing(sqlite3.connect(index_path().resolve().as_uri()+"?mode=ro", uri=True, timeout=2)) as db:
        if published_policy_library.active():
            approved = db.execute("""
                SELECT d.digest, d.filename, d.kind, d.page_count, p.origin
                FROM documents d JOIN public_originals p ON p.digest=d.digest AND p.filename=d.filename
                WHERE d.kind IN ('document','attachment')
            """)
            docs = [doc[:4] for doc in approved if official(doc[4]) and _document_matches(doc[1], refs)]
        else:
            rows = db.execute("SELECT digest,filename,kind,page_count FROM documents WHERE kind IN ('document','attachment')")
            matched = [row for row in rows if _document_matches(row[1], refs)]
            approved = _public_ids([{"kind":row[2],"sha256":row[0]} for row in matched])
            docs = [row for row in matched if row[0] in approved]
        if len(docs) != 1:
            return None
        digest, filename, kind, page_count = docs[0]
        chunks = db.execute("""SELECT article, page_start, page_end, body FROM chunks
            WHERE digest=? AND filename=? AND kind=? ORDER BY page_start,id""",(digest,filename,kind))
        for heading, start, end, body in chunks:
            declared = _ARTICLE.fullmatch(heading)
            if not declared or _article_key(declared) != requested or not 1 <= start <= end <= page_count:
                continue
            body = body.strip()
            lead = _ARTICLE.match(body)
            if lead and _article_key(lead) != requested:
                continue
            if units:
                # A multi-page chunk locates an article but cannot pinpoint its later sub-item's page.
                if start != end:
                    continue
                starts = list(_ITEM.finditer(body))
                position = next((i for i, m in enumerate(starts) if _number(m[1]) == _number(units[0][1])), None)
                if position is None:
                    continue
                body = body[starts[position].start():starts[position+1].start() if position+1 < len(starts) else len(body)].strip()
            elif not lead:
                continue
            if len(body) <= 3:
                continue
            return {"title":filename,"article":heading,"page":start,"pageEnd":end,"kind":kind,
                    "detail":body,"digest":digest}
    return None


def answer(key, question, *, queries=(), topic="", receipt, model=None, lookup_query="", archive_thread=False):
    archive_only = re.match(r"^(?:请|帮我)?(?:查(?:一下)?|搜(?:一下)?|只查|只搜|从)?本机法规库[里中]?[：:，,\s]*",question)
    query = lookup_query or (question[archive_only.end():] if archive_only else question)
    exact = article_request(query)
    if not exact and (not active() or _OTHER.search(question)):
        return None
    try:
        if exact:
            provision = _approved_provision(query) if active() else None
            rows = [provision] if provision else []
        else:
            rows = search(query, queries=queries, limit=4)
    except (OSError, sqlite3.Error):
        if not exact:
            return None
        rows = []
    if not rows:
        if exact:
            return {"action":"public","topic":"归档法规·"+query[:72],
                    "answer":"这次未能在已审核的公告原件中核实所问条款及其页码。请核对发文机关、文号和条款编号。",
                    "links":[],"source":"法规原文库 · 条款待核","evidenceMode":"local-no-match",
                    "trace":{"queries":[query],"bodiesRead":0,"citations":0,"retrieval":"local-policy-rag"}}
        if archive_only or (archive_thread and _LOOKUP.search(question)):
            label = "法规原文库" if published_policy_library.active() else "本机法规库"
            return {"action":"public","topic":"归档法规·" + query[:72],"answer":label + "没有找到能直接回答这句话的原文。可以补一个文号、发文机关或商品名称再查。",
                    "links":[], "source":label,"evidenceMode":"local-no-match",
                    "trace":{"queries":[query],"bodiesRead":0,"citations":0,"retrieval":"local-policy-rag"}}
        return None
    sources = [source(row,i) for i,row in enumerate(rows,1)]
    # This native DSH tool selects the actual local passages even without a remote model.
    terms = [term for term,pattern in CONCEPTS if pattern.search(lookup_query or question)]
    terms.extend(tokens(lookup_query or question))
    evidence = harness_runtime.native_tool([str(harness_runtime.SCRIPTS/"local-policy.mjs")],
        {"terms":list(dict.fromkeys(terms))[:180], "passages":[{"id":s["id"],"digest":s["sha256"],"page":s["page"],"detail":s["detail"][:1100]} for s in sources]},
        "read_local_policy_passages",16000)
    if evidence.get("ids") != [s["id"] for s in sources]:
        raise harness_runtime.HarnessUnavailable("本机法规引用未能核对。")
    receipt["localPolicy"] = {k:evidence[k] for k in ("runId","callId","usedTools","modelCalls")}
    primary = sources[0]
    selected = sources[:1]
    locate = bool(_LOOKUP.search(question) or re.search(r"第几页|页码|哪一页",question))
    if exact:
        body = primary["detail"]
        excerpt = body if len(body) <= 800 else body[:799] + "…"
        pages = str(primary["page"]) if primary["page"] == primary["pageEnd"] else f"{primary['page']}–{primary['pageEnd']}"
        sentence = primary["article"]+"原文摘录（PDF 第 "+pages+" 页）：\n“"+excerpt+"”"
        if re.search(r"我(?:们|司|公司|厂)|本(?:单|票|公司|企业)|这(?:批|单|票)|假如|如果|能否享|能免|可以免",question):
            sentence += "\n这批货是否符合，还要用企业的实际情况和申报资料核对。"
    elif locate:
        article = primary["article"]+"，" if primary["article"] else ""
        sentence = f"对应文件是《{primary['filename']}》，{article}见第 {primary['page']} 页。"
    else:
        sentence = "原文写的是：“"+evidence["excerpt"]+"”"
    # Extra candidate pages remain available for reading, independent of model quotations.
    mode = "local-extract"
    if key and model and not (locate or exact) and os.getenv("HAINAN_RAG_PUBLIC_MODEL") == "1":
        public = _public_ids(sources)
        eligible = [s for s in sources if s["sha256"] in public]
        if eligible:
            payload = {"question":question, "subject":topic or question, "direction":"", "subjects":[],
                       "localPolicy":True,"sources":[{k:s[k] for k in ("id","title","level","strength")} |
                            {"detail":s["detail"][:800]} for s in eligible]}
            try:
                result = model(key,payload,"answer",receipt)
                cited = result.get("cites")
                chosen = [s for s in eligible if isinstance(cited,list) and s["id"] in cited]
                candidate = result.get("answer","")
                # Identifiers, percentages, dates and numerical conditions must be supported by a cited span.
                numerals = lambda t: set(re.findall(r"\d+(?:[.,]\d+)*[%％]?", t.replace("％","%")))
                if (chosen and isinstance(candidate,str) and 0<len(candidate)<=440 and set(cited)=={s["id"] for s in chosen}
                        and numerals(candidate)<=numerals(" ".join(s["title"]+s["detail"] for s in chosen)+" "+question)
                        and not re.search(r"肯定能免|本单已获批|保证免税|必然免税",candidate)):
                    sentence,selected,mode = candidate,chosen,"local-rag"
            except (harness_runtime.HarnessUnavailable, QuotaReached):
                pass
    if _DATE_CHECK.search(question):
        sentence += "\n以上是归档原文。业务发生当天是否有更新，还需查发文机关后续公告。"
    if primary["strength"] != "binding" and mode=="local-extract":
        sentence += "\n这份资料可供参考，正式适用条件还要核对公告。"
    return {"action":"public","topic":"归档法规·"+(lookup_query or topic or query)[:72],"answer":sentence,"links":selected,
            "source":("法规原文库 · " if published_policy_library.active() else "本机法规库 · ")+("按原文解读" if mode=="local-rag" else "原文摘录"),
            "trace":{"queries":[question],"bodiesRead":len(sources),"citations":len(selected),"retrieval":"local-policy-rag"},
            "evidenceMode":mode}
