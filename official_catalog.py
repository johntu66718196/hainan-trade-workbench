"""Match named goods and activities to paginated official editions for a conditional draft."""
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import unicodedata

import policy_sync
from goods_names import heading_clues, match_basis

SHANGHAI=timezone(timedelta(hours=8))


def normalize(s):
    s=unicodedata.normalize("NFKC",str(s or "")).replace("籽","子").casefold()
    return re.sub(r"[\s,，、;；:：\-./（）()]+","",s)


@lru_cache(maxsize=1)
def index():
    with gzip.open(Path(__file__).with_name("official_catalog_index.json.gz"),"rt",encoding="utf-8") as f:
        data=json.load(f)
    data["terms"]={code:[normalize(s) for s in value[1]] for code,value in data["goods"].items()}
    return data


def document_status(db,url,now):
    if db is None: return {}
    row=db.execute("SELECT outcome,at,digest FROM sync_events WHERE url=? ORDER BY id DESC LIMIT 1",(url,)).fetchone()
    if not row:return {}
    try:
        elapsed=(now-datetime.fromisoformat(row["at"])).total_seconds()
        digest=row["digest"]
        if not digest:
            last=db.execute("SELECT digest FROM sync_events WHERE url=? AND outcome='ok' AND digest IS NOT NULL ORDER BY id DESC LIMIT 1",(url,)).fetchone()
            digest=last["digest"] if last else None
        return {"checkedAt":row["at"],"digest":digest,"fresh":row["outcome"]=="ok" and 0<=elapsed<=86400}
    except (TypeError,ValueError):return {}


def monitored_docs(data,evidence_db):
    times={}
    if evidence_db and Path(evidence_db).is_file():
        try:
            with sqlite3.connect(Path(evidence_db).resolve().as_uri()+"?mode=ro",uri=True,timeout=2) as conn:
                conn.row_factory=sqlite3.Row
                now=datetime.now(timezone.utc)
                for url in (data["tariff"]["url"],data["industry"]["url"],data["foreign"]["url"],data["provisional"]["url"],policy_sync.QUOTA_SOURCE):
                    times[url]=document_status(conn,url,now)
                # sqlite's context handles the transaction; the finally below releases file handles on Windows.
        except (OSError,sqlite3.Error):pass
        finally:
            if "conn" in locals():conn.close()
    return times


def content_info(meta,observation,large=False):
    expected=meta["sha256"]
    if large:
        stored={"format":"remote-pdf-digest","url":meta["url"],"size":meta["size"],"sha256":expected}
        expected=hashlib.sha256(json.dumps(stored,ensure_ascii=False,sort_keys=True).encode()).hexdigest()
    digest=observation.get("digest")
    status="changed" if digest and digest!=expected else "verified" if digest==expected and observation.get("fresh") else "historical"
    return {"url":meta["url"],"sha256":meta["sha256"],"status":status,"checkedAt":observation.get("checkedAt")}


def term_list(terms):
    out=[]
    for s in terms if isinstance(terms,(list,tuple)) else ():
        if isinstance(s,dict):s=s.get("term") or s.get("name")
        if isinstance(s,str) and 2<=len(s.strip())<=40 and s.strip() not in out:out.append(s.strip())
    return out[:24]


def relevant_goods(names,term,code,parts):
    if term==code or (len(term)==10 and term.isascii() and term.isdigit() and term[:8]==code):return 120
    if term.isdigit():return 0
    # A subheading such as "-椰子" is stronger than a broader heading listing several nuts.
    # Exclude siblings (e.g. cashews) merely mentioned under the same four-digit heading.
    specific=names[1:] if len(names)>1 else names
    if any(t==term for t in specific):return 115
    if names and (names[0]==term or normalize(re.split("[，；]",parts[0],maxsplit=1)[0])==term):return 115
    if any(term in t for t in specific):return 88
    if len(names)>1 and term in names[0] and len(names[0])<=len(term)+4:return 70
    return 0


def project_rows(data,terms,foreign=False):
    ranked={}
    for num,sector,title,page in data["foreignProjects" if foreign else "projects"]:
        for term in terms:
            key=normalize(term)
            if len(key)<2 or key in {"其他","加工","进口","成品","生产","制造","研发","开发","原料","产品","销售","企业","设备","产业","行业","食品","材料"}:continue
            if key not in normalize(title):continue
            score=min(100,len(key)*8)+(12 if sector=="制造业" else 0)
            key_id=(sector,num)
            if key_id not in ranked or ranked[key_id][0]<score:
                ranked[key_id]=(score,{"item":f"（{sector}）第{num}项","number":num,"type":sector,"label":title,"quote":title,
                   "page":page,"url":data["foreign" if foreign else "industry"]["url"]+"#page="+str(page),"matchedTerm":term,"score":score})
    return [p[1] for p in sorted(ranked.values(),key=lambda r:(-r[0],r[1]["number"]))[:8]]


