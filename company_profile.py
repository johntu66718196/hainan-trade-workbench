"""Resolve public company names against retrieved records without touching a shipment."""
from __future__ import annotations

import concurrent.futures
import html
import re
from urllib.parse import urldefrag, urlsplit

import research
from policy_store import official, stamp

NAME = re.compile(r"[\u3400-\u9fffA-Za-z0-9（）()·]{2,45}?(?:有限责任公司|股份有限公司|有限公司|股份公司|合作社)")
INTRO = re.compile(r"^(?:公司名称|企业全称|企业名称|主体名称|项目建设单位|建设单位|生产企业名称|生产企业|公司简介|集团介绍|关于我们|版权所有|版权归属)\s*")
CODE = re.compile(r"(?<![0-9A-Z])[0-9A-HJ-NPQRTUWXY]{18}(?![0-9A-Z])")
CONTACT = re.compile(r"电话|传真|手机|电子邮箱|@[a-z0-9-]+\.|法定代表人|联系人|\b1[3-9]\d{9}\b",re.I)


def readable(value):
    # Keep table rows and cells separate; numbers on a neighbouring row belong to another company.
    text=re.sub(r"</tr\s*>|</p\s*>|<br\s*/?>", "\n", str(value or "")[:170000], flags=re.I)
    text=re.sub(r"</t[dh]\s*>", " | ", text, flags=re.I)
    return html.unescape(re.sub(r"<[^>]{1,450}>", "", text))


def clean_title(value):
    text=readable(value).strip()
    return " ".join(text.split())[:120]


def documented_alias(company,name,body):
    alias=re.escape(company);full=re.escape(name)
    if re.search(full+r"[\s，,(（|]{0,10}(?:以下简?称|简称|证券简称|品牌)[\s:：“「\"为|]{0,8}"+alias+r"(?=[”」）)\s,，。;；|]|$)",body):return True
    if (re.search(r"(?:股票简称|证券简称)[\s:：|]*"+alias+r"(?=[\s|]|$)",body) and
        re.search(r"(?:公司(?:的)?中文名称|公司全称)[\s:：|]*"+full+r"(?=[\s|]|$)",body)):return True
    for line in body.splitlines():
        cells=[c.strip() for c in line.split("|") if c.strip()]
        if len(cells)==3 and cells[1]=="指" and cells[2]==name and company in re.split(r"[/、，,]",cells[0]):
            return True
    return False


def listed_names(company,title,body):
    # A subsidiary listed in a parent's glossary has its own identity.
    matches=[]
    for name in dict.fromkeys(raw_names(title,body)):
        if name not in body:continue
        if NAME.fullmatch(company):
            if company==name:matches.append(name)
            continue
        if documented_alias(company,name,body):matches.insert(0,name)
        elif (company.casefold() in name.casefold() and
              not re.search(re.escape(name)+r"[，,\s|·]{0,6}(?:系|为|是)?(?:本|该)?公司(?:下属|控股|境[内外]|全资|所属)?子公司",body)):
            matches.append(name)
    return matches[:5]


def raw_names(title,body):
    # A table cell, title segment or beginning of a sentence is a predictable entity boundary.
    for segment in re.split(r"[\n|｜,，、：:；;。！？!?【】《》“”「」\-—#\t\"<>]+",title+"\n"+body):
        segment=INTRO.sub("",segment.strip())
        segment=re.sub(r"^\d+[.、\s]+","",segment)
        match=NAME.match(segment)
        if not match:continue
        name=match[0]
        if (name.count("（")!=name.count("）") or name.count("(")!=name.count(")") or
            re.search(r"关于|公告|网站|名单|好评|欢迎|属于|采购|备案|合作伙伴|来源|分公司.*公司|推荐|介绍|出席|称为|销售方|品牌介绍|^(?:负责|目前|其中|生产商|例如|经查|企业信息)",name)):continue
        yield name


def snippet(body,name):
    # Prefer a concise self-description or a single table row; never splice two companies together.
    for line in re.split(r"[\n。！？]",body):
        if name not in line:continue
        cells=[c.strip() for c in line.split("|") if c.strip()]
        if name in cells:return name
        text=" ".join(line[line.index(name):].split()).strip(" ，,；;")
        if len(text)>len(name) and len(text)<=120 and not CONTACT.search(text) and not NAME.search(text[len(name):]):
            return text
    return name


def valid_business_code(value):
    # GB 32100-2015. For business lookups retain market-regulator entity types only.
    alphabet="0123456789ABCDEFGHJKLMNPQRTUWXY"
    weights=(1,3,9,27,19,26,16,17,20,29,25,13,8,24,10,30,28)
    if not CODE.fullmatch(value) or value[:2] not in {"91","92","93"} or not value[2:8].isdigit():return False
    checksum=-sum(alphabet.index(c)*w for c,w in zip(value[:17],weights))%31
    return value[-1]==alphabet[checksum]


