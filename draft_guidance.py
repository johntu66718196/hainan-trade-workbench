"""Translate per-product research into reviewable order decisions with a separate evidence scope."""
from datetime import date, datetime, timedelta, timezone
import hashlib
import re

from draft_evidence import MEASURES, RULE_ID, RULE_URL, minor_only_claim, production_example

ORIGIN_CLAIM = re.compile(r"(?:原产(?:地为|地是|地在|自|于)|原产国(?:是|为|为：|：))([\u3400-\u9fff]{2,12}?)(?=的|生产|制造|[，。；、,\s]|$)")
SHIP_CLAIM = re.compile(r"(?:从|经由|自)([\u3400-\u9fff]{2,12}?)(?:发货|发运|采购|进口|装船|运出)")
QUALIFIERS = re.compile(r"[，；。!?！？;,\n]")
NOT_ASSERTED = re.compile(r"如果|假如|假设|是否|不确定|不清楚|未知|尚未|不(?:是|在|原产)|并非|未必|可能|或为|拟从.+或")
NON_FINAL = re.compile(r"征求意见|草案|初步裁定|初裁|临时(?:措施|保证金|反倾销税)|立案调查|复审立案")
ACTION = re.compile(r"决定|应当征收|应征收|缴纳|征收|加征|实施|中止(?:履行)?")
ENDED = re.compile(r"不(?:再|予)?征收|暂不征收|取消|废止|排除|终止(?:实施|征收)|停止(?:实施|征收)|暂停(?:实施|征收)")
EXCLUDE_FACT = re.compile(r"(?:尚|仍)?未(?:经|获准?|予|能|完成|通过|取得)?备案|未经批准|拟(?:申报|办理|申请|备案)|"
                          r"准备|候选|预计|正在申请|待[审批]|审核中|撤[销回]|注销|不予备案|无法办理|暂停|过期")
GROUND = re.compile(r"(?:申请|通过|完成|纳入|列入|获得|获准|已|予以).{0,14}备案|备案企业(?:名单|包括)")
LEGAL_SUFFIX = re.compile(r"有限公司|有限责任公司|合作社|股份公司")
MEASURE_PATTERNS = {k:re.compile(v[3]) for k,v in MEASURES.items()}
SITE = re.compile(r"https?://")


def phrase(value,n=70):
    return " ".join(value.split())[:n] if isinstance(value,str) and not SITE.search(value) else ""


def geography(fields,plan):
    text="。".join(fields.get(k,"") for k in ("scenario","spec"))
    result=[]
    def record(place,clause,meaning):
        if not 2<=len(place)<=14 or any(x in place for x in ("进口","原产","未知","不详","没有","这里","该国")):return
        if NOT_ASSERTED.search(clause):return
        row={"place":place,"meaning":meaning,"quote":clause}
        if not any(r["place"]==place and r["meaning"]==meaning for r in result):result.append(row)
    for c in QUALIFIERS.split(text):
        for m in ORIGIN_CLAIM.finditer(c):record(m[1],c,"origin")
        for m in re.finditer(r"(?:进口|采购|由|使用)([\u3400-\u9fff]{2,10}?)原产(?:的)?",c):record(m[1],c,"origin")
        for m in SHIP_CLAIM.finditer(c):record(m[1],c,"dispatch")
    for r in plan.get("geo",[]) if isinstance(plan.get("geo"),list) else []:
        if not isinstance(r,dict):continue
        place=phrase(r.get("place"),18);quote=phrase(r.get("quote"),160)
        if not place or not quote or quote not in text or place not in quote:continue
        c=next((c for c in QUALIFIERS.split(text) if quote in c),quote)
        if re.search(re.escape(place)+r"原产|原产(?:国|地)?(?:[为是于自：:]|来自)*"+re.escape(place),c):record(place,c,"origin")
        elif place in c and re.search(r"发运|发货|采购|进口|装船|运抵",c):record(place,c,"dispatch")
    collected=fields.get("originFacts") or []
    if collected:
        result=[r for r in result if not (r["meaning"]=="origin" and any(f["goods"] in r["quote"] for f in collected))]
        result.extend({"place":f["country"],"goods":f["goods"],"meaning":"origin","quote":f["goods"]+"原产国为"+f["country"]} for f in collected)
    return result[:14]


def foreign_company(fields):
    text="。".join(fields.get(k,"") for k in ("scenario","company","spec"))
    for c in QUALIFIERS.split(text):
        if re.search("外商独资|外商投资企业|外资企业|中外合资企业|外商投资的企业|外资控股",c) and not re.search("不是|并非|不属|不含|没有|假如|如果|是否|拟合作|客户是|客户为|供应商是|供应商为|卖给",c):return True
    return False


def economic_goods(result,plan):
    roles={}
    def add(goods,role):
        name=phrase(goods)
        if name and name not in roles:roles[name]={"goods":name,"role":role}
    for p in re.split(r"、|以及|与|和",result["subject"].get("product","")):add(p,"product")
    for row in result["materials"]:
        if row.get("kind")=="domestic":continue
        add(row["name"],"import" if row.get("kind")=="import" and row.get("provenance")=="user" else "possible")
    for pair in plan.get("goodsTerms",[]) if isinstance(plan.get("goodsTerms"),list) else []:
        if not isinstance(pair,dict):continue
        original=pair.get("goods");syn=phrase(pair.get("synonym"),28)
        if isinstance(original,str) and original in roles and syn and syn not in roles:
            roles[syn]=dict(roles[original],synonym=True)
        code=phrase(pair.get("code"),10);condition=phrase(pair.get("condition"),85)
        if isinstance(original,str) and original in roles and re.fullmatch(r"\d{8}",code) and condition:
            roles.setdefault(code,dict(roles[original],synonym=True,hypothesis=condition))
    return roles


HS_CODE=re.compile(r"(?<!\d)([0-9]{10}|[0-9]{8})(?!\d)")
UNCERTAIN_CODE=re.compile(r"假设|假如|如果|若(?:是|进口|把|报|归)|可能|候选|举例|例如|暂按|拟用|猜测|猜想|示例|待核|疑似|拟归|拟按|推测|是否|也许|不是|并非|未确认|不确定|不属于")
EQUIPMENT_CLASS=re.compile(r"生产线|灌装线|分装线|包装线|流水线|装备|设备|机械|灌装机|包装机|封口机|压榨机|成型机|模具|包装箱|包装盒|包装瓶|包装袋|包装罐|包装桶|包装纸|包装材料|包材|容器|瓶盖|控制系统|软件|平台")
EQUIPMENT_END=re.compile(r"(?:机|箱|盒|瓶|罐|桶|袋|生产线|设备|容器|模具|标签|平台|软件|装置|仪器|包装材料|包材)(?:\([^)]*\)|（[^）]*）)?$")


def specific_scope(roles,result,fields):
    stated={t:r for t,r in roles.items() if r["role"]!="possible" and not r.get("synonym")}
    clauses=[part.strip() for c in (fields.get("scenario",""),fields.get("spec","")) for part in QUALIFIERS.split(c) if part.strip()]
    def eligible(term):
        if term==fields.get("product","").strip() and not UNCERTAIN_CODE.search(term):return True
        return any(term in c and not UNCERTAIN_CODE.search(c) for c in clauses)
    exact={}
    for word,row in list(stated.items()):
        row["userStated"]=eligible(word)
        if not row["userStated"]: continue
        for c in [word,*clauses]:
            if UNCERTAIN_CODE.search(c):continue
            matched=word in c or (row["role"]=="product" and re.search("成品(?:税号|编码)|产品(?:税号|编码)",c))
            if not matched:continue
            # Two codes or multiple articles in a clause need an explicit goods-to-code pairing.
            for match in HS_CODE.finditer(c):
                if len(HS_CODE.findall(c))!=1:continue
                code=match[1]
                if c!=word and not re.search(r"HS|税号|编码|号列",c,re.I):continue
                if c!=word and any(other!=word and other in c and other not in word for other in stated):continue
                exact.setdefault(word,set()).add(code)
    for word,codes in exact.items():
        if len(codes)!=1:continue
        code=next(iter(codes))
        roles[code]=dict(stated[word],userStated=True,explicitCode=code)
    return exact


def project_eligible(text,term,title):
    if not EQUIPMENT_CLASS.search(text) and not EQUIPMENT_END.search(text):return True
    if len(text)>=3 and text in title:return True
    centers=EQUIPMENT_CLASS.findall(text)
    if any(w for w in centers if w in title):
        # For an equipment maker, the purpose word alone (e.g. "饮料") doesn't match its industry.
        return bool(EQUIPMENT_CLASS.search(term) or EQUIPMENT_END.search(term))
    return False


