"""Bind an expressly named producer to the order when the narrative has several parties."""
import re
import unicodedata


END = r"(?:股份有限公司|有限责任公司|股份公司|有限公司|合作社|合伙企业)"
NAME = r"[\u3400-\u9fffA-Za-z0-9·（）()\-]{2,64}?" + END
LABEL = r"(?:海南(?:生产|加工)?工厂|实际(?:生产|加工)(?:主体|企业|工厂|方)|生产企业|生产主体|生产方|生产厂(?:家|商)?|受托方|加工企业|加工方|代工厂|工厂)"
LOCATION = r"(?:在(?:海南(?:岛内)?|岛内|海口|三亚|儋州|文昌|琼海|洋浦)(?:市)?)?"
OP = r"(?:负责|进行|承担|实际)?(?:生产|加工|组装|代工|装配|制造)"
LABELLED = re.compile(LABEL + r"(?:全称|名称)?\s*(?:是|为|叫|[：:])\s*(" + NAME + ")")
DELEGATED = re.compile(r"(?:委托给|委托|交由|交给|由)\s*(" + NAME + ")" + LOCATION + OP)
DIRECT = re.compile(r"(?:^|实际由)(" + NAME + ")" + LOCATION + OP)
POSTFIX = re.compile(r"^(?:本票由|实际由)?(" + NAME + r")(?:为|是|担任)(?:本票|本批|本单|我们|我司)?(?:的)?" + LABEL)
HANDLED = re.compile(r"(?:本票|本批|实际|海南)?(?:加工|生产|代工)(?:工作)?(?:明确)?(?:交由|由)(" + NAME + r")(?:负责|承担|完成)")
OTHER = re.compile(r"(?:只|仅)(?:是|做|管|办理|负责|承担|代理|从事)?(?:原料|原材料|采购与|代理)?(?:采购|销售|经销|贸易|进口|供货|代理销售)|(?:不负责|不参与|不从事|不承担|不做)(?:实际)?(?:生产|加工)|(?:采购方|销售方|经销商|代理商)(?:是|为|[：:])")
UNCERTAIN = re.compile(r"(?:尚未|暂未|还没|未曾|没有|未)(?:确定|选定|决定|确认)(?:生产|加工|代工|工厂|委托)|"
                       + LABEL + r"(?:还|暂时|尚|暂|仍)?(?:未定|未选定|不确定|未确定|未确认|待定|待选|待确认|不知道)|"
                       + END + r"\s*(?:和|或|、|还是)[^，。；,;]{0,64}?" + END + r"|二选一|可能(?:由|委托)|待选(?:厂家|工厂)|尚未决定由")
SEEKING = re.compile(r"(?:找|寻找|物色|遴选|待选|待联系|待落实)(?:一家|一间|合适的|当地的|海南的|在海南的|合作的|合格的|有资质的|合适的海南)?(?:代工|加工|生产|合作)?(?:工厂|厂|企业)|"
                     r"(?:委外|外包|外协|委托第三方)(?:生产|加工|制造|组装)|(?:代工厂|工厂|承制方).{0,5}(?:待联系|尚在寻找|还在找|待物色)")
RESELLER = re.compile(r"代理销售|做经销|从事经销|销售代理|作为经销商|我们经销")
INTRO = re.compile(r"(?:我们是|我司是|我是|我们公司(?:是|叫)|(?:采购方|销售方|代理商|经销商)(?:是|为|[：:]))\s*(" + NAME + ")")
SHORT_LABEL = re.compile(LABEL + r"(?:全称|名称)?\s*(?:是|为|叫|[：:])\s*(.{2,28}?)$|(?:委托给|委托|交由|交给|由)(.{2,28}?)" + LOCATION + OP)
NEGATIVE = re.compile(r"(?:不再|并未|没有|并非|不是|不|未|取消|是否|假如|假设|如果|可能)(?:继续|交给)?$")
FACTORY = r"[\u3400-\u9fffA-Za-z0-9·\-]{3,64}?厂(?:[（(]普通合伙[)）])?"
FACTORY_INTRO = re.compile(r"^(?:我们是|我司是|我是|我们来自|我来自|我们公司是|我们公司叫)\s*("+FACTORY+r")(?=$|[，。；,;！？!?\s])")
FACTORY_ASSIGNED = re.compile(r"(?:委托给|委托|交由|交给|实际由|生产企业(?:为|是|[：:])|生产方(?:为|是|[：:]))\s*("+FACTORY+r")(?=$|[，。；,;！？!?\s]|"+LOCATION+OP+r")")
FACTORY_ALTERNATIVES = re.compile(r"厂(?:[（(]普通合伙[)）])?\s*(?:和|或|还是|、)[^，。；,;]{1,70}?厂")