# A catalogue names project objects after enumerators, attributes, or a scope qualifier.
# A character match in the middle of another noun is insufficient for an investment warning.
PROJECT_LEFT = re.compile(r"(?:^|[，,、；;。:：]|的|及|类|型|级|用|以上|以下|关键|专用|通用|高效|节能|电力|配电|碳钢|不锈钢|组合)$")
PROJECT_RIGHT = re.compile(r"^(?:$|[，,、；;。:：（(]|(?:制造|生产)(?:项目|装置|线)?(?:$|[，、；。（(])|系列化产品(?:$|[，、；。（(]))")


def project_names(product,kind):
    names=[]
    items=[]
    for entry in re.split(r"[、，,／/]|以及",product):
        alternatives=re.split(r"[和与]",entry)
        # 和 and 与 can be inside ordinary words. Split only explicit coordinated model classes.
        if len(alternatives)>1 and all(re.match(r"^(通用|普通|高端).+",part) for part in alternatives):
            items.extend(alternatives)
        else:items.append(entry)
    for item in items:
        word=normalize(item)
        if len(word)>=2:names.append(word)
        # Strip only explicit model-class labels. A precise model or a spare part stays specific.
        prefix=re.match(r"^(通用|普通|高端)(.+)$",word)
        if prefix and (prefix[1]!="高端" or kind=="encouraged"):
            family=prefix[2]
            if family=="阀":family="阀门"
            if len(family)>=2:names.append(family)
    return list(dict.fromkeys(names))


def project_passage(whole,words,kind):
    if not any(word.casefold() in whole.casefold() for word in words):return None
    depth=0
    outside=[]
    for char in whole:
        if char in "（(":depth+=1
        outside.append(" " if depth else char)
        if char in "）)":depth=max(0,depth-1)
    top_level="".join(outside)
    found=[]
    for priority,word in enumerate(words):
        for match in re.finditer(re.escape(word),top_level,re.I):
            before=whole[:match.start()]
            after=whole[match.end():]
            if not PROJECT_LEFT.search(before) or not PROJECT_RIGHT.match(after):continue
            # A named catalogue heading describes the family directly (e.g. 关键电机).
            rank=0 if after.startswith(("：",":")) else 1
            found.append((priority,rank,match.start(),match.end()))
    if not found:return None
    priority,rank,start,end=min(found)
    quote=whole
    # Keep complete restricted items, including shared exclusions, even across commas or pages.
    # For a long encouraged list only shorten a self-contained specification in brackets.
    if kind=="encouraged" and len(whole)>220 and whole[end:end+1] in {"(","（"}:
        spec_end=end+1
        while spec_end<len(whole) and top_level[spec_end]==" ":spec_end+=1
        if spec_end==len(whole) or whole[spec_end] in "、，；。":
            prefix=top_level[:start]
            left=max(prefix.rfind(ch) for ch in "，；。：")
            # Some adjacent complete equipment specifications are separated by )、.
            for sep in re.finditer(r"[）)]、",whole[:start]):
                if top_level[sep.end()-1]=="、":left=max(left,sep.end()-1)
            if not re.search(r"除外|不包括|须同时|必须同时",whole[spec_end:]):
                quote=whole[left+1:spec_end]
    return priority,rank,start,quote


def project_screens(product,evidence_db=None,business_date=""):
    """Locate a product in investment project clauses, independently of a customs code."""
    product=str(product or "").strip()
    key=normalize(product)
    if not 2<=len(key)<=80 or key.isdigit() or key in {"产品","成品","设备","加工","制造","材料","零件","原料","组件","工厂","其他","待核实"}:return []
    try:day=date.fromisoformat(business_date) if business_date else datetime.now(SHANGHAI).date()
    except (ValueError,TypeError):return []
    if day<date(2024,2,1):return []
    data=index()
    src=data["national"]
    obs={}
    if evidence_db and Path(evidence_db).is_file():
        try:
            with sqlite3.connect(Path(evidence_db).resolve().as_uri()+"?mode=ro",uri=True,timeout=2) as db:
                db.row_factory=sqlite3.Row
                obs=document_status(db,src["url"],datetime.now(timezone.utc))
        except sqlite3.Error:pass
        finally:
            if "db" in locals():db.close()
    status=content_info(src,obs)["status"]
    if status=="changed":return []
    names={kind:project_names(product,kind) for kind in ("restricted","encouraged")}
    matches={"restricted":[],"encouraged":[]}
    for kind,section,number,segments in data["nationalProjects"]:
        whole="".join(re.sub(r"\s+","",line) for _,line in segments)
        passage=project_passage(whole,names[kind],kind)
        if not passage:continue
        priority,rank,at,clause=passage
        end=0
        for page,line in segments:
            end+=len(re.sub(r"\s+","",line))
            if at<end:break
        row={"kind":kind,"match":"candidate","section":section+"第"+str(number)+"项","text":clause,
             "page":page,"url":src["url"]+"#page="+str(page),"status":status,"term":product}
        if "阀" in product:
            row["check"]="按型号或产线分别拿规格书核对阀体材质、公称压力、用途及本条全部条件；同厂不同型号的适用范围可能不同。"
        matches[kind].append((section,priority,rank,len(whole),row))
    restricted=sorted(matches["restricted"],key=lambda x:x[1:4])[:1]
    sectors={x[0].split("、",1)[-1] for x in restricted}
    encouraged=sorted(matches["encouraged"],key=lambda x:(x[0].split("、",1)[-1] not in sectors,*x[1:4]))[:1]
    return [x[4] for x in restricted+encouraged]