def excerpt_window(page,subject,materials):
    body=page["body"];windows=[]
    nouns=[subject["company"],subject["product"]]+[r["name"] for r in materials[:3]]
    for pat in [re.compile(re.escape(w)) for w in nouns if len(w)>1]+list(MEASURE_PATTERNS.values()):
        m=pat.search(body)
        if m:
            part=body[max(0,m.start()-100):m.end()+240]
            if part not in windows:windows.append(part)
    return (body[:920]+"\n"+"\n".join(windows))[:2700]


def reference(result,tag,title,url,detail,**meta):
    ident=tag+"-"+hashlib.sha256((url+"\n"+detail).encode()).hexdigest()[:12]
    if not any(s["id"]==ident for s in result["sources"]):
        result["sources"].append(dict(id=ident,title=title,url=url,detail=detail,**meta))
    return ident


def planning_heading(item,index):
    code,label=item[:2]
    page=next((row[0] for name,row in index["goods"].items() if name.startswith(code)),None)
    if not page:return None
    return {"code":code,"label":label,"page":page,"url":index["tariff"]["url"]+"#page="+str(page)}


def production_decision(result,fields):
    """Keep declarative order facts, other factories' examples and model suggestions distinct."""
    subject=result["subject"]
    product=subject.get("product") or ""
    profile=production_example(product)
    text=fields["scenario"]+"。"+fields["spec"]
    only=minor_only_claim(text)
    ids=[RULE_ID]
    def candidates(items):
        out=[]
        for item in items:
            name=item.get("name","")
            if not name or name in [v["name"] for v in out]:continue
            asserted=item.get("provenance")=="user" and item.get("quote") and item["quote"] in text
            out.append({"name":name,"origin":"user" if asserted else "inference"})
            ids.extend(item.get("sourceIds",[]))
        return out
    materials=candidates([r for r in result["materials"] if r.get("kind")=="import" or r.get("provenance")!="user" and not r.get("kind")])
    operations=candidates([*result["processes"],*result.get("processAlternatives",[])])
    intent=result.get("tradeIntent",{})
    local_step=intent.get("processQuote","")
    if only:operations=[{"name":only,"origin":"user"}]
    elif local_step and (local_step==intent.get("localStepQuote") or local_step in intent.get("plantQuote","")) and local_step in text:
        operations=[{"name":local_step,"origin":"user"},*[r for r in operations if r["name"]!=local_step]]
    declared=only or next((r["name"] for r in operations if r["origin"]=="user"),"")
    example=None
    input_headings=[]
    finished=None
    if profile:
        actual=[m["name"] for m in materials if m["origin"]=="user"]
        detailed=[name for name in actual if name!=profile.get("broadMaterial")]
        example={k:profile[k] for k in ("title","url","detail","scope")}
        ids.append(reference(result,"P",example["title"],example["url"],example["detail"],scope=example["scope"],
                             freshness="archived",checkedAt=None,level="同行生产项目公示",excerptType="summary"))
        for options,terms in ((materials,profile["materials"]),(operations,profile["operations"] if not only else [])):
            options.extend({"name":name,"origin":"industry-example"} for name in terms if all(c["name"]!=name for c in options))
        status=result.get("catalogStatus",{})
        if status.get("tariffEvidence",{}).get("status") in ("verified","historical") and str(status.get("edition"))==date_for(fields)[:4]:
            from official_catalog import index
            data=index()
            finished=planning_heading(profile["finishedHeading"],data)
            input_headings=[row for item in profile["inputHeadings"]
                            if (not detailed or any(any(term in name for term in item[2]) and
                                not any(term in name.replace("非合金钢","普通钢") for term in item[3]) for name in detailed))
                            and (row:=planning_heading(item,data))]
    if not example:
        # Generic live research can identify an analogous process in a named
        # product, without claiming that the customer already performs it.
        cited=set(ids)-{RULE_ID}
        for src in result["sources"]:
            detail=src.get("detail","")
            if (src["id"] in cited and src.get("excerptType")=="quote" and src.get("freshness")=="live"
                    and product and product in detail and any(r["name"] in detail for r in operations)):
                example={k:src[k] for k in ("title","url","detail")}
                example["scope"]="公开文件记录的生产情况；本单投入和海南工序仍以实际工艺记录核对。"
                break
    if only:question="这票货在海南是否还进行其他实际加工？如只做所述微小处理，按应税交付核算。"
    elif intent.get("localStepQuote") and declared:
        actual_inputs="、".join(m["name"] for m in materials if m["origin"]=="user")
        question=("已记录拟在海南完成的工序。"+("这批"+actual_inputs if actual_inputs else "进口料件")+
                  "的申报品名、规格和实际原产国分别是什么？据此核对原方案的进口关税和适用的贸易措施。")
    elif profile and not declared:question=profile["question"]
    elif declared:question="“"+declared+"”的哪些步骤实际在海南完成？先确认进入海南前的形态和加工后交付的成品。"
    else:
        inputs="、".join(row["name"] for row in materials[:2])
        question=("进岛时采购的是"+inputs+"，还是已制好的"+product+"？" if product and inputs else "进岛时是原料、半成品还是已制成的货物？")+"海南工厂实际做哪一道改变货物形态的工序？"
    return {"product":product,"materials":materials,"operations":operations,"processSignal":"minor-only" if only else "described" if declared else "unspecified",
            "processQuote":declared,"researchQuestion":question,"sourceIds":list(dict.fromkeys(ids)),
            "industryExample":example,"finishedGoods":finished,"inputHeadings":input_headings,
            "legal":{"url":RULE_URL,"title":"海关总署2025年第158号公告第二、四及十一条"}}


def component_candidates(found,roles,product):
    """Reassign a dedicated-parts subheading to an explicitly imported, unnamed input.

    Only use an official subheading reached via the finished good and never distribute
    a candidate across multiple unnamed components or use it as a confirmed input code.
    """
    group = r"(?:专用)?(?:零部件|零件|部件|配件|组件|备件)"
    def broad(name):
        return bool(re.fullmatch(r"(?:[\w·]{1,12}的)?(?:" +re.escape(product)+r"(?:用|专用)?)?"+group,name)) if product else bool(re.fullmatch(group,name))
    imports=[name for name,item in roles.items() if item["role"]=="import" and not item.get("synonym") and broad(name)]
    for result in found:
        term=result["term"]
        if term not in roles:continue
        role=roles[term]
        usable=[]
        for hit in result.get("candidates",[]):
            parts=hit.get("label","").split(" / ")
            components=parts[1:] if len(parts)>1 else parts
            part_item=any(re.search(r"^(?:其他|专用|通用|其)?(?:零部件|零件|部件|配件|备件)(?:$|[：，；及和、])|用(?:零件|部件|备件)$",part) for part in components)
            explicit=role.get("explicitCode") and not role.get("synonym")
            if role["role"]=="product" and part_item and not re.search(group,role["goods"]) and not explicit:
                if len(imports)==1 and product and any(product in part for part in components):
                    goods=imports[0]
                    condition=f"仅当“{goods}”确属{product}专用零件、符合该税目且无需单独归类时可作此试算。可独立归类的设备或通用件须另查。"
                    conditional=dict(roles[goods],hypothesis=condition,synonym=True,userStated=False)
                    yield term,conditional,{**result,"candidates":[hit],"totalMatches":None}
                continue
            if broad(role["goods"]) and role["role"] in ("import","possible") and not role.get("explicitCode"):
                continue
            usable.append(hit)
        if usable:
            yield term,role,{**result,"candidates":usable}


