"""Public company-source observations. No inquiry text, order ledger, receipt, price or contact storage."""
from __future__ import annotations

import hashlib
import re
import sqlite3
from contextlib import closing
from datetime import datetime,timedelta,timezone
from pathlib import Path
from urllib.parse import urlsplit,parse_qsl,urldefrag

REVIEW_DAYS=30
PRIVATE=re.compile(r"采购单号|合同编号|回执编号|通关编号|银行账号|联系电话|身份证|订单号|报价单|\b1[3-9]\d{9}\b|[\w.+-]+@[\w.-]+\.\w+|(?:报价|单价|合同金额|成本|采购价)\s*[:：为]?\s*\d|\d[\d,.]*\s*(?:万?元|美元|人民币)")
LEGAL=re.compile(r".{2,75}(?:有限公司|有限责任公司|股份公司|合作社|合伙企业[（(][^）)]{1,14}[）)])$")
SCHEMA="""
CREATE TABLE IF NOT EXISTS company_public_facts(
 fact_id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_key TEXT NOT NULL,
 product TEXT NOT NULL, kind TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
 quote TEXT NOT NULL, scope TEXT NOT NULL, source_level TEXT NOT NULL,
 checked_at TEXT NOT NULL, expires_at TEXT NOT NULL, superseded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS company_public_by_entity ON company_public_facts(entity_key,product);
CREATE TABLE IF NOT EXISTS company_public_aliases(
 alias_key TEXT NOT NULL, entity_key TEXT NOT NULL, PRIMARY KEY(alias_key,entity_key)
);
"""


def normalized(s):
    return re.sub(r"[\s·（）()]+","",str(s or "")).casefold()


def utc(s=None):
    if not s:return datetime.now(timezone.utc)
    dt=datetime.fromisoformat(s.replace("Z","+00:00"))
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def iso(dt):
    return dt.isoformat(timespec="seconds")


def safe_source(s):
    u=urlsplit(s.get("url") or "")
    return (u.scheme in ("https","http") and bool(u.hostname) and not u.username and not u.password and
            not any(re.search("token|password|session|secret|signature|auth",k,re.I) for k,v in parse_qsl(u.query)) and
            not PRIVATE.search((s.get("title") or "")+" "+(s.get("detail") or "")))


def model_source(path,entity,product,model):
    """Return an unexpired primary-source lead; a saved excerpt alone cannot establish roles."""
    if not path or not LEGAL.fullmatch(entity) or not model or not product:return None
    try:
        uri=Path(path).resolve().as_uri()+"?mode=ro"
        with closing(sqlite3.connect(uri,uri=True,timeout=2)) as db:
            candidates=db.execute("""SELECT title,url,quote FROM company_public_facts
                WHERE entity_key=? AND product=? AND superseded=0 AND transport='provider-fetch'
                  AND expires_at>? ORDER BY checked_at DESC LIMIT 24""",(normalized(entity),product,iso(utc())))
            for title,url,quote in candidates:
                cells={c.strip().casefold() for c in re.split(r"[\n|｜]+",quote) if c.strip()}
                if {entity.casefold(),product.casefold(),model.casefold()}<=cells and safe_source({"title":title,"url":url}):
                    return {"title":title,"url":url}
    except (sqlite3.Error,ValueError,OSError):pass
    return None


def observed_rows(result,pages):
    sources={s["id"]:s for s in result["sources"]}
    requested_product=result["subject"]["product"].strip()
    alias=result["subject"]["company"].strip()
    bodies={p["url"]:p["body"] for p in pages if p.get("transport")=="provider-fetch"}
    for candidate in result["companyCandidates"]:
        name=candidate["name"]
        if not LEGAL.fullmatch(name):continue
        for sid in candidate.get("sourceIds",[]):
            src=sources.get(sid,{})
            quote=src.get("detail","")
            if name not in quote or not safe_source(src):continue
            archived=sid.startswith("A-")
            if not archived and (sid[:1]!="W" or normalized(quote) not in normalized(bodies.get(src["url"],""))):continue
            # Product is persisted only if public source text independently contains it.
            product=requested_product if requested_product and requested_product in quote else ""
            if archived and src.get("publicProduct") and src["publicProduct"] in quote:product=src["publicProduct"]
            kind="entity_product" if product else "identity"
            when=utc(src["checkedAt"]);until=when+timedelta(days=REVIEW_DAYS)
            url=src["url"]
            identity="\n".join((name,product,kind,urldefrag(url).url,quote))
            fid="C-"+hashlib.sha256(identity.encode()).hexdigest()[:24]
            scope="原文列名主体与该公开产品；不证明本批生产、成交或获准享惠。" if product else "原文列名主体；不证明本次产品、成交或备案。"
            values=(fid,name,normalized(name),product,kind,url,src["title"][:300],quote[:640],scope,src["level"][:100],iso(when),iso(until),"archived" if archived else "provider-fetch")
            validated_alias=alias if alias and (not LEGAL.fullmatch(alias) or normalized(alias)==normalized(name)) and (alias in name or alias in quote) else ""
            yield values,validated_alias,not archived


