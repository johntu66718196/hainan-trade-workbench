"""Recorded public product references for resolving a business name to review candidates."""
import json
import re
from pathlib import Path

_CATALOG = json.loads(Path(__file__).with_name("draft_references.json").read_text("utf-8"))


def compact(value):
    return re.sub(r"[\s·（）()]", "", str(value or "")).casefold()


def production_example(product):
    return next((item for item in _CATALOG.get("productionExamples", [])
                 if compact(product) in (compact(name) for name in item["productNames"])), None)


def lookup(company="", product="", scenario=""):
    """Return product-linked sources only for named businesses, preserving the source's scope."""
    subject, goods, narrative = map(compact, (company, product, scenario))
    matches = []
    for ref in _CATALOG["records"]:
        names = tuple(map(compact, [ref["name"], *ref["aliases"]]))
        if subject:
            if subject not in names:
                continue
        elif not any(name in narrative for name in names):
            continue
        elif any(prefix + name in narrative for name in names for prefix in ("不是", "并非", "类似", "对比", "参照")):
            continue
        # A product-specific inspection cannot substantiate a different product from the same group.
        if goods and not any(compact(term) in goods for term in ref["productTerms"]):
            continue
        if goods and re.search(r"包装机|生产线|灌装线|设备|机械|包装箱|包装盒|包装袋|包装材料|模具|标签|软件",goods) and goods not in set(map(compact,ref["productTerms"])):
            continue
        item = {field: ref[field] for field in ("id", "name", "product", "detail", "title", "url")}
        if ref.get("sourceType"):
            # Registry aliases identify documents to read, never a customs filing or order outcome.
            if goods and goods not in set(map(compact,ref["productTerms"]))|{compact(ref["product"])}:
                continue
            item["sourceType"]=ref["sourceType"]
        item.update(checkedAt=_CATALOG["checkedAt"], level="官方原文", scope="产品与主体线索")
        matches.append(item)
    return matches

RULE_ID="R-158"
RULE_URL="https://www.mofcom.gov.cn/zcfb/zgdwjjmywg/art/2026/art_5f02e313bdac4d45aca1e8358d46a98b.html"
MEASURES={
    "quota":("关税配额","对照适用年度关税配额商品目录和具体税目；区分进口料件与加工成品。","适用年度关税配额商品目录及本单税号",r"关税配额"),
    "remedy":("贸易救济","核对反倾销、反补贴或保障措施的产品描述、原产国、厂商和实施期限。","贸易救济公告、生产商和原产地证明",r"反倾销|反补贴|保障措施|贸易救济"),
    "suspension":("中止关税减让义务","按原产地、税号及申报日查针对相应货物的中止减让清单。","关税税则委员会公告、附件税号及生效期",r"中止.{0,5}(?:减让|义务)"),
    "additional":("加征或报复性关税","核对各项加征范围；主张全部获排除时须逐项匹配有效排除依据。","有效加征清单、对应排除批准范围和期限",r"加征|报复性关税"),
}

UNCERTAIN=re.compile(r"[？?]|假设|假如|如果|若是|倘若|是否|能否|可否|会不会|怎么判断|尚不清楚|暂未确定|不确定|未确认|不能排除|无法排除|尚待|待核|待查|待确认|可能|据说|听说|例如|举例|上批|上票|其他企业|之前的")
NEGATED=re.compile(r"并非|不仅|不只是|不止|不是|并未|没有|未曾|还没|未(?:采用|使用|办理|申请|按|进行|做|走|执行|取得)|不(?:做|用|按|走|采|属|含|适用|涉及|采取)")
PARTIAL=re.compile(r"混用|混合|部分|有些|有[的一](?:批|些)?|一部分|其中[一部]|其余|另[一有]")
REGIMES={"paid":r"已完税|已缴清(?:全部)?进口税","bonded":r"保税进口|保税料件|保税原料|按保税","zero":r"按零关税|零关税(?:进口|料件|原料)"}

def declarative(text):
    """Keep the whole clause so a clipped model quote cannot drop its negation."""
    for sentence in re.split(r"[。；;\n！!]",text):
        hypothetical=False
        for piece in re.split(r"[，,]|而是|但是|但(?=本|实际|已|涉及|适用)",sentence):
            clause=piece.strip()
            if re.match(r"本批实际|本票实际|实际上|经核实",clause):hypothetical=False
            if re.search(r"如果|假如|假设|举例|例如",clause):hypothetical=True
            if clause and not hypothetical and not UNCERTAIN.search(clause):yield clause