def catalog_matches(result,fields,plan,evidence_db,when):
    from official_catalog import search_catalog
    roles=economic_goods(result,plan)
    asserted_codes=specific_scope(roles,result,fields)
    extra=[phrase(x,22) for x in plan.get("industryTerms",[]) if isinstance(x,str)] if isinstance(plan.get("industryTerms"),list) else []
    # Use the verified public product description as a search lead even if the short product
    # name itself doesn't occur in the industrial directory. These terms only select candidates.
    product=result["subject"].get("product","")
    public_names=[s.get("publicProduct","") for s in result["sources"] if s.get("freshness") not in ("stale","conflict")]
    for label,pattern in (("饮料",r"饮料|饮品|[水果蔬]汁|汁$"),("变压器",r"变压器"),("热带农林产品精深加工",r"热带农林产品")):
        if (not EQUIPMENT_CLASS.search(product) and not EQUIPMENT_END.search(product) and any(re.search(pattern,name) for name in [product,*public_names])):extra.append(label)
    project_terms=list(dict.fromkeys([*[t for t,r in roles.items() if r["role"]=="product" and not t.isdigit()],*filter(None,extra)]))
    terms=list(dict.fromkeys([*roles,*filter(None,extra)]))
    try:
        found=search_catalog(terms,evidence_db=evidence_db,business_date=when)
        foreign=foreign_company(fields)
        project_data=search_catalog(project_terms,evidence_db=evidence_db,business_date=when) if set(project_terms)!=set(terms) else found
        projects=project_data["industry"]
        if foreign:
            # For foreign investment, provisions may expressly describe deep processing of the imported input.
            # Use declared inputs only; an optional sweetener or wrapper is not a project's industry.
            foreign_terms=[*project_terms,*[t for t,r in roles.items() if r["role"]=="import" and not t.isdigit()]]
            foreign_data=search_catalog(foreign_terms,evidence_db=evidence_db,business_date=when)
            projects=[r for r in foreign_data.get("foreignIndustry",[]) if r["matchedTerm"] in project_terms or
                      (re.search(r"深加工|精加工|精深加工",r["label"]) and re.search(r"加工|压榨|榨取|制造|生产|提取",fields["scenario"]+fields["spec"]))] if when>="2026-02-01" else []
            projects.sort(key=lambda r:0 if r.get("type")=="海南省" and r["matchedTerm"] in foreign_terms and re.search("深加工|精深加工",r["label"]) else 1)
        projects=[project for project in projects if project_eligible(product,project.get("matchedTerm",""),project.get("label",""))]
    except (OSError, ValueError):
        result["classificationCandidates"]=[]
        result["catalogStatus"]={"status":"unavailable","message":"本次未能读取本地官方目录索引。"}
        return [],[]
    result["catalogStatus"]={k:found[k] for k in ("edition","industryEdition","tariffEvidence","industryEvidence","foreignEvidence") if k in found}
    tax_info=found.get("tariffEvidence",{}); industry_info=found.get("foreignEvidence" if foreign else "industryEvidence",{})
    choices=[]; industry=[];seen=set(); firm_quota={}
    profile=production_example(product)
    broad_names=set(profile["productNames"]+profile["materials"]) if profile else set()
    for term,match,item in component_candidates(found.get("goods",[]),roles,product):
        # A short name can occur by chance in a highly specific subheading,
        # e.g. 钢结构 in 活动房屋 / 钢结构模块建筑单元. In that case offer the
        # sourced heading-level alternatives until the actual goods are identified.
        if match["goods"] in broad_names and not match.get("explicitCode"):
            continue
        hits=item.get("candidates",[])
        complete=bool(hits and len(hits)==item.get("totalMatches") and not item.get("truncated") and all(h["quotaStatus"]=="listed" for h in hits))
        firm=bool(complete and match.get("userStated") and not match.get("synonym") and (match.get("explicitCode") or not asserted_codes.get(match["goods"])))
        if firm:
            public_codes=", ".join(h["code"] for h in hits)
            firm_quota[match["goods"]]=(public_codes,"已述号列" if match.get("explicitCode") else "该品名在此索引的完整候选集")
        for hit in item.get("candidates",[])[:5]:
            code=hit.get("code");key=(match["goods"],code)
            if key in seen or not code:continue
            seen.add(key)
            origin=hit.get("url") or found.get("tariffSource")
            if not isinstance(origin,str):continue
            label=hit.get("label") or ""
            sid=reference(result,"T","年度税则 · "+str(code),origin,str(code)+" "+label,
                          scope="号列与表中品名；实际归类应核对形态、材质、成分、用途及业务日期。",freshness="live" if tax_info.get("status")=="verified" else "conflict" if tax_info.get("status")=="changed" else "archived",
                          checkedAt=tax_info.get("checkedAt"),level="版本化官方税则索引",excerptType="summary")
            note=match.get("hypothesis") or hit.get("reason") or ("按候选同义词“"+term+"”查表，须核对名称和规格。" if match.get("synonym") else "按品名查年度表，须对照成分、用途及具体形态。")
            choices.append({**match,"code":code,"label":label,"reason":note,"sourceIds":[sid],"url":origin,"page":hit.get("page"),
                            "provisionalRates":hit.get("provisionalRates",[]),"quotaStatus":hit.get("quotaStatus","unverified"),"quotaAnswer":hit.get("quotaAnswer",""),
                            "quotaCheckedAt":hit.get("quotaCheckedAt"),"quotaSource":hit.get("quotaSource"),"totalMatches":item.get("totalMatches"),"truncated":len(item.get("candidates",[]))>5 or item.get("truncated",False),"edition":found.get("edition","")})
    for candidate in choices:
        decisive=firm_quota.get(candidate["goods"])
        if decisive and candidate["code"] in decisive[0].split(", "):
            candidate["quotaScopeCodes"],candidate["quotaEvidenceBasis"]=decisive
    for hit in projects[:5]:
        url=hit.get("url") or found.get("foreignSource" if foreign else "industrySource")
        if not isinstance(url,str):continue
        quote=hit.get("quote") or hit.get("label","")
        sid=reference(result,"I",("鼓励外商投资产业目录" if foreign else "海南鼓励类产业目录")+" · "+str(hit["item"]),url,quote,
                      scope="产业条目候选；核对项目限制、企业投资性质及业务日期。",freshness="live" if industry_info.get("status")=="verified" else "conflict" if industry_info.get("status")=="changed" else "archived",checkedAt=industry_info.get("checkedAt"),
                      level="已收录的官方目录条目",excerptType="summary")
        industry.append({**hit,"sourceIds":[sid],"freshness":industry_info.get("status","historical")})
    result["classificationCandidates"]=choices
    return industry,choices


def official_docs(pages,topic,pattern):
    return [p for p in pages if p.get("official") and topic in p.get("topics",[]) and
            pattern.search(p["title"]+" "+p["body"]) and not NON_FINAL.search(p["title"])]


def calendar_dates(pattern,text):
    for year,month,day in re.findall(pattern,text):
        try:yield date(int(year),int(month),int(day))
        except ValueError:continue


DATE_CN=r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日"
CLOSURE=re.compile(r"终止(?:征收|实施|对.{0,70}征收)|停止(?:实施|征收)|取消.{0,28}(?:反倾销税|反补贴税|加征关税)|不再征收|暂停(?:实施|征收)|暂不征收|免于征收|排除清单|延长.{0,18}(?:实施|征收)期限|调整.{0,20}加征关税|关税措施.{0,8}调整")
def dated_scope(text,when):
    start=next(calendar_dates(r"自\s*"+DATE_CN+r"(?:起|开始)",text),None)
    if not start:return None,None,None
    # Both explicit expiry dates and a calculable duration count. Missing/ambiguous expiry
    # leaves a scope lead, so an old temporary notice does not become a current prohibition.
    ends=list(calendar_dates(r"(?:有效期(?:截至|至)|(?:执行|实施|征收)至|截止(?:时间)?(?:为|至)?|截至|至(?:\s*))\s*"+DATE_CN,text))
    duration=re.search(r"(?:实施期限|征收期限|期限|有效期)(?:为|是)?\s*([一二三四五六七八九]|\d+)\s*年",text)
    if not duration:
        duration=re.search(r"(?:实施期限|征收期限|有效期|期限)(?:为|是)?\s*自\s*\d{4}年\s*\d{1,2}月\s*\d{1,2}日(?:起|开始)([一二三四五六七八九]|\d+)\s*年",text)
    if duration:
        n=duration[1];years=int(n) if n.isdigit() else "一二三四五六七八九".index(n)+1
        if 0<years<25:
            try:ends.append(start.replace(year=start.year+years)-timedelta(days=1))
            except ValueError:ends.append(start.replace(month=2,day=28,year=start.year+years))
    candidates={d for d in ends if d>=start}
    end=next(iter(candidates)) if len(candidates)==1 else None
    active=(start.isoformat()<=when<=end.isoformat()) if end else None
    return start.isoformat(),end.isoformat() if end else None,active