def record_and_read(path,result,pages,observations):
    entity_key=normalized(result["subject"]["company"]);desired_product=normalized(result["subject"]["product"])
    with closing(sqlite3.connect(path,timeout=8)) as con:
        con.row_factory=sqlite3.Row;con.executescript(SCHEMA)
        with con:
            con.execute("BEGIN IMMEDIATE")
            if "transport" not in {row[1] for row in con.execute("PRAGMA table_info(company_public_facts)")}:
                con.execute("ALTER TABLE company_public_facts ADD COLUMN transport TEXT NOT NULL DEFAULT 'legacy-unknown'")
            for values,alias,live in observations:
                con.execute("""INSERT INTO company_public_facts(fact_id,entity,entity_key,product,kind,url,title,quote,scope,source_level,checked_at,expires_at,transport)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(fact_id) DO UPDATE SET
                            checked_at=CASE WHEN ? AND excluded.checked_at>checked_at THEN excluded.checked_at ELSE checked_at END,
                            expires_at=CASE WHEN ? AND excluded.checked_at>=checked_at THEN excluded.expires_at ELSE expires_at END,
                            transport=CASE WHEN ? AND excluded.checked_at>=checked_at THEN excluded.transport ELSE transport END,
                            superseded=CASE WHEN ? AND excluded.checked_at>=checked_at THEN 0 ELSE superseded END""",(*values,live,live,live,live))
                if alias:con.execute("INSERT OR IGNORE INTO company_public_aliases VALUES(?,?)",(normalized(alias),values[2]))
            if not entity_key:return [],[]
            qry="""SELECT * FROM company_public_facts WHERE entity_key=? OR entity_key IN
                (SELECT entity_key FROM company_public_aliases WHERE alias_key=?) ORDER BY checked_at DESC,fact_id"""
            rows=[dict(x) for x in con.execute(qry,(entity_key,"" if LEGAL.fullmatch(result["subject"]["company"]) else entity_key))]
            rows=[r for r in rows if not r["product"] or normalized(r["product"])==desired_product]
            live_ids={v[0] for v,a,live in observations if live}
            # Distinguish replacement (1) from non-reproduction in material actually read (2).
            # Missing search hits, empty bodies and unrelated domains carry no new evidence.
            current={(v[2],urldefrag(v[5]).url):True for v,a,live in observations if live}
            read={urldefrag(p["url"]).url:normalized(p["body"]) for p in pages if p.get("transport")=="provider-fetch" and str(p.get("body") or "").strip()}
            conflicts=[]
            for r in rows:
                canonical=urldefrag(r["url"]).url
                if r["fact_id"] not in live_ids and canonical in read:
                    body=read[canonical]
                    if "已存档" in r["source_level"]:
                        # Recorded summaries are paraphrases. Check their named public facts instead.
                        reproduced=r["entity_key"] in body and (not r["product"] or normalized(r["product"]) in body)
                    else:reproduced=normalized(r["quote"]) in body
                    state=r["superseded"]
                    if not reproduced:state=1 if (r["entity_key"],canonical) in current else state or 2
                    elif state==2:state=0
                    if state!=r["superseded"]:
                        con.execute("UPDATE company_public_facts SET superseded=? WHERE fact_id=?",(state,r["fact_id"]))
                        r["superseded"]=state
                if r["superseded"]==1:conflicts.append(r["entity"]+"：同一来源的新旧摘录不同，旧版本单列复核。")
                if r["superseded"]==2:conflicts.append(r["entity"]+"：该来源最近一次读取未复现原摘录，请复核原文及历史版本。")
            return rows,list(dict.fromkeys(conflicts))