def registered_code(body,name):
    # Require the labelled column and matching row or an explicitly labelled field for this entity.
    indices=None
    for line in body.splitlines():
        cells=[c.strip() for c in line.strip(" |").split("|")]
        label=next((i for i,x in enumerate(cells) if re.fullmatch(r"统一社会信用(?:代)?码",x)),None)
        if label is not None:
            owner=next((i for i,x in enumerate(cells) if x in {"企业名称","公司名称","单位名称","供应商名称","企业全称","单位全称","主体名称"}),None)
            indices=(owner,label,len(cells)) if owner is not None else None
        if indices:
            owner,field,width=indices
            if len(cells)==width and cells[owner]==name and valid_business_code(cells[field]):return cells[field]
    for occurrence in re.finditer(re.escape(name),body):
        after=body[occurrence.end():occurrence.end()+120]
        match=re.search(r"统一社会信用(?:代)?码[\s:：|]*("+CODE.pattern+r")",after)
        if match and valid_business_code(match[1]) and not NAME.search(after[:match.start()]):return match[1]
    return ""


def company_region(body,name,title=""):
    # Bind the city to an address line for the named entity. A publisher's default footer can be in another city.
    valid_places=r"(?:[\u3400-\u9fff]{2,4}省)?(?:北京市|上海市|天津市|重庆市|[\u3400-\u9fff]{2,6}市)"
    address=r"(?:注册(?:地址|地)|住所|厂址|地址)[\s:：|]*(?:中国)?("+valid_places+r")"
    position=re.search(re.escape(name)+r"(?:坐落于|座落于|位于|地处|注册于|成立于)[\s：:]*(?:中国)?("+valid_places+r")",body)
    if position and not re.search(r"城市|美丽|美好|本市|上市|市场",position[1]):return position[1]
    if set(raw_names("",body))=={name} or name in set(raw_names(title,"")):
        locations=set(re.findall(address,body))
        if len(locations)==1:
            city=locations.pop()
            if not re.search(r"城市|本市|上市|市场",city):return city
    return ""


def business_line(body,name,title,government):
    # Registry scope must belong to this exact entity. Never infer a manufacturer's activity from a reseller's catalogue.
    if government:
        for m in re.finditer(re.escape(name),body):
            record=body[m.end():m.end()+850]
            match=re.search(r"经营范围[\s:：|]*(?:一般项目[：:])?([^。\n|]{3,160})",record)
            if not match or any(raw_names("",record[:match.start()])):continue
            value=match[1].strip(" :：;；")
            if not CONTACT.search(value) and not NAME.search(value):
                clauses=[c for c in re.split(r"[;；]",value) if c][:3]
                excerpt="、".join(clauses)
                return "登记资料写明的业务包括"+excerpt[:94]+"。"
    location=""
    for line in re.split(r"[。！？\n]",body):
        clean=line.strip(" #|，,")
        if not clean.startswith(name) or len(clean)>130 or CONTACT.search(clean):continue
        rest=clean[len(name):]
        if NAME.search(rest):continue
        if re.match(r"(?:主要|专业|专门|主营|的主营业务为|的主要产品|是一家|是集|自成立以来主要|从事|生产|创建于.{0,30}现已成为集)",rest):
            return "公开资料写道：“"+clean+"”。"
        if re.match(r"(?:坐落于|座落于|位于|地处)",rest) and not re.search("美丽|江南城市|这里|本市",rest):
            location="公开资料写道：“"+clean+"”。"
    if location:return location
    return ""


def source_link(url):
    link,fragment=urldefrag(url)
    # Search-provider chunk selectors are not page numbers in the publisher's original.
    return link if re.fullmatch(r"\d+(?:#\d+)*", fragment) else url


def ranked_hits(groups,company):
    from draft_service import exchange_disclosure, public_url
    selected=[];seen=set()
    for group_index,group in enumerate(groups):
        clean=[]
        for hit in group:
            url=hit.get("url","")
            if not public_url(url) or url in seen:continue
            title=clean_title(hit.get("title"))
            if not title:continue
            if group_index==0 and not official(url):continue
            if group_index==1 and company not in title and not official(url):continue
            if group_index==2 and not (exchange_disclosure(url) or official(url)):continue
            clean.append((url,title))
        clean.sort(key=lambda hit:(company not in hit[1], not NAME.search(hit[1])))
        hosts=set()
        for url,title in clean:
            # Distinct publishers can distinguish entities with the same short name.
            host=(urlsplit(url).hostname or "").removeprefix("www.")
            if host in hosts or url in seen:continue
            hosts.add(host);seen.add(url);selected.append((url,title))
            if len(hosts)>=4:break
    return selected