def notice_match(result,topic,pages,roles,locations,when):
    pat=MEASURE_PATTERNS[topic]
    terms=[(n,r) for n,r in roles.items() if len(n)>=2 and not n.isdigit()]
    matched=[];qualifications=[]
    for p in pages:
        title=p["title"];body=p["body"]
        if NON_FINAL.search(title) or not re.search("公告|通知|决定|裁定",title+" "+body[:260]):continue
        sentences=re.split(r"[。；;\n]",body)
        for n,r in terms:
            if n not in body:continue
            if CLOSURE.search(title) or any(n in s and CLOSURE.search(s) for s in sentences):
                qualifications.append((r["goods"],title))
        for sentence in sentences:
            m=pat.search(sentence)
            if not m or not ACTION.search(sentence) or ENDED.search(sentence):continue
            if re.search("建议|调查申请|立案调查|提议|初裁|临时保证金",sentence) and not re.search("决定.{0,110}(?:征收|中止|加征)",sentence):continue
            row=next(((n,r) for n,r in terms if n in sentence and abs(sentence.find(n)-m.start())<120),None)
            if not row:continue
            noun,match=row
            country=re.search(r"原产(?:于|自)([^，；。的]{2,18}?)(?=的|[，；。])",sentence)
            country=country[1] if country else ""
            origins=set()
            for x in locations:
                if x["meaning"]!="origin":continue
                belongs=x["goods"]==match["goods"] if x.get("goods") else (noun in x["quote"] or match["goods"] in x["quote"] or
                    len({r["goods"] for _,r in terms if r["role"]=="import"})==1 and match["role"]=="import" and x["quote"].startswith(("原产国","原产地")))
                if belongs:origins.add(x["place"])
            origin_ok=bool(country and origins=={country})
            # Prefer the operative clause over a historical introduction or a quotation of an investigation.
            if "自" in sentence and re.search("日起",sentence):rank=3
            elif re.search(r"(?:征收|应当缴纳).{0,15}(?:反倾销税|反补贴税|加征关税)",sentence):rank=2
            else:rank=1
            start,end,active=dated_scope(sentence+"。"+body,when)
            positive=origin_ok and active is True and match["role"]!="possible"
            matched.append((positive,rank,p,sentence,match,noun,country,origin_ok,start,end,active))
    if not matched:return None
    positive,_,p,sentence,match,noun,country,origin_ok,start,end,active=max(matched,key=lambda x:(x[0],x[1],bool(x[8])))
    conflicts=sorted({t for goods,t in qualifications if goods==match["goods"]})
    if conflicts:positive=False
    sid=reference(result,"M",p["title"],p["url"],sentence.strip()[:450],scope="公告内的货物、原产地及措施；须按申报日核实期限与后续变更。",
                  freshness="live",checkedAt=result["checkedAt"],level="本次取得官方公告正文",excerptType="quote")
    term=("，起始日 "+start if start else "，生效期需复核")+("，按原公告至 "+end if end else "，到期时间尚未核清")
    return {"scopeMatch":positive,
            "headline":match["goods"]+"有"+MEASURES[topic][0]+"公告"+("，按命中情景估算" if positive else "，先核适用范围"),
            "reason":"本次读取《"+p["title"]+"》，公告涉及"+(country+"原产" if country else "")+noun+term+"。"+
                     ("本单已说明该原产地，需核实际归类及后续公告。" if origin_ok else "本单尚未对应公告的全部条件。")+
                     ("另查到范围或期限调整线索："+conflicts[0]+"，需合并核对。" if conflicts else ""),
            "question":("本批"+match["goods"]+"的原产国是"+country+"，且品名、规格和日期均在公告范围内吗？" if country else "实际归类、原产地及业务日期均落在这份公告范围内吗？"),
            "sourceIds":[sid],"sourceDigest":hashlib.sha256(p["body"].encode()).hexdigest(),"digestScope":"fetched-text","start":start,"end":end,"goods":match["goods"],"origin":country,"title":p["title"],"url":p["url"]}


def date_for(fields):
    return fields.get("businessDate") or datetime.now(timezone(timedelta(hours=8))).date().isoformat()


def named_candidates(result):
    alias=result["subject"].get("company","")
    if not alias:return []
    if LEGAL_SUFFIX.search(alias):return [alias]
    known={s["publicEntity"] for s in result["sources"] if s.get("publicEntity") and s.get("freshness") not in ("stale","conflict")}
    sources={s["id"]:s for s in result["sources"]}
    names=[]
    for candidate in result["companyCandidates"]:
        name=candidate["name"]
        if not LEGAL_SUFFIX.search(name):continue
        if name in known or alias in name:
            names.append(name);continue
        for sid in candidate.get("sourceIds",[]):
            src=sources.get(sid,{})
            if src.get("freshness")!="live":continue
            if re.search(re.escape(name)+r".{0,30}?(?:以下简称|公司简称|证券简称).{0,8}?"+re.escape(alias),src.get("detail","")):
                names.append(name);break
    return names


def public_table_rows(body):
    """Read only numbered tables with explicit column headings and complete rows."""
    lines=[m for m in re.finditer(r"[^\n]+",body) if m[0].strip()]
    def cells(line):
        return [v.strip() for v in line.strip().strip("|").split("|")]
    def heading(line):
        return line.strip().strip("|").strip() in ("序号","序 号")
    def separator(line):
        return all(re.fullmatch(r":?-{2,}:?",v) for v in cells(line))
    for i,m in enumerate(lines):
        head=cells(m[0])
        if not heading(head[0]):
            continue
        pos=i+1
        inline=len(head)>1
        if not inline:
            while pos<len(lines) and pos-i<=20 and not separator(lines[pos][0]):
                field=lines[pos][0].strip()
                if len(field)>32 or field.isdigit() or heading(field):break
                head.append(field);pos+=1
            if pos==len(lines) or not separator(lines[pos][0]):continue
            if len(cells(lines[pos][0]))!=len(head):continue
        if pos<len(lines) and separator(lines[pos][0]):pos+=1
        head=[re.sub(r"\s+","",h).replace("(","（").replace(")","）") for h in head]
        aliases={"产品名称（标称）":"产品名称","生产企业（标称）":"标称生产企业","生产企业名称（标称）":"标称生产企业名称"}
        head=[aliases.get(h,h) for h in head]
        if len(head)<3 or not any(h in head for h in ("产品名称","产品名称（商品名称）","样品名称","受检产品名称")):continue
        previous=0
        while pos<len(lines):
            first=pos
            if inline:
                values=cells(lines[pos][0]);pos+=1
            else:
                if pos+len(head)>len(lines):break
                values=[r[0].strip() for r in lines[pos:pos+len(head)]];pos+=len(head)
            if len(values)!=len(head) or not re.fullmatch(r"[1-9]\d{0,5}",values[0]) or int(values[0])<=previous:break
            # A cell omitted by text extraction must not pull in the next product's serial number.
            if not inline and pos<len(lines) and not (lines[pos][0].strip().isdigit() or heading(lines[pos][0])):
                if len(lines[pos][0].strip())<120 and "|" not in lines[pos][0] and not re.search(r"[。！？：:]|来源|主办|责任|相关|附件|符合.*产品",lines[pos][0]):
                    break
            previous=int(values[0])
            quote=body[lines[first].start():lines[pos-1].end()].strip()
            if len(quote)<=700:
                yield dict(zip(head,values)),quote


def requested_model(spec):
    value=re.search(r"(?:型号|机型)\s*(?:[：:]|为|是)?\s*([A-Za-z0-9][A-Za-z0-9._/-]{1,30})(?![A-Za-z0-9._/-])",spec or "",re.I)
    value=value or re.fullmatch(r"\s*([A-Za-z0-9][A-Za-z0-9._/-]{1,30})\s*",spec or "")
    return value[1] if value else ""


def regulator_record(page,name,product,spec=''):
    title=page["title"]
    if not product or NON_FINAL.search(title) or re.search(r"拟批准|拟注册|拟注销|撤销|注销|征求意见",title):
        return None
    medical=bool(re.search(r"医疗器械",title) and re.search(r"注册|登记",title))
    inspection=bool(re.search(r"质量监督抽查|产品质量抽查|产品抽检|监督抽检",title))
    if not (medical or inspection):return None
    requested=requested_model(spec)
    fallback=None
    for row,quote in public_table_rows(page["body"]):
        # Punctuation and model suffixes can distinguish regulated products. Match the whole field.
        if not any(row.get(h)==product for h in ("产品名称","产品名称（商品名称）","样品名称","受检产品名称")):continue
        if medical:
            role=next((h for h in ("注册人名称","注册人","医疗器械注册人","受托生产企业","受托生产企业名称","委托方","委托企业") if row.get(h)==name),None)
            number=next((row[h] for h in ("注册证编号","医疗器械注册证编号","注册证号") if h in row),None)
            if not role or not number or not re.fullmatch(r"[\u3400-\u9fff]{1,5}械注[标准许进]\d{8,15}",number):continue
            label="注册人" if role in ("注册人名称","注册人","医疗器械注册人") else role
            return ("product_registration",quote,f"药监登记列明{name}为{product}的{label}（{number}）",
                    "原文能证明公告所列产品、主体角色和注册证号。本票是否由该企业生产、是否列入海关备案及实际申报，仍须单独核对。",
                    dict(product=product,role=label,recordNo=number))
        role=next((h for h in ("标称生产企业名称","标称生产企业","生产企业名称","生产企业","生产单位","标称生产者","被检主体","受检单位","被抽样单位","委托方") if row.get(h)==name),None)
        if not role:continue
        model=next((row[h] for h in ("规格型号","型号规格","产品型号","型号") if row.get(h) not in (None,"","/","—")),None)
        model_note=f"（型号 {model}）" if model else ""
        reason="这份抽查只对应表中样品、型号及企业角色。本票的实际型号、生产工序和海关备案仍须另核。"
        same_model=not requested or bool(model and model.casefold()==requested.casefold())
        if not same_model:reason="该行未证实本票所述型号 "+requested+"。"+reason
        details=dict(product=product,role=role,**({"model":model} if model else {}))
        if requested:details["modelMatch"]=same_model
        finding=("product_inspection",quote,f"抽查记录将{name}列为{product}{model_note}的{role}",reason,details)
        rank=(same_model, "生产" in role)
        if all(rank):return finding
        if not fallback or rank>fallback[0]:fallback=(rank,finding)
    return fallback[1] if fallback else None