# Article 11(2) lists these treatments. Require exclusivity and preserve the
# scope of the user's statement; a word such as "切割" on its own is insufficient.
MINOR_TREATMENT = (r"(?:简单切割|简单研磨|粘贴标签|贴标(?:签)?|更换包装|换包装|组合包装|"
                   r"分拆|削尖|去壳|掺混|掺水|稀释)")
MINOR_ONLY = re.compile(r"(?:仅仅|只有|只有做|只|仅)(?:是|在海南)?(?:有|做|进行|经过|负责|需)?"
                        + MINOR_TREATMENT + r"(?:(?:、|和|及|并|再)" + MINOR_TREATMENT + r")*"
                        r"(?=(?:等)?(?:微小处理|处理|工序|加工)?(?:后|，|。|；|$|再(?:卖|销|发货|内销)|就(?:卖|销|发货)))")
MORE_WORK = re.compile(r"焊接|钻孔|铣削|组装|装配|锻造|冲压|压榨|铸造|烘焙|热处理|杀菌|其他工序|其他加工|还(?:做|要|有|会|将)|还有|同时(?:做|进行)")


def minor_only_claim(text):
    for clause in declarative(text):
        match=MINOR_ONLY.search(clause)
        if not match or NEGATED.search(clause) or "除了" in clause or "不光" in clause:continue
        before=clause[:match.start()]
        if re.search(r"原先|原来|供应商|对方|其他厂|另[一有]家|别人|他[们厂]|别的(?:企业|工厂)|上游",before):continue
        if re.search(r"(?:在|由|位于)(?!海南|岛内|本厂|厂内|车间|本地)[\u3400-\u9fff]{2,12}$|境外|海外|内地|大陆",before) and "海南" not in before:continue
        # Additional, alternative or unknown production stages prevent an
        # exclusive claim even if the wording about one operation was precise.
        if MORE_WORK.search(text.replace(clause,"",1)) or MORE_WORK.search(before) or MORE_WORK.search(clause[match.end():]):continue
        if re.search(r"或者|还是|要么|可能还|另有|未确定|不清楚",text):continue
        return clause
    return ""

def self_assessments(text):
    groups=list(declarative(text));claims={}
    def record(path,value,clause):
        claims.setdefault(path,{}).setdefault(value,[]).append(clause)
    regimes={}
    only=minor_only_claim(text)
    if only:record("checks.process","no",only)
    for clause in groups:
        if not NEGATED.search(clause):
            for value,pattern in REGIMES.items():
                if re.search(pattern,clause):regimes.setdefault(value,clause)
        double=bool(re.search(r"(?:并非|不是|不能说|没有证据表明).{0,10}(?:不|未|无|没有)",clause))
        if double:continue
        if re.search(r"(?:不具备|没有|不具有|非)(?:独立)?法人资格|未在海南(?:注册|登记)|(?:非|不属于|未列入|不在).{0,5}鼓励类(?:项目|产业|目录)",clause):
            record("checks.enterprise","no",clause)
        if re.search(r"(?:未|无|没有|还没)(?:办理|办好|完成|取得|通过)?(?:本批|企业|料件|工艺|产品|及|和|、|的){0,12}备案|备案(?:还没|未|尚未)(?:完成|通过|办理)",clause):
            record("checks.filing","no",clause)
        elif not NEGATED.search(clause) and "备案" in clause and all(x in clause for x in ("企业","料件","工艺")) and ("产品" in clause or "成品" in clause) and re.search(r"已完成|办妥|均已|全部已|已办",clause):
            record("checks.filing","yes",clause)
        for key,(_,_,_,pattern) in MEASURES.items():
            for part in re.split(r"但|而(?=实)|且(?=(?:本批)?(?:适用|涉及|未|不))",clause):
                match=re.search(pattern,part)
                if not match:continue
                before,after=part[:match.start()],part[match.end():]
                negative=r"不适用|不涉及|没有涉及|未涉及|不属于|不受|未命中|不征收|未实施|已终止|已取消"
                if re.search("(?:"+negative+r")(?:(?:本批|本票|任何|这项|该项|目前|上述|相关|的)\s*)*$",before) or re.match(r"(?:税|措施|管理|义务)?(?:本批|均|已确认|明确)?(?:"+negative+")",after):
                    record("measures."+key,"clear",clause)
                elif re.search(r"适用|涉及|命中|属于|征收|实行|实施|已列入|受到|受限于",part) and not NEGATED.search(part):
                    record("measures."+key,"applies",clause)
    if regimes:
        mixed=len(regimes)>1 or any(PARTIAL.search(c) for c in regimes.values())
        record("checks.importRegime","mixedUnknown" if mixed else next(iter(regimes)),next(iter(regimes.values())))
    joint=" ".join(g for g in groups if not NEGATED.search(g) and not re.search(r"未在|未列入|非独立",g))
    if re.search(r"海南.{0,5}(?:注册|登记)|(?:注册|登记)(?:地)?(?:在|为)海南",joint) and re.search(r"独立法人",joint) and re.search(r"(?:属于|符合|列入|纳入|对应).{0,12}鼓励类(?:产业|项目|目录)",joint):
        record("checks.enterprise","yes",next((g for g in groups if "鼓励类" in g),""))
    out={}
    for path,states in claims.items():
        if len(states)>1:
            out[path]={"suggestedValue":"unknown","level":"conflict","reason":"本单公开描述出现相互矛盾的陈述，需核对各自适用的货物和时间。"}
            continue
        val,quotes=next(iter(states.items()))
        out[path]={"suggestedValue":val,"quote":quotes[0],"provenance":"user","level":"inference","reason":"企业在公开描述中这样表述，供本批条件试算；须逐项核对原始凭证。"}
    return out