def provisional_rows(data, code, status):
    if status not in ("historical", "verified"):
        return []
    rows = []
    for number, page, ex, scope, mfn, rate in data["provisionalRows"].get(code, []):
        rows.append({"row": number, "year": data["edition"], "ex": ex, "scope": scope,
                     "mfn": float(mfn) if re.fullmatch(r"\d+(?:\.\d+)?", mfn) else None,
                     "percent": float(rate) if re.fullmatch(r"\d+(?:\.\d+)?", rate) else None,
                     "mfnText": mfn, "rateText": rate, "referenceStatus": status,
                     "sourceUrl": data["provisional"]["url"]+"#page="+str(page)})
    return rows


def search_catalog(terms,evidence_db=None,business_date=""):
    data=index()
    words=term_list(terms)
    try:day=date.fromisoformat(business_date) if business_date else datetime.now(SHANGHAI).date()
    except (TypeError,ValueError):day=None
    times=monitored_docs(data,evidence_db)
    tariff=content_info(data["tariff"],times.get(data["tariff"]["url"],{}),True)
    provisional=content_info(data["provisional"],times.get(data["provisional"]["url"],{}))
    rate_status=provisional["status"]
    if not day or day.year!=data["edition"]:rate_status="out_of_period"
    elif tariff["status"]=="changed":rate_status="changed"
    elif tariff["status"]=="historical" and rate_status=="verified":rate_status="historical"
    industry=content_info(data["industry"],times.get(data["industry"]["url"],{}))
    foreign=content_info(data["foreign"],times.get(data["foreign"]["url"],{}))
    quota_obs=times.get(policy_sync.QUOTA_SOURCE,{})
    valid_quota=quota_obs.get("fresh") and quota_obs.get("digest")==policy_sync.QUOTA_HASH
    goods=[]
    for term in words:
        key=normalize(term)
        if key in {"其他","进口","加工","制造","原料","生产","食品","产品","材料","企业","用品","设备"}:continue
        clues=heading_clues(term)
        reasons={}
        if clues:
            for code,(_,parts) in data["goods"].items():
                basis=match_basis(clues,code," › ".join(parts),term)
                if basis:reasons[code]=basis
        scores=[(90,code) for code in reasons] if reasons else [
            (rank,code) for code,names in data["terms"].items() if (rank:=relevant_goods(names,key,code,data["goods"][code][1]))]
        scores.sort(key=lambda t:(-t[0],t[1]))
        if scores and scores[0][0]>=115:
            scores=[s for s in scores if s[0]==scores[0][0]]
        candidates=[]
        for rank,code in scores[:8]:
            page,parts=data["goods"][code]
            if not day or day.year!=data["edition"]:status="out_of_period"
            elif not valid_quota or tariff["status"]!="verified":status="unverified"
            else:status="listed" if code in policy_sync.QUOTA_CODES else "unlisted"
            message={"listed":"该候选号列在年度配额表内","unlisted":"该候选号列未在年度配额表列出",
                     "unverified":"尚无当期两份原件的有效校验，只供定位","out_of_period":"业务日期不在该版税则期间"}
            candidates.append({"code":code,"label":" / ".join(parts),"page":page,"score":rank,"url":data["tariff"]["url"]+"#page="+str(page),
                               "provisionalRates":provisional_rows(data,code,rate_status),
                               "quotaStatus":status,"quotaAnswer":message[status],"quotaCheckedAt":quota_obs.get("checkedAt"),"quotaSource":policy_sync.QUOTA_SOURCE})
            if code in reasons:candidates[-1].update(matchType="candidate",matchBasis=reasons[code])
        goods.append({"term":term,"candidates":candidates,"totalMatches":len(scores),"truncated":len(scores)>len(candidates)})
    return {"goods":goods,"industry":project_rows(data,words),"foreignIndustry":project_rows(data,words,True) if day and day>=date(2026,2,1) else [],"foreignSource":foreign["url"],"foreignEvidence":foreign,"tariffSource":tariff["url"],"industrySource":industry["url"],
            "edition":data["edition"],"industryEdition":"2024年本 · 海南新增鼓励类产业","businessDate":day.isoformat() if day else "",
            "tariffEvidence":tariff,"industryEvidence":industry,"quotaSource":policy_sync.QUOTA_SOURCE}