def public_entity_records(result,pages):
    """Attribute public history to one named legal entity, never to the current shipment."""
    names=list(dict.fromkeys(named_candidates(result)))
    if len(names)!=1:return []
    name=names[0]
    permitted_alias=re.compile(re.escape(name)+r"[ \t]*(?:[（(]|，)?\s*(?:以下简称|公司简称|简称)[：:为“「\s]*([\w·]{2,20})")
    query_name=result["subject"]["company"]
    product=result["subject"].get("product")
    competing=re.compile(r"旗下|子公司|分公司|母公司|关联公司|另一(?:家|企业)|其他企业|供应商|合作伙伴|其客户|多家企业|等[\d一二三四五六七八九十]+家|分别|与.{2,18}(?:共同|联合)|有限公司|有限责任公司|合作社|股份公司")
    conditional=re.compile(r"(?:拟|计划|规划|筹备|准备|预计|预期|有望|若|如果|假设|是否|可望|有机会|将(?:于|可|会|获得|获准|完成|办理|享受|享惠|研发|生产|制造)|尚未|未能|未获|未曾|没有|并未|不予|被撤销|取消资格|不符合|未通过|停止生产)")
    concession=re.compile(r"加工增值.{0,24}(?:免.{0,4}关税|免税|转内销|内销)|免关税.{0,18}加工增值")
    shipped=re.compile(r"(?:首[票批单]|一批|该批|这批|此批|当批|货值|申报出区|通关放行)")
    actual=re.compile(r"(?:减免(?:税款|进口关税|关税)|免征(?:了)?进口关税|享受(?:了|到).{0,10}免关税|(?:完成|办结|办结了|实现|落地|成功办理|顺利通关|成功申报|获放行).{0,24}(?:加工增值|通关|享惠)|(?:加工增值|免关税).{0,30}(?:通关|放行|落地))")
    admission=re.compile(r"(?:获准|获批|获认定|核准|获评|成为).{0,16}(?:享惠主体|加工增值.{0,8}(?:试点|备案)企业)|(?:获准|获批)(?:成为享惠主体|试点企业)")
    cumulative=re.compile(r"累计(?:已|实际)?(?:减免|节省|免缴)(?:进口)?关税(?:税款)?(?:已|达|近|超过|超|约)?[\d,.，]+(?:\.\d+)?[亿万千百]?元")
    record_types=(("安全生产标准化","安全生产标准化定级"),("海关高级认证","海关高级认证（AEO）"),
                  ("AEO","海关高级认证（AEO）"),("生产许可证","生产许可"),("环评","项目环评"),("环境影响","项目环评"))
    scope="这份原文说明该企业的历史情况。本票仍需核对生产主体、料件和成品备案范围、加工增值及申报确认。"
    records={};metadata={}
    for page in pages:
        if not page.get("official"):continue
        body=page["body"];title=page["title"]
        aliases={m[1] for m in permitted_alias.finditer(body)}
        if query_name!=name and query_name not in aliases:continue
        table=regulator_record(page,name,product,result["subject"].get("spec"))
        if table:
            kind,quote,headline,reason,details=table
            if kind=="product_inspection" and details.get("modelMatch") is False:
                kind="product_inspection_alternative"
            if kind not in records:
                records[kind]=(page,quote,headline,reason)
                metadata[kind]=details
        if product and not NON_FINAL.search(title) and "product_activity" not in records:
            for m in re.finditer(r"(?:^|(?<=[。\n；]))[“”「」 ]?[^。\n；]{0,180}[。\n；]|(?:^|(?<=[。\n；]))[^。\n；]{1,180}$",body):
                sentence=m[0].strip()
                subject=next((key for key in [name,*sorted(aliases,key=len,reverse=True)] if key in sentence),None)
                if not subject or product not in sentence:continue
                claim=sentence[sentence.index(subject):]
                if product not in claim or competing.search(claim.replace(name,"")) or conditional.search(claim[:claim.index(product)]):continue
                actions=list(re.finditer(r"研发|生产|加工|制造|推出|主营",claim[:claim.index(product)]))
                if not actions or claim.index(product)-actions[-1].end()>42:continue
                verb=actions[-1][0]
                records["product_activity"]=(page,sentence,"官方原文记载"+name+verb+product,
                    "原文可供核对该企业的产品。本票用料、生产企业、加工地点及备案范围仍须核实。")
                break
        for match in re.finditer(re.escape(name),body):
            start=match.start()
            if re.search(r"(?:公司|合作社|企业)\s*[、及与和]\s*$",body[max(0,start-24):start]):
                continue
            # Bound attribution to the named sentence and the immediately following sentence.
            # A later sentence about a subsidiary or a second company belongs to that company.
            first_end=re.search(r"[。！？\n]",body[match.end():match.end()+350])
            end=match.end()+first_end.end() if first_end else min(len(body),start+300)
            quote=body[start:end].strip()
            candidates=[quote]
            following=re.match(r"\s*[^。！？\n]{1,250}[。！？]?",body[end:])
            if following:
                nxt=following[0].strip()
                if re.search(r"^(?:[“”\"]|[0-9年月日，、\s]|今年|去年|当日|当年|随后|从|开始)*?(?:该公司|该企业|该厂|本公司|该企业的)",nxt) or any(a in nxt for a in aliases):
                    candidates.append(body[start:end+following.end()].strip())
            for excerpt in candidates:
                if len(excerpt)>445 or competing.search(excerpt.replace(name,"")):continue
                sentence=excerpt[len(quote):].strip() or excerpt
                if conditional.search(sentence) or NON_FINAL.search(title):continue
                kind=""
                if concession.search(sentence) and shipped.search(sentence) and actual.search(sentence):
                    kind="past_shipment"
                elif concession.search(title+"。"+excerpt) and admission.search(sentence):
                    kind="past_admission"
                if kind and kind not in records:
                    records[kind]=(page,excerpt,("官方报道记载"+name+"有过加工增值内销享惠业务" if kind=="past_shipment"
                                                else "官方报道记载"+name+"曾取得加工增值享惠主体资格"),scope)
                saved=cumulative.search(sentence)
                area_total=bool(saved and re.search(r"(?:全省|全市|全县|全区|全行业|园区|省内企业|本行业|本地区|该集团|\d+家企业|集团合计)[^。；]{0,60}$",sentence[:saved.start()]))
                if saved and not area_total and concession.search(sentence) and "past_benefit" not in records:
                    goods=re.search(r"(?:其主要产品|该企业主要产品|该公司主要产品|其主营产品)([^，。；：、\n]{2,36}?)(?=的?主要原料|所用原料|所需原料|，|。)",sentence)
                    history_product=goods[1] if goods else None
                    metadata["past_benefit"]={"product":history_product} if history_product else {}
                    note=f"。报道提到的产品为{history_product}" if history_product else ""
                    records["past_benefit"]=(page,excerpt,f"官方报道记载{name}曾享受加工增值优惠，{saved[0]}"+note,
                        "金额是企业历史累计减免额。本票的产品、料件、备案范围、加工增值率与申报回执均须独立核对。")
            if "other_record" not in records:
                classification=next((label for marker,label in record_types if marker in title and name in title),None)
                if classification:
                    records["other_record"]=(page,title if title in body else quote,
                        name+"列入"+classification+"公示或报道","已定位列名企业的公开文件。具体办理阶段见原文，本票加工增值备案和申报情况另核。")
        if name in body and not NON_FINAL.search(title):
            # AEO is a general customs credit qualification with its own scope.
            ae=re.search(re.escape(name)+r"[^。；!！\n]{0,38}?(?:通过|取得|获得|获评|获颁|拿下)(?:了)?[^。；!！\n]{0,12}(?:AEO(?:高级)?认证|海关高级认证)",body,re.I)
            if ae and not competing.search(ae[0].replace(name,"")) and not conditional.search(ae[0]) and "credit_qualification" not in records:
                records["credit_qualification"]=(page,ae[0],name+"有海关高级认证（AEO）的公开报道","这是海关信用资质。本票加工增值备案及申报须分别查验。")
            if "export_qualification" not in records and re.search(r"RCEP|区域全面经济伙伴关系协定",title+"。"+body[:4000],re.I):
                exporter=re.search(re.escape(name)+r"[^。；!！\n]{0,75}?(?:是|成为|认定为|获批为)[^。；!！\n]{0,40}?经核准出口商",body)
                if exporter and not competing.search(exporter[0].replace(name,"")) and not conditional.search(exporter[0]):
                    records["export_qualification"]=(page,exporter[0],name+"有协定项下经核准出口商记录",
                         "这项资格用于出口时出具原产地声明。本票从海南进入内地，须另核加工增值备案与申报。")
    findings=[]
    for kind in ("past_shipment","past_benefit","past_admission","product_registration","product_inspection","product_inspection_alternative","product_activity","export_qualification","credit_qualification","other_record"):
        if kind not in records:continue
        page,quote,headline,scope=records[kind]
        sid=reference(result,"H",page["title"],page["url"],quote,scope=scope,freshness="live",
                      checkedAt=result["checkedAt"],level="本次定位企业公开原文",excerptType="quote",publicEntity=name)
        public_kind="product_inspection" if kind=="product_inspection_alternative" else kind
        findings.append(dict(kind=public_kind,entity=name,headline=headline,scope=scope,sourceIds=[sid],freshness="live",**metadata.get(kind,{})))
    return findings