def with_assessments(result,fields):
    """Policy criteria are stable structured fields; case-specific official leads are separately cited."""
    result["sources"].append({"id":RULE_ID,"title":"海关总署公告2025年第158号 · 加工增值免关税税收征管暂行办法",
        "url":RULE_URL,"detail":"第二至四条涉及企业及计价；第七、八条涉及备案和申报；第十一条列明微小处理与贸易措施等例外。",
        "level":"政策正文链接 · 条文摘要","freshness":"archived","checkedAt":"2026-12-04","scope":"现行办法适用条件；不能证明个别企业或本批办理状态。","excerptType":"summary"})
    sources={s["id"]:s for s in result["sources"]}
    by_subject=[sid for r in result["companyCandidates"] for sid in r.get("sourceIds",[]) if sid in sources]
    leads=result.pop("_assessmentLeads",{})
    public_fact=fields["scenario"]+"。"+fields["spec"]
    declared=self_assessments(public_fact)
    proposals=result.pop("_assessmentSuggestions",{})
    product=result["subject"]["product"] or "成品"
    inputs="、".join(r["name"] for r in result["materials"][:3]) or "拟用进口料件"
    entities="、".join(r["name"] for r in result["companyCandidates"][:2]) or result["subject"]["company"] or "实际生产企业"
    steps="、".join(r["name"] for r in result["processes"][:3])
    options_yes=[("unknown","待本批核对"),("yes","如凭证覆盖本批，可选符合"),("no","如不满足条件，可选不符")]
    assessments=[]
    def add(path,label,reason,needed,options=options_yes,suggested=None,level="conditional",ids=(),scope="本批条件建议",next_hint=None):
        extra=leads.get(path,[])
        refs=list(dict.fromkeys([*ids,*extra,RULE_ID]))
        genuine=[sources[i] for i in refs if i!=RULE_ID and i in sources]
        row={"path":path,"label":label,"value":"none" if path=="receipt" else "unknown",
             "suggestedValue":suggested,"reason":reason+(" 找到相关官方正文摘录，须逐项匹配本批范围。" if extra else ""),
             "level":level,"scope":scope,"sourceIds":refs,"needed":needed,"next":next_hint or needed[0],
             "options":[{"value":v,"label":text,"reason":"仅用于比较这一条件；实际申报需对应本批原始证据。"} for v,text in options]}
        hypothesis=declared.get(path) or proposals.get(path)
        if hypothesis and hypothesis["suggestedValue"] in {value for value,_ in options}:
            row.update(hypothesis)
            row["reason"]=hypothesis["reason"]+" "+reason
        if any(s.get("freshness")=="conflict" for s in genuine):row["level"]="conflict"
        assessments.append(row)
    add("checks.enterprise","主体与鼓励类产业项目",
        entities+"可作为核对对象。登记或抽检公开记录只能识别主体与产品；需确认海南登记、独立法人和实际经营项目对应鼓励类目录。",
        ["营业执照及登记地","本项目对应鼓励类产业条目及实际生产资料"],ids=by_subject,level="evidence" if by_subject else "conditional",
        scope="公开主体线索与企业项目资格分开",
        next_hint="逐字核对本单实际生产企业全称，按具体产品和项目查对应目录条目。")
    add("checks.filing","企业、产品及料件备案",
        "公开项目或获奖名单不等于加工增值备案。核对"+product+"、本批投入和实际主体是否均在有效备案范围。",
        ["企业加工增值备案","对应成品、进口料件及加工工艺备案"],scope="按主体、产品及料件分别核实")
    minor=declared.get("checks.process",{}).get("suggestedValue")=="no"
    intent=result.get("tradeIntent",{})
    assembly_only=bool(re.fullmatch(r"(?:组装|装配)"+re.escape(product),intent.get("processQuote","")))
    if assembly_only:
        proposals.pop("checks.process",None)
    add("checks.process","实际加工与微小处理",
        ("描述明确仅有微小处理；若属实，即便比例达到门槛也不能据此享受该项免税。" if minor else
         "已说明组装成品，但采购件状态、实际作业与加工深度尚未确定。应核对海南工艺卡和实际投入，不能仅凭“组装”认定符合条件。" if assembly_only else
         "候选实物工序："+steps+"。须以本批在海南实施的工序及批记录确认；不得把其他同类产品工艺当成本批事实。" if steps else
         "未确认本批在海南实施的具体工序。仅包装、贴标等情形需单独排查。"),
        ["本批工艺路线及生产工单","设备/生产批记录与实际加工位置"],suggested="no" if minor else "yes" if steps and not assembly_only else None,
        level="conflict" if minor else "inference" if steps else "conditional",
        ids=[sid for r in result["processes"] for sid in r.get("sourceIds",[])],scope="工序假设，不是主管部门认定")
    regime=declared.get("checks.importRegime",{}).get("suggestedValue")
    regime_options=[("unknown","各行待核"),("bonded","本批全部按保税进口"),("zero","本批全部按零关税进口"),("mixedEligible","保税与零关税混合且已核对"),("mixedUnknown","多种监管来源，逐项待核"),("paid","全是已完税一般贸易")]
    add("checks.importRegime","进口料件监管方式","就"+inputs+"逐行核对原进口监管方式。"+
        ("公开描述出现拟按保税/零关税办理的线索，请查报关单及电子账册。" if regime in ("bonded","zero") else
         "公开描述涉及部分或多种监管方式，需区分各行对应的原进口申报。" if regime=="mixedUnknown" else
         "若全为已完税一般贸易料件，不满足本项未完成进口纳税的料件口径。" if regime=="paid" else
         "“进口”只能说明货物流入，不能确定保税、零关税或已完税。"),
        ["进口报关单的监管方式","对应保税账册或完税凭据"],options=regime_options,suggested=regime,
        level="conflict" if regime=="paid" else "inference" if regime else "conditional")
    add("checks.exclusions","货物与贸易措施例外","分别对进口料件和加工后产品查下列四类措施；公开检索无命中不足以认定已排除。",
        ["各料件及成品的精确税号","原产地和申报日","四类措施逐项核对结果"])
    for key,(name,how,proof,pattern) in MEASURES.items():
        opts=[("unknown","尚未核清"),("applies","命中有效措施"),("clear","逐项核实未涉及")]
        if key=="additional":opts.append(("excluded","全部加征已获有效排除"))
        add("measures."+key,name,"本单排查范围："+inputs+"及"+product+"。"+how,["本料件与成品的HS税号、原产地及日期",proof],options=opts,
            scope="按税号、原产地、日期排查；公开线索不能清除例外")
    add("receipt","本批免征进口关税确认编号",
        "系统确认编号由真实加工增值申报产生，企业公开资料和试算比例均不能替代本票系统回执。",
        ["本批系统回执","匹配货物与申报日期的确认编号"],
        options=[("none","尚无回执"),("submitted","已提交待结果"),("confirmed","实际取得并核对了本票编号")],
        scope="办理状态只凭本票凭证")
    result["assessments"]=assessments
    result["scenarioOptions"]=[{"label":"按100份计价料件试算门槛","scope":"normalized","unit":"指数份",
        "materialIndex":100,"minimumSaleIndex":130,"basis":"暂行办法第四条：销售成交口径至少为计入料件金额的1.30倍。",
        "note":"这是相对数示范，不能当作本批售价、成本、税率或节税额。","sourceIds":[RULE_ID]}]
    return result