def mentioned_factories(scenario, chosen):
    """Read only complete names in an introduction, assignment, or the explicit company field."""
    names = [chosen] if re.fullmatch(FACTORY, chosen or "") else []
    intro = FACTORY_INTRO.search(scenario)
    if intro:
        names.append(intro[1])
    for m in FACTORY_ASSIGNED.finditer(scenario):
        if not NEGATIVE.search(scenario[:m.start()]):
            names.append(m[1])
    return list(dict.fromkeys(names))


def normalized(value):
    return ''.join(unicodedata.normalize('NFKC',value or '').split()).casefold()


def resolve(scenario, chosen='', factories=()):
    """Return None for the ordinary single-firm path. A held case has no research subject."""
    clauses = [s.strip() for s in re.split(r"[，,。；;！？!?\n]",scenario) if s.strip()]
    sellers = set()
    candidates = {}
    short = ''
    intro = ''
    permitted = NAME if not factories else '(?:'+NAME+'|'+'|'.join(re.escape(s) for s in factories)+')'
    def admit(pattern):
        return pattern if not factories else re.compile(pattern.pattern.replace(NAME, permitted))
    intro_pattern, labelled, delegated, handled, postfix, direct = map(admit, (INTRO, LABELLED, DELEGATED, HANDLED, POSTFIX, DIRECT))
    for clause in clauses:
        principal = intro_pattern.search(clause)
        factory_intro = FACTORY_INTRO.fullmatch(clause)
        if not principal and factory_intro and factory_intro[1] in factories:
            intro = factory_intro[1]
        if principal:
            intro = principal[1]
            if re.match(r"(?:采购方|销售方|代理商|经销商)",principal[0]):
                sellers.add(normalized(intro))
        if OTHER.search(clause) or (SEEKING.search(scenario) and RESELLER.search(clause)):
            explicit = re.match(r"^(" + permitted + r")(?:只|仅|不)",clause)
            party = explicit[1] if explicit else intro
            if party:
                sellers.add(normalized(party))
        for pattern in (labelled, delegated, handled, postfix, direct):
            if pattern is direct and (delegated.search(clause) or labelled.search(clause) or OTHER.search(clause)):
                continue
            for match in pattern.finditer(clause):
                if not NEGATIVE.search(clause[:match.start()]):
                    name = match[1]
                    # Direct '我们是公司…生产' includes the introduction in a regex match.
                    if pattern is direct:
                        name = re.sub(r"^(?:我们是|我们来自|我是|由|实际由)",'',name)
                        if re.match(r"^(?:考虑|希望|准备|曾经|以前|如果|可能|假如|假设|听说|不是|不再|目前不|是否|只有|原先|计划|上一票)",name):
                            continue
                    candidates[normalized(name)] = name
        alias = SHORT_LABEL.search(clause)
        if alias and not NEGATIVE.search(clause[:alias.start()]):
            short = alias[1] or alias[2]
    ambiguous = bool(UNCERTAIN.search(scenario) or FACTORY_ALTERNATIVES.search(scenario))
    if not candidates and SEEKING.search(scenario):
        ambiguous=True
    multi = len(re.findall(END,scenario)) > 1
    if intro in factories and not (candidates or short or ambiguous or multi or sellers or OTHER.search(scenario)):
        candidates[normalized(intro)] = intro
    if not (candidates or short or ambiguous or multi or OTHER.search(scenario)):
        return None
    chosen = chosen.strip()
    picked = normalized(chosen)
    explicit = next(iter(candidates.values())) if len(candidates)==1 and not ambiguous else ''
    if chosen and not re.fullmatch(permitted,chosen):
        if explicit and normalized(chosen) in normalized(explicit) and picked not in sellers:
            return dict(state='named',company=explicit,message=f'描述明确列出本票生产企业「{explicit}」，请确认与所填简称一致。')
        return dict(state='short',company='',message=f'企业栏填的是「{chosen}」。请确认实际生产企业的登记全称，才能按本票主体核查。')
    if chosen and (picked in sellers or explicit and normalized(explicit)!=picked):
        detail = f'业务描述列出的生产企业是「{explicit}」' if explicit else '业务描述将所填企业列为采购或销售方'
        return dict(state='conflict',company='',message=f'已保留企业栏的「{chosen}」。{detail}，请核实哪一家实际生产，再匹配企业证据。')
    company = chosen or explicit
    if company and normalized(company) not in sellers:
        return dict(state='named',company=company,message=f'本票按{"你填写的" if chosen else "业务描述中明确的"}生产企业「{company}」核查。')
    if ambiguous or len(candidates)>1:
        reason='本票生产企业仍有多个候选或尚未选定。'
    elif short and not candidates:
        reason='描述中给出的工厂称谓尚不能对应到唯一登记主体。'
    else:
        reason='本票实际生产企业尚未明确。'
    return dict(state='unknown',company='',message=reason+'请在企业栏填写实际承担海南加工的企业登记全称，再核查该厂的产品和备案记录。')