def public_product_records(result,pages):
    """Only attribute a product to a legal entity when both occur in one record."""
    subject=result["subject"]
    entity=subject.get("company","");product=subject.get("product","")
    if not entity or not product:return []
    named=named_candidates(result)
    seeds=[s for s in result["sources"] if s.get("recordType") and s.get("publicEntity") in named]
    findings=[];live_urls={p["url"] for p in pages}
    for page in pages:
        if not page.get("official") or NON_FINAL.search(page["title"]):continue
        # Column roles in regulatory tables can differ, even for adjacent names.
        # The typed findings above own the entire table, including unmatched rows.
        if re.search(r"质量监督抽查|产品质量抽查|产品抽检|监督抽检|医疗器械",page["title"]) and any(public_table_rows(page["body"])):
            continue
        kind=next((k for regex,k in [(r"食品安全企业标准|食品企业标准","食品企业标准备案"),(r"抽检|质量监督抽查","产品抽检公示"),
                                    (r"生产许可","生产许可公示"),(r"推荐目录|产品目录","产品目录")] if re.search(regex,page["title"])),None)
        if not kind:continue
        names=list(named)
        if not LEGAL_SUFFIX.search(entity):
            for match in re.finditer(r"(?:^|[\s|｜])([\u3400-\u9fff·（）()]{2,46}?(?:有限公司|有限责任公司|股份公司|合作社))(?=[\s|｜])",page["body"]):
                candidate=match[1]
                if entity in candidate and candidate not in names:names.append(candidate)
        for name in names:
            # General records accept the order's literal product. Alternate public names
            # require the same named entity and the same curated official document.
            labels=[s["publicProduct"] for s in seeds if s["publicEntity"]==name and s["url"]==page["url"]]+[product]
            for label in dict.fromkeys(labels):
                product_pattern=r"\s*".join(re.escape(t) for t in label.split())
                sep=r"[ \t\r\n|｜:：、，,·]*(?:(?:生产的|生产|的)[ \t]*)?"
                match=re.search(r"(?<![\u3400-\u9fffA-Za-z0-9])"+re.escape(name)+sep+product_pattern+r"(?![\u3400-\u9fffA-Za-z0-9])",page["body"])
                if not match:continue
                quote=match[0];scope="公开记录对应列名企业与该产品。实际生产主体和本票海关备案范围须分别核对。"
                sid=reference(result,"P",page["title"],page["url"],quote,scope=scope,freshness="live",
                              checkedAt=result["checkedAt"],level="本次核到企业产品记录",excerptType="quote")
                findings.append({"headline":kind+"列有"+name+"的"+label,"sourceIds":[sid],"scope":scope,
                                 "entity":name,"product":label,"freshness":"live"})
                break
    for seed in seeds:
        if seed["url"] in live_urls or seed.get("freshness") in ("conflict","stale"):continue
        findings.append({"headline":"历史"+seed["recordType"]+"记录列有"+seed["publicEntity"]+"的"+seed["publicProduct"],
                         "sourceIds":[seed["id"]],"scope":"本次未复现官网正文，显示已存档的具体记录。另核本票海关备案。",
                         "entity":seed["publicEntity"],"product":seed["publicProduct"],"freshness":"archived"})
    return findings[:4]


def filing_record(pages,named):
    filing_pages=official_docs(pages,"filing",re.compile("备案"))
    for p in filing_pages:
        if "加工增值" not in p["title"]+p["body"]:continue
        for name in named:
            for sentence in re.split(r"[。；;\n]",p["body"]):
                if name not in sentence or EXCLUDE_FACT.search(sentence) or re.search("拟备案|申请备案|征求意见|核查说明",p["title"]+sentence):continue
                near=sentence.strip()
                if len(near)>350 or LEGAL_SUFFIX.search(near.replace(name,"")) or re.search("旗下|子公司|母公司|供应商|如果|预计|计划|尚未|未曾|未能|未通过|未获|未完成|未办理|没有|不得|未予|不予|未列入|未纳入|不具备|不符合|撤销|取消|注销|撤回|培训|辅导|预审|筹备|草案|拟申报|申请材料|准备材料|备案材料",near):continue
                named_only=bool(re.fullmatch(r"[\s\d、.．|｜）)]*"+re.escape(name)+r"[\s|｜]*",near))
                listed=named_only and "加工增值" in p["title"] and re.search("备案企业.{0,5}名单|名单.{0,4}备案",p["title"])
                approved="加工增值" in near and re.search(re.escape(name)+r"[^，,、]{0,24}(?:通过|完成|纳入|列入|获准|已办理)[^，,、]{0,20}备案(?:企业名单|企业名录|手续|登记)?(?=$|[，,。；;\s）)])",near)
                if not listed and not approved:continue
                return name,p,near
    return None