def lookup(key,company):
    queries=[company+" 企业名称 统一社会信用代码 site:gov.cn",'"'+company+'" 集团简介 联系我们 官网']
    if not NAME.fullmatch(company):queries.append('"'+company+'" 公司全称 证券简称 公司中文名称')
    groups=[];errors=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(queries)) as pool:
        jobs=[pool.submit(research.search,key,q,8) for q in queries]
        for job in jobs:
            try:groups.append(job.result())
            except RuntimeError as exc:
                groups.append([]);errors.append(exc)
    checked=stamp()
    trace={"queries":queries,"bodiesRead":0,"citations":0}
    out={"ok":True,"subject":"company","model":None,"mode":"partial","checkedAt":checked,
         "sources":[],"candidates":[],"questions":[],"trace":trace}
    if len(errors)==len(groups):
        error=next((e for e in errors if getattr(e,"status",None)),None)
        status=getattr(error,"status",None)
        out["lookupStatus"]="unavailable"
        out["answer"]={402:"本次联网查询因服务余额不足而中断。",401:"企业查询服务的联网凭据暂时不可用。",429:"企业查询服务请求较多，请稍后再试。"}.get(status,"企业查询服务暂时没有响应，请稍后再试。")+"这次没有取得“"+company+"”的网页。"
        return out
    hits=ranked_hits(groups,company)
    from draft_service import exchange_disclosure
    listed={};leads=[];read_errors=0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        jobs=[pool.submit(research.fetch,key,url) for url,_ in hits]
        for (url,title),job in zip(hits,jobs):
            try:text=readable(job.result())
            except RuntimeError:
                text=""
            government=official(url)
            if not research.has_document(text,min_length=22):
                read_errors+=1
                if company in title:leads.append({"title":title,"url":source_link(url),"detail":"搜索结果中出现该名称，原文尚未核实。","level":"搜索线索","checkedAt":checked})
                continue
            trace["bodiesRead"]+=1
            for name in listed_names(company,title,text):
                code=registered_code(text,name) if government else ""
                verified_alias=documented_alias(company,name,text)
                quote=snippet(text,name)
                if not government and company not in title and quote==name and not verified_alias:continue
                detail="统一社会信用代码 "+code if code else quote
                disclosed=exchange_disclosure(url)
                level="政府公开记录" if government else "证券市场公开披露" if disclosed else "公开网页列名"
                activity=business_line(text,name,title,government)
                location=company_region(text,name,title)
                key_ref=(name,level)
                row={"name":name,"source":{"url":source_link(url),"title":title if "<" not in title and len(title)<100 else name+" · "+level,
                                         "detail":detail+("。"+activity if activity else ""),"level":level,"checkedAt":checked},"identityDetail":detail,"code":code,"region":location,"activity":activity,"alias":verified_alias,"verifiedAlias":verified_alias and (government or disclosed)}
                prior=listed.get(key_ref)
                if not prior or (row["verifiedAlias"],bool(code),bool(activity),bool(location))>(prior["verifiedAlias"],bool(prior["code"]),bool(prior["activity"]),bool(prior["region"])):listed[key_ref]=row
    names=list(dict.fromkeys(r["name"] for r in listed.values() if r["verifiedAlias"]))
    if not names:names=list(dict.fromkeys(name for name,_ in listed))
    names=names[:4]
    lines=[]
    for name in names:
        records=[r for (entity,_),r in listed.items() if entity==name]
        primary=max(records,key=lambda r:(r["verifiedAlias"],bool(r["code"]),r["source"]["level"]=="政府公开记录",r["alias"]))
        source=primary["source"]
        item={"name":name,"sourceUrl":source["url"],"sourceLevel":source["level"]}
        codes=list(dict.fromkeys(row["code"] for row in records if row["code"]))
        if len(codes)==1:item["creditCode"]=codes[0]
        locations=list(dict.fromkeys(row["region"] for row in records if row["region"]))
        if len(locations)==1:item["region"]=locations[0]
        out["candidates"].append(item)
        for row in [primary,*records]:
            if not any(r["url"]==row["source"]["url"] for r in out["sources"]):out["sources"].append(row["source"])
        descr=primary["identityDetail"]
        if primary["verifiedAlias"]:descr=source["level"]+"把“"+company+"”列作这家公司的简称"
        elif descr==name:descr="政府文件列有这家公司" if source["level"]=="政府公开记录" else "网页列有这家公司"
        elif descr.startswith(name):descr=descr[len(name):].lstrip(" ·，,")
        if item.get("region") and item["region"] not in descr:descr=item["region"]+"，"+descr
        lines.append(name+"（"+descr[:80]+"）")
        if len(names)==1:
            activity=next((r["activity"] for r in [primary,*records] if r["activity"]),"")
            if activity:lines.append(activity)
    trace["citations"]=len(out["sources"])
    if names:
        out.update(mode="live",lookupStatus="matched")
        opening="“"+company+"”能查到几家名称相近的企业：" if len(names)>1 else "按“"+company+"”查到这家企业："
        question="你指哪一家？告诉我城市或全称就行。" if len(names)>1 else "这是你说的那家吗？"
        out["answer"]=opening+"\n"+"\n".join(("• " if len(names)>1 else "")+line for line in lines)+"\n"+question+" 这批货是否在海南生产、是否已经备案，还要再核实。"
    else:
        out["sources"]=leads[:3]
        incomplete=bool(read_errors or errors)
        out["lookupStatus"]="incomplete" if incomplete else "no_match"
        out["answer"]=("查了“"+company+"”，有些来源暂时没有返回可读原文，现有资料还不足以核对企业全称。" if incomplete else
                       "我查了“"+company+"”的公开资料，暂时没找到能对上企业名称的原文。")+"你知道它在哪个城市，或者营业执照上怎么写吗？"
    return out