def enrich(result,path=None,pages=()):
    now=utc();existing={}
    for s in result["sources"]:
        s["freshness"]="archived" if s["id"].startswith("A-") else "live"
        s.setdefault("scope","公开网页内容；需核对与本批业务的关系。")
        try:s["expiresAt"]=iso(utc(s["checkedAt"])+timedelta(days=REVIEW_DAYS))
        except (TypeError,ValueError):s["expiresAt"]=None
        if s["freshness"]!="live" and s["expiresAt"] and utc(s["expiresAt"])<now:s["freshness"]="stale"
        existing[(urldefrag(s["url"]).url,s["detail"])]=s
    observations=list(observed_rows(result,pages)) if path else []
    try:rows,conflicts=record_and_read(path,result,pages,observations) if path else ([],[])
    except sqlite3.Error:
        rows,conflicts=[],[]
        result["cacheNotice"]="企业证据数据库暂不可用，当前结果仍可查看。"
    by_name={c["name"]:c for c in result["companyCandidates"]}
    for r in rows[:24]:
        key=(urldefrag(r["url"]).url,r["quote"])
        if key in existing:
            if r["superseded"]:existing[key]["freshness"]="conflict"
            elif existing[key]["freshness"]!="live" and utc(r["checked_at"])>utc(existing[key]["checkedAt"]):
                existing[key].update(checkedAt=r["checked_at"],expiresAt=r["expires_at"],
                                     freshness="stale" if utc(r["expires_at"])<now else "cached")
            continue
        freshness="conflict" if r["superseded"] else "stale" if utc(r["expires_at"])<now else "cached"
        source={"id":r["fact_id"],"title":r["title"],"url":r["url"],"detail":r["quote"],"scope":r["scope"],"freshness":freshness,
                "level":"历史公开证据 · "+r["source_level"],"checkedAt":r["checked_at"],"expiresAt":r["expires_at"],"transport":r["transport"],
                "excerptType":"summary" if "已存档" in r["source_level"] else "quote"}
        result["sources"].append(source);existing[key]=source
        if freshness=="conflict":continue
        if r["entity"] not in by_name:
            item={"name":r["entity"],"reason":"历史公开文件中的实名主体，需核对最新原文及本批销售、生产关系。","sourceIds":[]}
            by_name[r["entity"]]=item;result["companyCandidates"].append(item)
        by_name[r["entity"]]["sourceIds"].append(r["fact_id"])
    if conflicts:
        unsupported={s["id"] for s in result["sources"] if s["freshness"]=="conflict"}
        supported=[]
        for candidate in result["companyCandidates"]:
            ids=candidate.get("sourceIds",[])
            if ids and all(i in unsupported for i in ids):continue
            candidate["sourceIds"]=[i for i in ids if i not in unsupported]
            supported.append(candidate)
        result["companyCandidates"]=supported
    live=sum(s["freshness"]=="live" for s in result["sources"]);stale=sum(s["freshness"]=="stale" for s in result["sources"])
    past=len(result["sources"])-live
    state="conflict" if conflicts else "mixed" if live and past else "live" if live else "stale" if stale else "cached" if past else "unavailable"
    messages={"live":"本次已核对公开原文。","mixed":"同时包含本次核查和往期记录，请逐条查看日期。",
              "cached":"本次没有新的可引用原文，展示历史公开记录。","stale":"往期证据已到复核日期，本次未重新核实。",
              "unavailable":"本次尚无可引用的主体或产品公开资料。","conflict":" ".join(conflicts)}
    result["evidenceStatus"]={"state":state,"items":len(result["sources"]),"staleItems":stale,"liveCheckedAt":result.get("checkedAt") if live else None,
                             "conflicts":conflicts,"message":messages[state],"reviewDays":REVIEW_DAYS}
    company_ids={sid for item in result["companyCandidates"] for sid in item.get("sourceIds",[])}
    result["evidenceStatus"]["companyItems"]=sum(s["id"] in company_ids for s in result["sources"])
    result["evidenceStatus"]["companyLiveItems"]=sum(s["id"] in company_ids and s["freshness"]=="live" for s in result["sources"])
    result["trace"]["cachedCitations"]=sum(s["id"].startswith("C-") for s in result["sources"])
    result["trace"]["citations"]=len(result["sources"])
    return result