def enrich(result,fields,plan,pages,evidence_db=None):
    result["researchRevision"]="1.6.2"
    when=date_for(fields);locations=geography(fields,plan);roles=economic_goods(result,plan)
    industry,codes=catalog_matches(result,fields,plan,evidence_db,when)
    result["originEvidence"]=locations
    coverage=result["trace"].get("coverage",{})
    rows={r["path"]:r for r in result["assessments"]}
    primary=result["subject"].get("product") or "拟产成品"
    imports="、".join(dict.fromkeys(v["goods"] for v in roles.values() if v["role"]=="import")) or "拟进口料件"
    entity=next((r["name"] for r in result["companyCandidates"]),result["subject"].get("company") or "实际生产主体")
    facts=public_product_records(result,pages)
    history=public_entity_records(result,pages)
    result["publicFindings"]=history+list(facts)
    fact=facts[0] if facts else None
    current_facts=[f for f in facts if f["freshness"]=="live"]
    if current_facts:
        result["mode"]="live"
        extra=len({sid for f in current_facts for sid in f["sourceIds"]})
        result["trace"]["liveCitations"]+=extra
        result["trace"]["citations"]+=extra
        status=result.setdefault("evidenceStatus",{})
        if status.get("state")!="conflict":
            status.update(state="mixed" if any(s.get("freshness")!="live" for s in result["sources"]) else "live",
                          liveCheckedAt=result["checkedAt"],items=len(result["sources"]),
                          message="本次已从主管部门正文定位到企业及产品记录。查看每条记录的名称、范围和核查时间。")
    company=result["subject"].get("company")
    if company:
        status=result["evidenceStatus"]
        matched={sid for c in result["companyCandidates"] for sid in c.get("sourceIds",[])}
        matched.update(sid for f in history+current_facts for sid in f["sourceIds"])
        status["companyLiveItems"]=sum(src["id"] in matched and src.get("freshness")=="live" for src in result["sources"])
        status["companyItems"]=sum(src["id"] in matched for src in result["sources"])
        candidates={c["name"] for c in result["companyCandidates"] if c.get("sourceIds")}
        status["companyMessage"]=((history or current_facts)[0]["headline"]+"。"+(
                                  "本票能否享惠，仍需核对备案、工序及本票申报。" if history and history[0]["kind"].startswith("past_") else "本票享惠情况仍需单独查验。")
                                  if history or current_facts else
                                  "该称谓有多个企业候选，请核对本票生产企业全称后重查。" if len(candidates)>1 else
                                  "已定位与该企业名称对应的公开文件，仍需核对具体业务范围。" if status["companyLiveItems"] else
                                  "本次未取得与“"+company+"”对应的企业原文。可补登记全称后重查，或由本票生产主体确认。")
        if not status["companyLiveItems"] and status.get("state") not in ("conflict","unavailable"):
            status["message"]=status["companyMessage"]
    proc=rows["checks.process"]
    def give(path,kind,headline,reason,question,consequence,*,scope="",ids=(),scenario=None,topic=None,priority=2,choices=None):
        row=rows[path];cov=coverage.get(topic or "",{})
        labels=choices or [{"value":v["value"],"label":v["label"]} for v in row["options"]]
        # More specific explicit order statements outrank planning assumptions throughout.
        contradicted=bool(row.get("scopeEvidence",{}).get("scopeMatch") and row.get("provenance")=="user" and row.get("suggestedValue") in ("clear","excluded"))
        if contradicted:
            kind="public_hit";headline="公告适用范围与本批自述冲突";reason+=" 用户所述排除与这份公告需对照，关税暂按有风险处理。"
            scenario=None;priority=1
        elif row.get("quote") and row.get("provenance")=="user":
            kind="declared";headline="按本单所述："+row["quote"][:58]
            reason=row["reason"];scenario=row.get("suggestedValue")
        if row.get("level")=="conflict" and not row.get("provenance") and row.get("suggestedValue")=="unknown":
            kind="order_choice";headline="本单描述存在两种相反情况";reason=row["reason"];scenario=None
        source_ids=list(dict.fromkeys([*ids,*row.get("sourceIds",[])]))
        row["sourceIds"]=source_ids
        row["guidance"]={"kind":kind,"headline":headline,"reason":reason,"question":question,"choices":labels,
                         "consequence":consequence,"scope":scope,"priority":priority,"scenarioValue":scenario,"sourceIds":source_ids,
                         "queries":cov.get("queries",[]),"checkedAt":result["checkedAt"] if cov.get("searches") else None,
                         "businessDate":when,"assumedDate":not bool(fields.get("businessDate"))}
    if industry and industry[0]["freshness"]!="changed" and when>="2024-03-01":
        item=industry[0];line=("2025年版外资目录" if foreign_company(fields) else "2024年本")+str(item["item"])+"「"+item["label"]+"」"
        give("checks.enterprise","inference",primary+"可优先比对"+str(item["item"]),line+"与“"+str(item.get("matchedTerm") or primary)+"”相关。核对"+entity+"的登记地、法人资格、投资性质、实际生产项目和本条限制。",
             "生产主体属于适用目录的海南独立法人，实际项目落在该条范围吗？","符合时可继续判断备案、加工及本票增值率。",ids=item["sourceIds"],scenario="yes",topic="enterprise",scope=("本版官方附件的当期摘要已核。" if item["freshness"]=="verified" else "当前使用已收录的目录版本，需查业务日的修订。")+"目录匹配是项目方向，企业资质须由业务资料确认。")
    else:
        foreign=foreign_company(fields)
        foreign_url="https://zfxxgk.ndrc.gov.cn/web/iteminfo.jsp?id=20578"
        ids=[reference(result,"I","鼓励外商投资产业目录（2025年版）",foreign_url,"海南省章节须按实际生产项目核对。",
                       scope="2026年2月1日起施行。业务日期较早时核对应期版本。",freshness="archived",checkedAt=None,level="官方目录入口",excerptType="summary")] if foreign else []
        give("checks.enterprise","order_choice",("按外商投资目录核对"+primary if foreign else "先核"+entity+"的实际生产项目"),
             ("自述为外资企业，需使用业务日适用的鼓励外商投资目录核对本项目。" if foreign else "可按"+primary+"的实际生产项目查鼓励目录。仅凭企业名称和产品类别无法锁定适用条目。"),
             "实际生产企业能对应哪一项鼓励类项目？","按项目符合/不符两种情景比较结果。",topic="enterprise",ids=ids)
    if fact:
        enterprise=rows["checks.enterprise"]
        guidance=enterprise["guidance"]
        guidance["reason"]+=" "+fact["headline"]+"。"+fact["scope"]
        enterprise["sourceIds"]=guidance["sourceIds"]=list(dict.fromkeys(guidance["sourceIds"]+fact["sourceIds"]))
    filing_hit=None
    named=list(dict.fromkeys([*named_candidates(result),*(f["entity"] for f in current_facts)]))
    record=filing_record(pages,named)
    if record:
        name,p,near=record
        sid=reference(result,"F",p["title"],p["url"],near,scope="公开名单列名；还需核对实际料件、成品及工艺。",
                      freshness="live",checkedAt=result["checkedAt"],level="本次读取备案公示",excerptType="quote")
        filing_hit=(name,sid)
    filing_reason="用现有备案清单核对"+entity+"、"+imports+"、"+primary+"以及本批工艺。"
    filing_coverage=coverage.get("filing",{})
    search_status=("已回查海关备案公示线索，读取"+str(len(filing_coverage.get("documents",[])))+"份官方正文。" if filing_coverage.get("documents") else
                   "已提交针对企业的备案检索，本轮未取得相符的官方正文。" if filing_coverage.get("searches") else "本轮未完成海关备案在线检索。")
    filing_title=("公示列有"+filing_hit[0]+"，还差核对本产品范围" if filing_hit else
                  "已有企业历史享惠记录，请核本票是否覆盖" if any(f["kind"].startswith("past_") for f in history) else
                  fact["headline"]+"；本票海关备案另核" if fact else "报价先按尚未取得本票备案材料处理")
    give("checks.filing","public_hit" if filing_hit else "order_choice",filing_title,
         filing_reason+("公开正文列名不代表所有产品已覆盖。" if filing_hit else search_status+"当前缺少这组主体、料件、成品和工艺的有效备案凭据。预算先留足关税。"),
         "本单的主体、料件、成品和实际工艺是否都在有效备案范围？","覆盖才可继续测算；未覆盖时先核对能否新增或变更备案。",topic="filing",ids=[filing_hit[1]] if filing_hit else history[0]["sourceIds"] if history else fact["sourceIds"] if fact else [],priority=1,
         choices=[{"value":"yes","label":"清单覆盖这笔业务"},{"value":"no","label":"尚未备案或仅覆盖部分"},{"value":"unknown","label":"请报关同事查备案清单"}])
    if filing_hit:
        result["publicFindings"].append({"headline":"加工增值备案公示列名"+filing_hit[0],"sourceIds":[filing_hit[1]],
                                         "scope":"公开文件列名主体。本票进口料件、成品和工艺还须与实际备案范围对应。"})
    steps="、".join(r["name"] for r in result["processes"][:3])
    step_ids=list(dict.fromkeys(sid for r in result["processes"][:3] for sid in r.get("sourceIds",[])))
    public_names=named
    public_goods=[primary,*[f["product"] for f in facts]]
    for step in result["processes"][:3]:
        for src in result["sources"]:
            if src["id"] not in step.get("sourceIds",[]) or src.get("freshness")!="live" or src.get("excerptType")!="quote":continue
            for sentence in re.split(r"[。；;\n]",src["detail"]):
                if len(sentence)<=200 and step["name"] in sentence and any(n in sentence for n in public_names) and any(p in sentence for p in public_goods):
                    result["publicFindings"].append({"headline":"项目资料记载："+sentence.strip(),"sourceIds":[src["id"]],
                                                     "scope":"公开文件所述工序；本批是否实际实施，请对照生产工单核实。"})
                    break
            else:continue
            break
    bare_assembly=bool(re.fullmatch(r"(?:组装|装配)"+re.escape(primary),result.get("tradeIntent",{}).get("processQuote","")))
    process_headline=("已说明组装，海南实际加工深度影响能否享惠" if bare_assembly else "按"+steps+"试算实质加工" if steps else "核对从"+imports+"变为"+primary+"的关键工序")
    give("checks.process","inference" if steps and not bare_assembly else "order_choice",process_headline,
         proc["reason"],"海南工厂确实完成了使产品成形或性质改变的关键工序吗？","仅换包装等微小处理时，即使增值率达标也不享本项优惠。",
         scenario=proc.get("suggestedValue"),priority=2,ids=step_ids,topic="process")
    reg=rows["checks.importRegime"]
    give("checks.importRegime","order_choice","拟进口报价先试保税加工，再对照已完税路线","以"+imports+"计划在海南加工后销内地为前提，建议先建保税料件工作情景，再比较普通已完税进口成本。保税监管须实际获准，若报关单显示已完税，则本项政策没有可再减免的已缴关税。",
         "这批进口料件的原报关单显示哪种监管方式？","按保税、零关税或已完税分别计算，混用时逐行核对。",scenario=reg.get("suggestedValue") or ("bonded" if imports!="拟进口料件" and not re.search("不做保税|未按保税|不按保税|不是保税|不走保税|不符合保税|未获准保税",fields["scenario"]+fields["spec"]) else None),priority=1,
         choices=[{"value":"bonded","label":"保税进口"},{"value":"zero","label":"零关税进口"},{"value":"paid","label":"已缴清进口税"},{"value":"mixedUnknown","label":"混用不同监管方式"},{"value":"unknown","label":"请报关同事看原单"}])
    for key,(name,how,proof,pattern) in MEASURES.items():
        path="measures."+key;cov=coverage.get(key,{})
        docs=official_docs(pages,key,MEASURE_PATTERNS[key])
        decision=notice_match(result,key,docs,roles,locations,when)
        if decision:
            rr=rows[path]
            rr["scopeEvidence"]={"scopeMatch":decision["scopeMatch"],"goods":decision["goods"],"origin":decision["origin"],
                                 "effectiveFrom":decision["start"],"effectiveTo":decision["end"],"businessDate":when,
                                 "sourceIds":decision["sourceIds"],"sourceDigest":decision["sourceDigest"],"digestScope":"fetched-text",
                                 "title":decision["title"],"reason":decision["reason"],"url":decision["url"]}
            if not rr.get("provenance"):
                # One search notice describes a specific scope; the actual declaration remains independent.
                rr["suggestedValue"]="applies" if decision["scopeMatch"] else None
            give(path,"public_hit",decision["headline"],decision["reason"],decision["question"],"若核实在有效措施范围，先按应税路线报价。",scope="本次官方公告；检查后续变更和实际产品范围。",
                 ids=decision["sourceIds"],scenario="applies" if decision["scopeMatch"] else None,topic=key,priority=1)
            continue
        if rows[path].get("provenance")!="user" and rows[path].get("suggestedValue")=="applies":
            # A named product in a notice does not establish that this batch has the affected origin.
            rows[path]["suggestedValue"]=None
        if key=="quota" and codes:
            current=[c for c in codes if c["quotaStatus"] in ("listed","unlisted")]
            listed=[c for c in current if c["quotaStatus"]=="listed"]
            checked=[c for c in current if c["role"]!="possible"]
            if listed or checked:
                items=listed or checked
                qsrc=items[0].get("quotaSource")
                evidence=[reference(result,"Q","财政部年度关税配额表",qsrc,"依据本版附件比对所列候选号列。",
                           scope="本批实际品名和归类仍须核对。",freshness="live",checkedAt=items[0].get("quotaCheckedAt"),level="已核官方配额附件",excerptType="summary")] if qsrc else []
                scoped=next((c for c in listed if c.get("quotaScopeCodes")),None)
                if scoped and evidence:
                    import policy_sync
                    ed=str(scoped["edition"]);desc=scoped["goods"]+"的"+scoped["quotaEvidenceBasis"]+" "+scoped["quotaScopeCodes"]+"列入"+ed+"年度关税配额表。核对本票实际归类、货物范围及后续变更。"
                    rows[path]["scopeEvidence"]={"scopeMatch":True,"goods":scoped["goods"],"origin":"","effectiveFrom":ed+"-01-01",
                              "effectiveTo":ed+"-12-31","businessDate":when,"sourceIds":evidence,"sourceDigest":policy_sync.QUOTA_HASH,
                              "digestScope":"official-pdf","title":"财政部"+ed+"年度关税配额表","reason":desc,"url":qsrc}
                    if rows[path].get("provenance")!="user":rows[path]["suggestedValue"]="applies"
                summary="；".join(dict.fromkeys(c["goods"]+" "+c["code"]+(" 列入" if c["quotaStatus"]=="listed" else " 未列") for c in items[:5]))
                give(path,"public_hit" if listed else "scoped_no_match",(scoped["goods"]+"的已述品项命中年度配额表" if scoped else "候选号列有配额项："+listed[0]["goods"] if listed else "已查的候选号列未列入年度配额表"),
                     summary+"。先确定实际形态和原料来源，再判断这笔货。候选配料只有实际进口、用于本单时才进入料件排查。",
                     "是否实际进口上述配额品项，或成品归入列明税号？","列入时须按政策排除条件进一步核对；未列只说明这份附表。",scope="2026年度配额表；仅限所列候选号列。",ids=[*evidence,*[sid for c in items[:5] for sid in c["sourceIds"]]],topic=key,priority=1 if listed else 3,scenario="applies" if scoped else None)
                continue
            elif codes:
                first=next((c for c in codes if c["role"]=="import"),codes[0])
                give(path,"uncovered","已有候选号列 "+str(first["code"])+"，当期配额附件尚待核对",
                     first["goods"]+"可按「"+first["label"]+"」核定实际形态。"+str(first["quotaAnswer"] or "当期附件未完成核查，暂保留配额风险。"),
                     "实际货品与这个候选税号的品名和规格是否一致？","确认归类后按业务日期重查配额表。",scope="仅限上述候选号列。",ids=first["sourceIds"],topic=key)
                continue
        targets=imports+"及"+primary
        if docs:
            headline="查阅"+str(len(docs))+"份相关官方页面，未定位本票适用条款"
            basis="本轮以"+targets+"检索"+name+"，已读取："+docs[0]["title"]+"。检索范围内尚未建立商品、原产地和业务日期同时适用的依据。"
            ids=[reference(result,"D",p["title"],p["url"],p["title"],scope="本轮查阅页面；只记录查询覆盖。",freshness="live",
                           checkedAt=result["checkedAt"],level="本次核查范围",excerptType="summary") for p in docs[:2]]
        else:
            headline=("先核原产国及生产商" if key=="remedy" else "先核原产国与申报日" if key in ("suspension","additional") else "先选料件和成品号列")
            basis=("已提交"+str(cov["searches"])+"项针对"+targets+"的查询，未取得直接对应本项的官方正文。" if cov.get("searches") else "本次没有可用的"+name+"在线核查。")+" "+how;ids=[]
        strategy={"remedy":"原产国或生产商未定时，报价先留出贸易救济税风险；锁定供货商后再报净节税额。",
                  "additional":"先保留可能的加征关税成本；落实原产国、业务日及适用排除文件后再调整报价。",
                  "suspension":"暂按未取得减让优惠的价格比较，核实原产国与实施期后再给出优惠报价。",
                  "quota":"先按可能有配额约束报价，确定具体进口品项和成品形态再查相应号列。"}[key]
        basis+=" "+strategy
        question=("本批原产于哪个国家，实际生产商是谁？" if key=="remedy" else "本票能否匹配适用国家、税号和实施日期？" if key!="quota" else "料件与成品的规格和税号是否已由归类人员确认？")
        if locations: basis+=" 用户提及"+"、".join(x["place"]+("（自述原产地）" if x["meaning"]=="origin" else "（启运或采购地）") for x in locations)+"。"
        give(path,"scoped_no_match" if docs else "uncovered",headline,basis,question,"仅在核实适用范围后选择“涉及”或“已排除”。",
             scope="；".join(p["title"] for p in docs[:2]) or "未取得对应来源",ids=ids,topic=key,priority=2 if key=="remedy" else 3)
    found=[rows["measures."+k]["label"] for k in MEASURES if rows["measures."+k]["guidance"]["kind"]=="public_hit" or rows["measures."+k].get("suggestedValue")=="applies"]
    quota=rows["measures.quota"]["guidance"]
    exclusion_title=("优先复核："+ "、".join(found) if found else
                     "已查候选号列未列配额表；另三类按原产地、公告期排查" if quota["kind"]=="scoped_no_match" and quota["headline"]=="已查的候选号列未列入年度配额表" else
                     "按料件和成品逐项比对四类措施")
    refs=list(dict.fromkeys(i for k in MEASURES for i in rows["measures."+k]["guidance"]["sourceIds"] if i!=RULE_ID))
    give("checks.exclusions","inference" if found else "order_choice",exclusion_title,
         ("本票出现措施线索。先处理对应原产地、税号及实施范围。" if found else "已将"+imports+"与"+primary+"分开排查。任何一个措施有适用风险，均应在报价中保留相应税费。"),
         "四项是否已按本批逐项核完？","任何一项命中或尚不确定都影响正式免税判断。",priority=1 if found else 3,ids=refs)
    give("receipt","order_choice","报价可先测算，确认编号在申报后录入","办理结果来自这批货的海关回执，公开信息可支持报价阶段分析。",
         "现在处于询价、已申报，还是已取得本批确认编号？","在未取得对应回执前，结果作为条件报价。",priority=3)
    return result

