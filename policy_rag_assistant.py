"""Evidence access for an explicitly enabled, loopback-only policy RAG preview."""
from contextlib import contextmanager
from contextvars import ContextVar
import os
import re
import sqlite3

import published_policy_library
from policy_rag_search import CONCEPTS, search
from policy_rag_terms import tokens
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


def answer(key, question, *, queries=(), topic="", receipt, model=None, lookup_query="", archive_thread=False):
    if not active() or _OTHER.search(question):
        return None
    archive_only = re.match(r"^(?:请|帮我)?(?:查(?:一下)?|搜(?:一下)?|只查|只搜|从)?本机法规库[里中]?[：:，,\s]*",question)
    query = lookup_query or (question[archive_only.end():] if archive_only else question)
    try:
        rows = search(query, queries=queries, limit=4)
    except (OSError, sqlite3.Error):
        return None
    if not rows:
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
    if locate:
        article = primary["article"]+"，" if primary["article"] else ""
        sentence = f"对应文件是《{primary['filename']}》，{article}见第 {primary['page']} 页。"
    else:
        sentence = "原文写的是：“"+evidence["excerpt"]+"”"
    # Extra candidate pages remain available for reading, independent of model quotations.
    mode = "local-extract"
    if key and model and not locate and os.getenv("HAINAN_RAG_PUBLIC_MODEL") == "1":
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
