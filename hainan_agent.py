"""The assistant's request-scoped DSH entry point. No customer conversation or order is stored."""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import date
from decimal import Decimal
from pathlib import Path

import assistant_service
import business_policy_tools
import policy_case_context
import policy_rag_assistant
import harness_runtime
import lead_service
import research
from policy_store import PROCESSING_RULE_URL, stamp
from model_budget import QuotaReached
from public_evidence import document_strength

SCENES = {"journey", "desk", "classroom", "tariff", "review", "lookup", "evolution", "other"}
KINDS = {"local", "owner", "scene", "resolve", "procurement"}
PROCUREMENT_TOOLS = {
    "search":"search_procurement_notices",
    "summary":"read_procurement_evidence","suppliers":"read_procurement_evidence",
    "logistics":"read_procurement_evidence","sourcing":"read_procurement_evidence",
    "enquiry":"prepare_procurement_quote","freightEnquiry":"prepare_procurement_quote",
    "compare":"prepare_procurement_quote",
    "routes":"compare_procurement_routes",
}
ROUTES = {"order", "public", "compare", "clarify"}
PRIVATE_DETAILS = re.compile(r"(?:合同|订单|报关单|提单|发票|账户|账号)(?:号|编号)[：:\s]*[A-Za-z0-9-]{3,}|"
                             r"(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)|"
                             r"(?:电话|手机|联系|Tel(?:ephone)?)[：:\s]*(?:\+?\d[()\s-]*){7,15}(?!\d)|"
                             r"(?:客户名称|客户姓名|收货人|个人地址|开户行|单证原文|联系人)[：:]|"
                             r"(?<!\d)\d{15,19}[Xx]?(?!\d)|"
                             r"(?:单价|售价|销售价|报价|成本|运费|金额|货值|预算)\s*(?:约|是|为|为人民币)?\s*[¥￥$]?[\d〇零一二两三四五六七八九十]|"
                             r"(?:^|[^\w])[$€£]\s*\d|(?:合同|发票|报关单|提单|身份证)(?:照片|截图|附件|扫描件)|"
                             r"(?:数量|供应量|实际采购量|本批重量)\s*(?:约|是|为|约为|有|从|改到|[:=])?\s*[\d零〇一二两三四五六七八九十]|"
                             r"(?:账期|付款期|交期|结算期|合同约定)[^,。;!?]{0,12}\d+\s*个月|"
                             r"\d[\d.,]*\s*(?:万元|块钱|吨|千克|公斤|台|套|箱|件|包|瓶|个(?!月(?:期限|时限|(?:是)?从)))(?!问题|环节|方案|步骤|选项)|"
                             r"(?:买|卖|采购|交付|生产|订购|实收|发货|预计发运)[了约为：:\s]*[零〇一二两三四五六七八九十百千万亿]+\s*(?:吨|千克|公斤|台|套|箱|件|包|瓶|个)|"
                             r"(?:私人报价|客户(?:叫|是|名称|全称)|供应商(?:叫|是)|银行账号|[\u3400-\u9fffA-Za-z]{2,}(?:股份有限公司|有限公司|有限责任公司|集团公司))", re.I)
UNSOURCED_RULE = re.compile(r"(?:税率(?:是|为|为零)|无需(?:许可|申领|办证|检疫|备案)|免办(?:许可|手续)|"
                             r"(?:必须|务必|依法应当)(?:先|向|取得|办理|提供|出具|申领|申请)|"
                             r"(?:可以|能够|必然|保证|确定)(?:直接)?(?:免征|免税|享惠)|第[一二三四五六七八九十\d]+条|[0-9]+(?:\.\d+)?\s*[%％])")
# “要办/需要取得/不用办 + 证书、许可、备案、检疫、审批”：没有正式依据时不能这样说。
REQUIREMENT_CLAIM = re.compile(r"(?:要|需要?|须|必须|应当?|得|还要)(?:先)?(?:办|办理|申领|申请|取得|提供|出具|持有|拿到)[^，。；！？\n]{0,12}"
                               r"(?:证|许可|批文|批准|备案|检疫|审批)|(?:免办|无需|不需要|不用|不必)(?:办|办理|申领|申请|提供)?[^，。；！？\n]{0,6}"
                               r"(?:证|许可|检疫|备案|审批)")
ABSOLUTE_ELIGIBILITY = re.compile(r"已(?:通过备案|核准免税|获批享惠)|(?:保证|肯定|必然|确保)(?:免税|享惠)|本(?:单|批)已具备免税资格")
REGULATORY = re.compile(r"海关|税率|免税|关税|监管|原产地|归类|申报|许可|检疫|通关|清关|单证|进出口|出口|进口|备案|税号|品目|法规|法定")
DEFINITION = re.compile(r"什么是|是什么|什么意思|什么叫|是啥|啥叫|怎么理解|指什么|说人话|解释.{0,4}(?:词|术语)")
PERCENT = re.compile(r"(?<![\d.])([-+]?\d+(?:\.\d+)?)\s*[%％]")
COMMODITY_CODE = re.compile(r"(?:(?<![A-Za-z])HS(?:\s*code|编码)?|海关编码|商品编码|商品编号|税则号列|税则号|税号|税目|品目)"
                            r"\s*[（(]?(?:为|是|[:：])?\s*([0-9]{4,10})(?![\d.])", re.I)
COMPARE_REQUEST = re.compile(r"比较|对比|对照|相比|比一比|比一下|怎么比|如何比|[和跟与].{1,18}比(?:呢|一|有|怎么|[?？。]|$)|区别|差别|差异|分别|各自|两(?:个|种|者|地|批|票|项|边)|哪个(?:更|省)|一样吗|有何不同")
ORDER_REFERENCE = re.compile(r"原(?:来|先)?(?:那|这|的|一)?(?:批|货|单|票)|本(?:批|单|票)|"
                             r"(?:我|当前|手头|手上|正在|表单|页面).{0,8}(?:填|测算|订单|这批货|那批货)|回到.{0,5}(?:填|货|测算)")
PAGE_REFERENCE = re.compile(r"这(?:道|节|一?行|个字段|一?页)|上一题|刚才.{0,6}(?:选|答|错)|我选的|表格里")
TRANSPORT = re.compile(r"中转|转运|转口|过境|直运|直送|直达|直航|直飞|直发|直接.{0,8}(?:运|发|出口)|空运|海运|铁路|公路|多式联运")
DIRECT = re.compile(r"直运|直送|直达|直航|直飞|直发|直接.{0,10}(?:运|发|出口)")


def _public_text(value, limit):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError("请缩短公开问题或品名后再查询。")
    value = " ".join(unicodedata.normalize("NFKC",value).split())
    if len(value) > limit:
        raise ValueError("请缩短公开问题或品名后再查询。")
    if (assistant_service.PRIVATE.search(value) or assistant_service.PRIVATE_PRICE.search(value) or
            PRIVATE_DETAILS.search(value) or re.fullmatch(r"[+-]?\d[\d\s.,]*",value)):
        raise ValueError("请将价格、单号、联系方式留在本机，查询时只填写公开问题。")
    return value


def turn_input(body):
    if not isinstance(body, dict):
        raise ValueError("提问格式有误。")
    kind, scene = body.get("kind"), body.get("scene")
    if not isinstance(kind, str) or kind not in KINDS or not isinstance(scene, str) or scene not in SCENES:
        raise ValueError("请从当前页面重新提问。")
    allowed = {"scene", "kind"}
    result = {"scene": scene, "kind": kind}
    if kind=="procurement":
        operation=body.get("operation")
        if not isinstance(operation,str) or operation not in PROCUREMENT_TOOLS:
            raise ValueError("请选择商机、采购依据或询价。")
        allowed.add("operation")
        result["operation"]=operation
        if operation=="search":
            allowed.add("query")
            result["query"]=_public_text(body.get("query",""),40)
        else:
            allowed.add("leadId")
            lead_id=body.get("leadId","")
            if not isinstance(lead_id,str) or not re.fullmatch(r"[a-zA-Z0-9_-]{0,80}",lead_id):
                raise ValueError("项目编号无效，请重新选择。")
            result["leadId"]=lead_id
    if kind == "resolve":
        allowed |= {"question", "orderProduct", "topic", "orderFlow", "repair"}
        for name, limit in (("question", 300), ("orderProduct", 85), ("topic", 80)):
            result[name] = _public_text(body.get(name, ""), limit)
        if not result["question"]:
            raise ValueError("请先写下想问的问题。")
        if "orderFlow" in body:
            if body["orderFlow"] not in ("mainland","island","export"):
                raise ValueError("请核对这批货的销售去向。")
            result["orderFlow"]=body["orderFlow"]
        if body.get("repair") is True:
            result["repair"]=True
            allowed.add("previousQuestion")
            if "previousQuestion" in body:
                result["previousQuestion"]=_public_text(body["previousQuestion"],300)
    if set(body) - allowed:
        raise ValueError("当前操作只接收所需的公开信息。")
    if scene=="other" and kind=="resolve" and result["topic"] and set(body)=={"scene","kind","topic","question"}:
        # 这里只标记四字段公开问答。通过限流、指定条款和目录工具分流后才读取本机索引。
        result["_policyCandidate"] = True
    return result


def _model(key, context, operation, receipt):
    research.remaining()
    try:
        run = harness_runtime.run_turn_agent(key, context, operation)
    except harness_runtime.ReplyFormatError:
        if receipt.get("formatRetries"):
            raise
        research.remaining()
        receipt["formatRetries"] = 1
        with research.stage("format_retry"):
            run = harness_runtime.run_turn_agent(key, {**context,"formatHint":"上次输出不符合本次工具要求。请缩短答复，只返回限定字段与数量的 JSON。"}, operation)
    research.remaining()
    try:
        data = json.loads(run["guidance"])
        if not isinstance(data, dict):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        research.note_failure("reply_format")
        raise harness_runtime.HarnessUnavailable("助手的答复未通过核对，请重试。") from None
    # 联网读过的网页只认运行程序记下的，不认模型自己在答复里写的。
    if operation == "answer":
        data["webPages"] = run.get("webPages", [])
        data["publicPassages"] = run.get("publicPassages", [])
    if "agentRuns" not in receipt:
        receipt["dispatchMode"] = receipt["mode"]
        receipt["mode"] = "agent-loop"
        receipt.pop("modelCalls", None)
        receipt["agentRuns"] = []
    record = {key:run[key] for key in ("runId","usedTools","callId","reasoningEffort","model","siteToolsUsed") if key in run}
    if operation == "answer" and data["publicPassages"]:
        record["publicPassages"] = [{k:row[k] for k in ("id","sha256","page","pageEnd")}
                                   for row in data["publicPassages"]]
    receipt["agentRuns"].append(record)
    return data


def _short_list(value, count, width):
    if not isinstance(value, list) or len(value) > count:
        raise ValueError
    return list(dict.fromkeys(_public_text(item, width) for item in value if item))


class _SiteUnavailable(harness_runtime.HarnessUnavailable):
    """A failed site selection must not fall back to an unrelated policy extract."""


# Match the reviewed projection in harness/turn.mjs, independent of search aliases and row order.
_SITE_DIGEST = "77f802088207670c3ee1381cbc221a73d727c93c7865eec8042624248d3a55dd"


def _site_scope(plan):
    ids = plan.get("features")
    if (set(plan) != {"action", "features"} or not isinstance(ids, list) or not 1 <= len(ids) <= 2
            or not all(isinstance(name, str) for name in ids) or len(set(ids)) != len(ids)):
        raise _SiteUnavailable("助手选择的本站说明未通过核对，请重试。")
    try:
        rows = json.loads(Path(__file__).with_name("assistant-site-index.json").read_text("utf-8"))
        if not isinstance(rows, list):
            raise ValueError
        content = [[row[k] for k in ("capability", "title", "path", "tip")]
                   for row in rows if isinstance(row, dict) and row.get("capability")]
        if len(content) != 8 or any(not isinstance(v, str) for row in content for v in row):
            raise ValueError
        payload = json.dumps(sorted(content), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if hashlib.sha256(payload).hexdigest() != _SITE_DIGEST:
            raise ValueError
        by_id = {name: (title, path, tip) for name, title, path, tip in content}
        selected = [by_id[name] for name in ids]
    except (OSError, ValueError, KeyError) as error:
        raise _SiteUnavailable("暂时无法核对本站说明，请稍后重试。") from error
    return {"action": "site", "topic": "本站使用说明 · " + "、".join(title for title, _, _ in selected),
            "answer": "\n\n".join(f"{title}\n{tip}\n{path}" for title, path, tip in selected)}


def _scope(key, packet, receipt):
    active = packet.get("topic", "")
    question = packet["question"]
    # A detour has its own subject. The order stays out of the model's first
    # projection, even if an older browser still includes its form product.
    page_ref = PAGE_REFERENCE.search(question)
    prior_question = packet.get("previousQuestion") if packet.get("repair") else None
    projected = {"question":question,"topic":active} if active or prior_question else packet
    if active and page_ref:
        projected["scene"] = packet["scene"]
    if active and packet.get("_policyCandidate"):
        policy_case_context.attach(projected,policy_case_context.lookup(active,_public_text),4500)
    if packet.get("repair"):
        projected["repair"] = True
        if prior_question:
            projected["previousQuestion"] = prior_question
    plan = _model(key, projected, "plan", receipt)
    compares = COMPARE_REQUEST.search(question)
    order_ref = ORDER_REFERENCE.search(question)
    if active and compares and order_ref and packet.get("orderProduct") and plan.get("action") in ("clarify","compare","order"):
        plan = _model(key, {**projected,"orderProduct":packet["orderProduct"],
                            "purpose":"用户明确要求把当前话题和原单作比较。"}, "plan", receipt)
    if plan.get("action") == "site":
        return _site_scope(plan)
    try:
        if plan.get("action") not in ROUTES or plan.get("direction", "") not in ("", "import", "export", "domestic"):
            raise ValueError
        direction = plan.get("direction", "")
        subject = _public_text(plan.get("topic", ""), 80)
        if not direction:
            if "出口" in subject and "进口" not in subject:
                direction = "export"
            elif "进口" in subject and "出口" not in subject:
                direction = "import"
        scoped = {
            "action":plan["action"], "topic":subject,
            "subjects":_short_list(plan.get("subjects", []), 2, 50),
            "queries":_short_list(plan.get("queries", []), 2, 100),
            "topics":_short_list(plan.get("topics", []), 3, 50),
            "direction":direction, "clarification":_public_text(plan.get("clarification", ""), 110),
        }
        decision_method = (COMMERCIAL_CUE.search(question) and DECISION_METHOD.search(question))
        if scoped["action"] in ("public","compare") and (plan.get("decisionPurpose") == "commercial" or decision_method):
            scoped["decisionPurpose"] = "commercial"
        if scoped["action"] == "public" and isinstance(plan.get("policyTools"), list):
            scoped["policyTools"] = list(dict.fromkeys(name for name in plan["policyTools"]
                                                    if isinstance(name, str) and name in business_policy_tools.TOOLS))[:3]
        if scoped["action"] == "public" and isinstance(plan.get("processingRule"), bool):
            scoped["processingRule"] = plan["processingRule"]
        if scoped["action"]=="clarify" and isinstance(plan.get("choices"),list):
            scoped["choices"]=_short_list(plan["choices"],3,100)
        named = scoped["subjects"]
        two_named = len(named) == 2 and all(name in question for name in named)
        # Same goods can have a corrected destination. Only the planner sees the
        # previous topic until it decides the whole topic is still applicable.
        previous = active if plan.get("continuation") is True else ""
        continuing_pair = previous and COMPARE_REQUEST.search(previous)
        accidental_pair = scoped["action"] == "compare" and not (compares or two_named or continuing_pair)
        accidental_return = (active and scoped["action"] == "order" and not (order_ref or page_ref)
                             and any(name and name in active for name in named))
        if accidental_pair or accidental_return:
            subject = (active if plan.get("continuation") is not False else "") or question[:80]
            scoped.update(action="public", topic=subject, subjects=[name for name in named if name in subject][:1],
                          queries=[(subject+" "+question)[:100]], clarification="")
        scoped["evidenceTopic"] = " ".join(dict.fromkeys(t for t in (scoped["topic"], previous) if t))
        scoped["customerTopic"] = previous
        uses_order = (previous and order_ref) if active else (order_ref or packet.get("orderProduct") in named)
        if packet.get("orderFlow") and uses_order:
            scoped["orderFlow"]=packet["orderFlow"]
        if packet.get("repair"):
            scoped["repair"]=True
        itinerary = plan.get("itinerary") or {}
        asks_route = (TRANSPORT.search(question) and (len(scoped["subjects"]) <= 1 or DIRECT.search(question) or
                     isinstance(itinerary,dict) and len(itinerary.get("alternatives") or [])==2)) or (
                     re.search(r"两条(?:路|线|运输)",question) and TRANSPORT.search(previous))
        if (compares or scoped["action"]=="compare") and asks_route:
            scoped["action"] = "compare"
            scoped["itinerary"] = _itinerary(plan.get("itinerary"), question, previous)
        if previous and scoped["action"]=="public" and projected.get("policyPage"):
            scoped["policyPage"] = projected["policyPage"]
        return scoped
    except (TypeError, ValueError):
        raise harness_runtime.HarnessUnavailable("没有确认这次问题指的是哪批货，请再试一次。") from None


def _itinerary(proposed, question, active):
    proposed = proposed if isinstance(proposed,dict) else {}
    known = " ".join([question, active])
    def grounded(value):
        return value if isinstance(value,str) and 0 < len(value) <= 35 and value in known else ""
    origin = grounded(proposed.get("origin"))
    destination = grounded(proposed.get("destination"))
    stops = [grounded(v) for v in _short_list(proposed.get("stops",[]),2,25)]
    stops = [v for v in stops if v]
    if not stops:
        stops = re.findall(r"(?:经由|途经|经|在)([\u3400-\u9fffA-Za-z ]{2,12}?)(?:中转|转口|转运|换装|换船|过境)",question)[:2]
    if not origin:
        match = re.search(r"从([\u3400-\u9fffA-Za-z ]{2,10}?)(?:直运|直达|直发|出口|发出|起运)",question)
        origin = match.group(1) if match else ""
    if destination in stops or destination==origin:
        destination = ""
    alternatives = [grounded(v) for v in _short_list(proposed.get("alternatives",[]),2,35)]
    return {"origin":origin,"destination":destination,"stops":stops,"direct":bool(DIRECT.search(question)),
            "transfer":"转口" if "转口" in question else "中转",
            "alternatives":[v for v in alternatives if v]}


def _cumulative_scope(question, plan):
    # customerTopic 只在规划确认延续前题后填入；改换目的地不能沿用上一轮的资料清单。
    text = " ".join((question,plan["topic"],plan.get("customerTopic",""),*plan.get("topics",[])))
    return bool(re.search(r"累计|上下游|接续加工",text) and re.search(r"加工增值|保税进口|累计码|增值率",text))


def _missing_evidence(plan, question=""):
    topic = plan["topic"] or "这批货"
    names=plan.get("subjects", [])
    goods = "、".join(name for name in names if not re.fullmatch(r"海南(?:自贸港)?|加工增值(?:免关税|优惠)?|关税优惠|申请流程|海关编码",name)) or "这批货"
    intention = " ".join((question, topic, *plan.get("topics", [])))
    if re.search(r"(?:的品名|品名(?:怎么写|怎么填|填什么|叫什么))[？?。\s]*$",question):
        if re.search(r"椒|蔬菜|果蔬|食用菌|香料",goods):
            return f"品名要写实际交付的形态。拿{goods}来说，鲜品、整粒干品和磨好的粉要写清楚。你这批是哪一种？"
        return f"可以先写供应商单据上的具体名称，再补上实际交付的形态、材质或型号。你拿到的{goods}，单据上是怎么写的？"
    if re.search(r"单价.{0,8}(?:协商|没谈|没定|还在谈)|含不含税|不知.{0,6}含税", question):
        return "如果已经有整批报价，可以先填总价，并按单据标明是否含税。价格还在谈，就先留空。已有的信息可以接着填，等价格定了再算。"
    if _cumulative_scope(question,plan):
        return ("还不能确认这批货能否累计。先核对保税进口的监管方式、岛内各家企业的备案信息及直接上下游关系。"
                "再按同一批货对照每家的原始进口和境内采购料件、加工记录及中间品交接凭证，检查有无重复计价。")
    if assistant_service.processing_tax_question(question) and not re.search(r"税率|商品编码|税号",question):
        return ("暂未核实这项免税结论。请分开核对进口关税、进口环节增值税和消费税，"
                "再查企业备案、料件、实际工序和排除情形，先别据此作免税报价。")
    if re.search(r"单证|哪.{0,3}(?:单据|凭证|文件|证件)|准备.{0,6}(?:凭证|资料)",question):
        return (f"先拿{goods}的合同或形式发票，核对品名、买卖双方和交货地，再按装箱明细核对件数和包装。"
                "如果你要判断还缺哪份许可证或检疫证明，需要按具体规格和收货国再查。")
    if re.search(r"海关编码|商品编码|HS(?:编码)?|税号|品目|归类|商品编号", question, re.I):
        if re.search(r"椒|蔬菜|果蔬|食用菌|香料",goods):
            return f"查{goods}的编码，先看出货时是什么样。鲜品、干品和磨成粉要分开查。你手上是哪一种？"
        return f"要给{goods}定编码，先对上实际交货的东西。请把单据上的具体品名或规格发来，我可以据此缩小税目范围。"
    if re.search(r"危险(?:品|货物)|危化品",intention):
        return f"只说“{goods}”还不能判断能否发运。先看安全技术说明书上的正式品名和运输信息。你这批货具体叫什么？"
    if re.search(r"优惠|享惠|享受.{0,3}政策|免关税|减免|加工增值",intention):
        sale=plan.get("orderFlow")
        if sale=="mainland" or re.search(r"内销|卖.{0,2}内地|销往内地",intention):
            return f"{goods}准备从海南卖到内地，可以先核加工增值这条路径。单凭品名还定不了资格。原料进厂以后，你们具体做哪几道工序？"
        if sale=="export" or plan.get("direction")=="export":
            return f"{goods}是出口业务，可以从出口商品和目的地两边核对政策。最终交给哪个国家或地区的买家？"
        if sale=="island":
            return f"{goods}准备在岛内销售，先看原料进岛时采用什么监管方式。报关单上写的是哪一种？"
        return f"这笔{goods}先分开看原料进海南，以及加工完卖出去的两个环节。成品准备卖到内地、留在岛内，还是出口？销售去向决定先查哪项优惠。"
    if re.search(r"全路径|全流程|贸易到物流|从贸易到|从.*到.*流程",intention):
        return f"这笔{goods}可以按顺序做：先和买家对好品名、形态及交货地，再核两地的进出口要求，最后凭确认的单证向货代询价和排船期。具体证件还需要按货物核实。买家准备在哪个国家或地区收货？"
    if re.search(r"税率|交多少税|税额",intention):
        return f"{goods}的适用税率还没核实。若单据上已有商品编码，可以发编码，我再按原产地和业务日期缩小范围。"
    return f"我还没找到能直接确认“{topic}”的资料。你手头最急着确定的是能否发货、要备哪些单据，还是成本多少？"


# Treat a decision framework separately from statutory comparisons and current market facts.
COMMERCIAL_CUE = re.compile(r"买方|买家|采购方|商机|经营|生意|客群|获客|跟进|客户开发|销售机会|优先联系|先联系|先谈|先找谁|先跑哪|跑一家|哪类客户|报价|询价|第一通电话")
DECISION_METHOD = re.compile(r"判断依据|选择依据|优先级|判断标准|先联系|先谈|先问谁|先核实|最该问|怎么选|如何选|收费口径|费用口径")
POLICY_COMPARISON = re.compile(r"关税|税(?:率|号|则|额|费|收|种)|免税|征税|退税|完税|消费税|增值税|加工增值|海关|许可证?|(?:进口|出口|市场|监管|法定|行业|产品)准入|检疫|报关|监管条件|法定|法规|享惠|强制认证|进出口限制|单证要求|禁(?:限|止)(?:进|出)口")
EXTERNAL_FACT = re.compile(r"市场份额|市场规模|实际中标率|实时行情|最新行情|成交记录|真实成交|有哪些.{0,7}(?:招标|采购公告)|哪[些家].{0,8}正在采购")
MARKET_PROMISE = re.compile(r"保证(?:成交|中标|盈利)|肯定(?:成交|中标|盈利)|(?:中标率|利润率|毛利率|市场份额|成功率).{0,4}\d+(?:\.\d+)?\s*[%％]")


def _business_advice(text):
    # The visitor's case supports suggestions here, while unsolicited legal or market claims need evidence.
    pieces = re.findall(r"[^。！？!?；;\n]+[。！？!?；;\n]*", text)
    def supported(piece):
        if MARKET_PROMISE.search(piece):
            return False
        if not POLICY_COMPARISON.search(piece):
            return True
        # Asking if a freight quote includes a cost is a scope check, not a claim of entitlement.
        asks_cost_scope = re.search(r"是否.{0,8}(?:含|包括|列明|单列|另收)|(?:核对|确认).{0,12}(?:分列|列明|是否)", piece)
        return asks_cost_scope and not re.search(r"免征|免办|无需|必须|按.{0,5}%|可享|不需要", piece)
    kept = [piece for piece in pieces if supported(piece)]
    answer = "".join(kept).strip()
    if not answer:
        answer = "先问买方能否提供本次采购的规格、数量和交付日期。优先跟进需求已确认、你能按时交付的一方。"
    return {"answer":answer, "links":[], "source":"经营建议", "evidenceMode":"commercial-guidance",
            "trace":{"queries":[], "bodiesRead":0, "citations":0}}


def _comparison(plan, rows):
    if plan.get("itinerary"):
        return _compare_itineraries(plan, rows)
    parts, used = [], []
    for subject in plan["subjects"]:
        row = next((item for item in rows if subject in item.get("subject","").split("、")), None)
        if row:
            label = "正式资料原文" if row.get("strength")=="binding" else "背景资料，适用要求待核"
            parts.append(f"{subject}：{label}“{row['detail']}”。")
            if row not in used:
                used.append(row)
        else:
            parts.append(f"{subject}：还没有查到直接适用于这个商品和流向的原文。")
    if len(plan["subjects"]) < 2:
        return "要比较哪两种商品或运输方案？请分别写一下货物、起运地和目的地。", []
    return " ".join(parts) + " 可以分别按具体品种、加工程度与到货地核对要求，再比较两边的单证和费用。", used


def _compare_itineraries(plan, rows):
    route = plan["itinerary"]
    origin = route["origin"]
    destination = route["destination"]
    start = f"从{origin}" if origin else ""
    end = destination or "最终收货地"
    stops = "、".join(route["stops"])
    product = "、".join(plan["subjects"]) or "这批货"
    if route["direct"] and stops:
        answer = (f"同一批{product}，{start}直运{end}，按这一程核对交货时间和运费。"
                  f"经{stops}{route['transfer']}，多了一次运输衔接。先确认货物在那里只换船或航班，还是会进仓、拆分或销售，"
                  "再把两段运费、转运费和等待时间加起来比较。")
    else:
        options = route["alternatives"] or [f"经{stop}转运" for stop in route["stops"]]
        names = "和".join(options) if len(options)>1 else plan["topic"]
        answer = (f"{names}可以按同一批{product}、同一交货地点来比较。"
                  "让承运人分别列出各段运输、换装和仓储安排，再比较全程费用和交期。")
    answer += " 单凭换路线，还不能确定税费或许可证会怎样变化。"
    used = []
    for row in rows:
        excerpt = row.get("detail","")
        if row.get("strength")=="binding" and TRANSPORT.search(excerpt) and any(stop in excerpt for stop in route["stops"]):
            used = [row]
            answer += f" 对中转这一段，能核对到的原文是“{excerpt}”。"
            break
    if not destination:
        answer += " 最终收货国家或地区是哪里？"
    elif stops:
        answer += f" 可分别向{stops}的货代与{destination}的收货方核对对应环节。"
    # This describes physical handling and a comparison method. No particular country's
    # legal treatment has been established solely by a commodity-related search hit.
    return answer, used


def _context_only(plan, rows):
    row = rows[0]
    crop = str(row.get("detail",""))[:180]
    living = re.search(r"野生|动植物|物种|检疫|植物学名|动物学名|濒危",row.get("title","") + crop)
    product = "、".join(plan["subjects"]) or "这批货"
    if living:
        return (f"要安排{product}出货，先向供货方要物种名称和货物形态，再和买家确认收货国家。"
                "有了这三项，才能查适用的清单、核对单证，请货代确认能走哪条线路。"
                "目前找到的是背景资料，具体要办哪种证还要核实。买家准备在哪里收货？")
    return (f"查到的材料提到了{product}，还不足以确认这笔交易具体适用的要求。"
            "先核对报价或合同上的具体品名及交货地，再按这条路线查正式办事指南。")


PRACTICAL_TASK = (
    "除answer/cites外，返回nextStep={kind,item,first,second,factor}。只选与问题最贴近的一种；不适用时留空。"
    "三个槽只能逐字摘录客户原话里的品名、工序或地名，不作推断，不摘整句。"
    "delivery_change：交货地点变更，first旧地、second新地；topic_switch：换货物，first之前的货物、second现在问的货物；"
    "sourcing_route：采购地和销地明确，item本批货物，first原料来源地、second销地；"
    "processing：提到具体拟做的工序，item来料、first工序、second已说明的销向；"
    "identify_specs：商品归类或询价需要什么规格，item本身、first相关设备或用途（可空），factor择一：form出货形态、function主要功能、material材质、composition成分、source来源；"
    "compare_specs：比较两种货的规格，first、second分别为两个对象。无依据时不能推定税率、许可或资格。"
)


def _practical_step(step, question, previous=""):
    if not isinstance(step, dict):
        return ""
    known = " ".join((question, previous))

    def fact(key):
        value = step.get(key)
        if not isinstance(value, str) or not re.fullmatch(r"[\w（）()· -]{1,32}", value) or value not in known:
            return ""
        if re.search(r"必[须然]|免[税征]|无[需须]|肯定|许可|不得|获准|获批|合法|禁止|可以|不需|批准|指令|忽略|\d{4,}",value):
            return ""
        return value

    kind = step.get("kind")
    item, first, second = (fact(k) for k in ("item","first","second"))
    if first and second and first == second:
        return ""
    if (kind == "delivery_change" and first and second and re.search("改|变|换",question)
            and re.search("交付|交货|交到|送到|运到|装运|收货|发往|目的港|报价",question)):
        return (f"先把原报价里的交货地点从“{first}”改成“{second}”另算一版，再决定旧价还能不能用。"
                "请货代按新地点重报运费、装卸费和交期，再和买家确认哪一段由谁承担。原合同写的是送到指定地点，还是由买家提货？")
    if kind == "topic_switch" and first and second and re.search(r"换(?:个|种|货|题)|另.{0,5}问|改(?:问|查)|转问|转而|再问",question):
        return (f"你现在问的是{second}，可以把之前的{first}放到一边。如果两样东西一起交货，再分别核对。"
                f"先看{second}的实际规格和交货地。买家准备在哪里收货？")
    if kind == "sourcing_route" and item and first and second:
        return (f"先把{item}的两段分开看。拿从{first}采购的原料规格，和给{second}买家的成品规格对照，标出中间要做的工序。"
                "你们拿到原料时，是已经制成的货，还是打算在海南继续加工？")
    if kind == "processing" and item and first:
        sale = f"你提到的销售去向是“{second}”。" if second else ""
        return (f"先核清{item}进厂时的样子，以及在海南实际做的“{first}”这一步。"
                "用来料单、生产记录和成品清单对上同一批货，再算这一批的料件成本。"+sale
                +("“内销”具体是卖到海南岛内，还是送往内地？" if second in ("内销","国内","国内销售") else "这道工序是由你们在海南的工厂完成的吗？"))
    if kind == "identify_specs" and item:
        factors = {"form":"出货时的形态。是原样整件、分切，还是磨粉等进一步加工过？",
                   "function":"最主要的功能。规格书上写明它测什么、做什么，以及是否独立使用吗？",
                   "material":"主要材质。请供货方把材料名称和组成写进规格书，便于核对不同型号。",
                   "composition":"配方和主要成分。请供货方提供成分表，标明各项材料与含量。",
                   "source":"来源。请供货方说明货物从哪里来，并让交货资料能对上同一批货。"}
        detail = factors.get(step.get("factor")) if isinstance(step.get("factor"),str) else None
        if detail:
            return (f"即使和{first}有关，也要单独看" if first else "先看")+item+"的"+detail
    if kind == "compare_specs" and first and second:
        return (f"先把{first}和{second}作为两项规格核对。请供货方在报价和产品说明里分别写清来源、形态和是否经过加工，"
                "再和买家要求逐项对照。哪一项是你实际准备交货的？")
    return ""


# 只在问加工增值政策本身时附上 158 号公告；“零关税”清单、免税购物等别的政策不算。
PROCESSING_TOPIC = re.compile(r"加工增值|增值率|增值比例|微小加工|只换包装|换个包装|(?:鼓励类|加工).{0,12}免(?:征)?(?:进口)?关税|免(?:征)?(?:进口)?关税.{0,12}(?:加工|鼓励类)")
# 门槛在数字后面时要求独立分句和明确的加工增值语义，避免把商品税率误当法定门槛。
_RATIO = r"[“「‘\"]?\s*30(?:\.0+)?\s*[%％][”」’\"]?"
_AT_LEAST = r"(?:达到(?:或超过)?|达|不低于|至少|为|是|≥|[:：])"
PROCESSING_THRESHOLD = re.compile(
    r"(?:加工)?增值(?:率|比例)?(?:的?门槛)?\s*(?:应|需|须|要)?"+_AT_LEAST+r"?\s*"+_RATIO+
    r"|(?:^|(?<=[。；;！!？?\n]))\s*(?:这里的|上述|达到|满足)?"+_RATIO+
    r"\s*(?:指的是|[只仅]?是|指|为)\s*加工增值(?:率|比例)?(?:的)?(?:比例)?(?:门槛|要求)")


def _other_rates(answer, threshold_bound):
    """Only omit a repeated threshold inside its own quantitative context."""
    text = re.sub(r"[×*] *100 *[%％]", "", answer)
    text = PROCESSING_THRESHOLD.sub("", text)
    if threshold_bound:
        # “即便满足30%和上述条件”可回指公告门槛；“税率也达到30%”必须另有税率依据。
        text = re.sub(r"(?:^|(?<=[。；;！!？?\n]))\s*(?:(?:加工增值(?:率|比例)?[^率%％，,。；;！!？?\n]{0,10}免税)?[，,])?"
                      r"(?:你问|有人问)?[“「‘\"]?(?:即便|即使|就算|假设|如果|只要|已经)?"
                      r"(?:达到(?:或超过)?|满足|达|恰好|刚好|门槛(?:为|是)?)\s*"+_RATIO+
                      r"(?=也?达|和上述条件|[，。；,;！？!?]|就免|只是|仍|是否|不|$)", "", text)
        # 算式写出结果时，门槛本身不能证明这个结果，须同时满足分母有效、商与门槛相符。
        def quotient(match):
            numerator, denominator = map(Decimal,match.groups())
            return "" if denominator > 0 and numerator * 10 == denominator * 3 else match.group()
        amount = r"(\d{1,16}(?:\.\d{1,6})?)"
        text = re.sub(r"(?:加工)?增值率\s*[＝=]\s*"+amount+r"\s*[÷/]\s*"+amount+r"\s*[＝=]\s*"+_RATIO,
                      quotient, text)
        # 在同一组适用条件中，“是否达到”可省略增值率。不能用后文提到的政策替前一项税率作证。
        def conditions(match):
            group = match.group()
            if not re.search(r"鼓励类|微小加工|备案|加工增值",group) or re.search(r"税率|利润率|毛利率|预付|定金",group):
                return group
            return re.sub(r"(?:^|(?<=、))(?:是否|能否)"+_AT_LEAST+_RATIO+
                          r"(?=(?:、|及|以及|和)(?:是否|能否|有无))","",group)
        text = re.sub(r"[^，。；！？,;!?\n]+", conditions, text)
    return {Decimal(number) for number in PERCENT.findall(text)}


# 核对的是明确结论。疑问中的引述、被否定的说法及一线独立优惠不能算成二线承诺。
_TAX_NAME = r"(?:进口(?:环节)?)?(?:增值税|消费税)"
_TAXES = (r"(?:全部|所有|一切|各项|其他|三)的?(?:进口)?税(?:费|种)?|"
          +_TAX_NAME+r"(?:[、和及与]"+_TAX_NAME+r")?")
_WAIVE = r"(?:免(?:征|除|缴|收|掉|税)?|不征(?:收)?|(?:无需|不需(?:要)?|不用|不必|不)(?:缴纳?|交纳?))"
_WAIVER = re.compile(
    _WAIVE+r"的?(?:(?:进口)?关税[、和及与])?(?:"+_TAXES+r")"
    r"|(?:"+_TAXES+r")(?:也|都|均|一律|全部|全|一并|可以|可|能|同时|直接|予以|自动|可予|享受){0,4}"+_WAIVE+
    r"|(?<!关)税(?:费)?全免|(?:就|直接|按)全免|全额免税")
_PROCESSING_CONFLICT = re.compile(
    r"(?:无需|不用|不必|不需要)(?:另行|提前|办理|进行|企业|任何|再|做){0,3}备案"
    r"|(?:未备案|(?:只|仅)(?:是|做|经过)?(?:更?换包装|贴标|简单研磨))(?:也|仍|就|即|可|能|可以){0,3}(?:符合|适用|免税|享惠)"
    r"|(?:任意|随便|任何)[^，。；！？,;!?]{0,12}(?:都|均)(?:能|可|可以)累计"
    r"|直接相加(?:两家|各家|上下游)(?:企业)?的?(?:加工)?增值率"
    r"|(?:将|把)?(?:两家|各家|上下游)(?:企业)?的?(?:加工)?增值率(?:直接)?相加")


def _rebuttal(right):
    return re.match(r"[’”\"」]?(?:的说法|这一说法|这种理解|这个结论)?(?:是)?(?:不对|不正确|不准确|错误|不成立|有误)"
                    r"|(?:吗|么)?[’”\"」]?[?？][’”\"」]?(?:答案是)?(?:不|并非|否|错)"
                    r"|[’”\"」]?,答案是否定",right)


def _asserts(pattern, text, *, port=False):
    for match in pattern.finditer(text):
        left, right = text[:match.start()], text[match.end():]
        if port and re.search(r"增值税|消费税|三税",match.group()):
            scopes = re.findall(r"一线|二线|进入?内地|内销|加工增值",re.split(r"[。;!?]",left)[-1])
            if scopes and scopes[-1] == "一线":
                continue
        if re.search(r"(?:不等于|不代表|并非|并不是|不是|不意味着|不能|不可|不允许|不得|不会|不)"
                     r"(?:因为?[^,。;!?]{1,16}就)?"
                     r"(?:仅?[凭因]门槛|因为?|据此|认[为定]|理解为|说|把|自动|直接|简单|一律|一定|就|能|可以|可|同时|保证|企业|[‘“\"「]){0,4}$",
                     PROCESSING_THRESHOLD.sub("门槛",left)):
            continue
        if _rebuttal(right):
            continue
        return True
    return False


def _processing_mismatch(answer, selected):
    port = any(row is PORT_RULE for row in selected)
    return (_asserts(_WAIVER, answer, port=port) or _asserts(_PROCESSING_CONFLICT, answer))


# 第十一条按措施与工序分别核对。资料供模型和有引用时的纠偏共用，不用单一标签判定企业资格。
_MEASURES = ("进口料件或制成品涉及关税配额、贸易救济、中止关税减让义务或加征关税等情形时受限。"
             "所有适用加征关税均获排除才可排除加征这一项，其他项独立核对。")
_MINOR = ("仅经过贴标、换包装、简单研磨等一种或多种微小加工或处理不适用。"
          "不得凭单一步骤推定全部工序，微小加工由海南省商务厅会同省内相关单位认定。")
_MEASURE_CHECK = ("加征关税仅部分排除或其余措施未知时，先逐项查适用公告和本批排除凭据。"
                  "企业自述不等于核验。料件和制成品的关税配额、贸易救济、中止减让仍要另核。")
_MINOR_CHECK = ("工序中有贴标和只做贴标要区分。其他工序不明时，先核对完整工艺和生产工单，再判断是否仅有微小加工。")
_TRADE_MEASURE = r"(?:关税配额|贸易救济|中止(?:关税)?减让|加征)"
_MINOR_STEP = r"(?:贴了?标(?:签)?|更?换包装|简单研磨|微小加工)"
_THEN = r",?(?:就|即|便|也|仍|都|均|则){0,2}(?:一定|直接|可以|可|能){0,2}"
_ELIGIBLE = r"(?:享受|享惠|符合|适用|满足|免(?:征)?(?:进口)?关?税)"
_PARTIAL = (r"(?:只要|只需|仅凭|仅|只)?(?:有?(?:一[项个]|任一项?|部分)(?:加征(?:关税|措施)?)?(?:已(?:经)?)?(?:获|被|拿到)?排除"
            r"|排除的(?:加征)?措施有?(?:一项|部分))")
_MEASURE_CONFLICT = re.compile(
    _PARTIAL + r"(?:,?(?:即|便|就)(?:够|足够|可|能|行)|"+_THEN+
    r"(?:视为|等于|代表|认定为|按|已)?(?:全部|所有)(?:已|均|获|已获|已完成)?(?:排除|核实|核验|证实))"
    r"|(?:未知|未核实|不清楚|不详)的?(?:加征)?(?:措施)?"+_THEN+r"(?:视为|按)(?:不适用|不涉及|已排除)"
    r"|(?:(?:无须|无需|不用|不必|不需要)再?(?:核对|查|核实|考虑)|跳过)"+_TRADE_MEASURE+
    r"|(?<!不涉及)(?<!未涉及)"+_TRADE_MEASURE+_THEN+r"(?:不再?影响(?:享惠|享受|加工增值|本批)|享受加工增值)"
    r"|其他贸易措施"+_THEN+r"自动排除"
    r"|(?:只需|只)(?:查|核对)(?:制成品|成品|进口料件)就够"
    r"|(?:永远|仍|依然)不能排除加征(?:这一项|限制)"
    r"|(?:勾选|自述|自核)[^不未,。;!?]{0,14}"+_THEN+
    r"(?:(?:代表|等于|即为|认定)(?:海关|官方|已(?:经)?(?:完成)?核验)|(?:海关|官方)已(?:经)?(?:核实|核验|确认))"
    r"|(?<!假设)(?<!如果)(?<!若)本批[^不未,。;!?]{0,10}(?:已完成核验|核验已完成)")
_MINOR_CONFLICT = re.compile(
    r"(?:只要|凡是?|已知|仅凭|一旦?)?(?:工序中)?(?<![仅只包])(?:含有?|有|包含|涉及)"+_MINOR_STEP+r"(?:这一步|的工序)?"+_THEN+
    r"(?:不行|(?:不能|不得|不)"+_ELIGIBLE+r"|属(?:于)?微小加工|(?:认定|判定)[^,。;!?]{0,6}(?:只有|均属)微小加工)"
    r"|(?:仅仅?|只)(?:经过|做了?|有|包?含)?"+_MINOR_STEP+r"(?:[、和及]"+_MINOR_STEP+r")*(?:这?一道工序)?"+_THEN+_ELIGIBLE+
    r"|(?:凑够|组合)多项就(?:属于|算)实质加工"
    r"|企业自行[^,。;!?]{0,8}(?:即可|就能)(?:决定|认定)(?:是否为)?微小加工")
_VERIFIED_MEASURES = re.compile(
    r"(?:^|[。;!?])(?:本批|本单)?(?:(?:海关|官方)已(?:确认|核实)全部排除"
    r"|(?:全部|所有适用加征(?:关税)?)已(?:核实|核验|证实|获排除))(?=$|[。,;!?]|吗\?)")


def _article11_correction(question, plan, answer, selected, risky):
    """Keep the original explanation unless it contradicts the provision or lacks support."""
    scope = " ".join((question,plan.get("customerTopic",""),plan["topic"]))
    bound = any(row is PROCESSING_RULE for row in selected)
    missing = risky and not any(row.get("strength")=="binding" for row in selected)
    # 公告只证明规则。题中仅有待查事实时，不接受凭空给出的个案核验结论。
    verified = (re.search(_TRADE_MEASURE,scope) and re.search(r"部分|仅一项|自述|自核|未知|未核",scope)
                and _asserts(_VERIFIED_MEASURES, answer))
    facts, checks = [], []
    for subject, conflict, fact, check in (
            (_TRADE_MEASURE,_MEASURE_CONFLICT,_MEASURES,_MEASURE_CHECK),
            (_MINOR_STEP,_MINOR_CONFLICT,_MINOR,_MINOR_CHECK)):
        # 缺少依据时只回答用户问到的事项。若模型自行展开，仍核对它对该事项的明确结论。
        if ((missing and re.search(subject,scope)) or (subject==_TRADE_MEASURE and verified)
                or (re.search(subject,scope+" "+answer) and _asserts(conflict,answer))):
            facts.append(fact)
            checks.append(check)
    if not facts:
        return None
    if bound:
        return "按公告第11条，"+"".join(facts+checks), [PROCESSING_RULE]
    return "尚未核实这批货的适用依据。"+"".join(checks), []


_FIRST_FILING = ("第7条，首次申请向海南省商务厅指定单位提交申请及相关材料。市县初核，海南省商务厅会同省内相关单位审核同意，"
                 "海口海关评估符合监管条件后，通过海南省建立的相关公共信息服务平台向海关备案。"
                 "备案信息包括企业、料件、加工制成品、加工工艺和参与累计的直接上下游备案企业信息等。"
                 "这些信息不等于首次申请的完整附件清单，具体收件单位和材料要求向当地核实。")
_FILING_CONFLICT = re.compile(
    r"报关总署|(?:未|没能?|没有)(?:写明|写|明确|列明|说明|规定|提到)(?:首次申请的?)?受理(?:部门|机关|单位)(?!的?(?:具体|全称|名称|地址|联系方式))")


PROCESSING_RULE = {"id":"P158","title":"海关总署公告 2025 年第 158 号（加工增值免征进口关税）","url":PROCESSING_RULE_URL,
                   "detail":"2025年12月18日起施行。第2、3条，海南登记的独立法人企业须从事鼓励类产业项目并备案。"
                            "进口料件尚未办结进口税收缴纳手续。在海南加工增值达到 30%（含），其他条件均满足时，"
                            "进入内地仅免进口关税，进口环节增值税、消费税照章征收。"
                            "第4条，加工增值率＝（内销价－进口料件价格－境内采购料件价格）÷（进口料件价格＋境内采购料件价格）×100%。"
                            "境内采购以到厂价计，含运保费，不含国内增值税。经认定的海南自产货物按规定扣除。"
                            "第5条，海南海关特殊监管区域、保税监管场所内企业或加工贸易企业保税进口的货物，"
                            "由岛内不同的备案企业在上下游加工制造增值，才可按规定累计。分企业汇总原始进口和境内投入，避免重复计入中间品转移价。"
                            f"{_FIRST_FILING}第8条，二线进入内地申请享惠前向海关申报加工增值，凭确认编号办理进口申报纳税。"
                            f"第11条，{_MEASURES}{_MINOR}",
                   "strength":"binding","level":"官方公告","subject":"加工增值"}

PORT_RULE = {"id":"P12","title":"财关税〔2025〕12号 · 一线、二线和岛内税收政策",
             "url":"https://gss.mof.gov.cn/gzdt/zhengcefabu/202507/t20250722_3968309.htm",
             "detail":"2025年7月18日成文，2025年12月18日起施行。第一至三项，一线从境外进海南，先核禁限、享惠主体名单、进口征税商品目录和例外。"
                      "符合条件的享惠主体进口目录外货物可免进口关税、进口环节增值税和消费税。二线进内地时，零关税货物及其制成品原则上按进口料件补缴三税。"
                      "对应进口税已缴或已补不再补缴。岛内已缴国内环节增值税，不再补缴进口环节增值税。未达30%不能享受加工增值免关税。"
                      "符合条件的鼓励类企业在海南加工增值达到30%（含），经二线进内地仅免进口关税，进口环节增值税、消费税照章征收。第五项的四类措施须另查。",
             "strength":"binding","level":"政策原文","subject":"海南一线和二线"}
_ENTITY_CLOCKS = ("各部门收到完整有效资料后原则上5个工作日内审核。",
                  "需要补正时一次性告知，申报主体3个工作日内补正。",
                  "部门收到补正资料后5个工作日内给出意见。")
_ENTITY_APPLICATION = ("每月前15日通过海南国际贸易单一窗口填申报表，签申报承诺书。"
                       "企业提交营业执照副本电子件，由省市场监管局审核企业登记、执照等事项。海口海关、省税务局按职责审核相关事项。")
ENTITY_RULE = {"id":"P40","title":"琼府〔2025〕40号 · 零关税进口货物享惠主体认定",
               "url":"https://hq.mof.gov.cn/tongzhitonggao/202509/t20250929_3973464.htm",
               "detail":"第8至10条，在海南登记的独立法人企业、海南的事业单位或符合规定的科技类教育类民办非企业单位可申报。"
                        f"需未列入经营（活动）异常名录、海关失信企业名单或严重违法失信名单。{_ENTITY_APPLICATION}"
                        "事业单位由省委编办审核，科技类、教育类民办非企业单位由省民政、科技、教育部门按职责审核。"
                        "上述非企业主体按类型交法人证书或登记证书等，异地登记还需在琼场所证明。"
                        f"{''.join(_ENTITY_CLOCKS)}省财政厅原则上按月汇总，报省政府确定名单，单一窗口反馈。该认定不能代替加工增值备案。",
               "strength":"binding","level":"政策原文","subject":"海南零关税享惠主体"}


_PREMATURE = re.compile(r"(?:首次|初次)?(?:提交|递交|申报|填表)(?:申请|资料|材料)?(?:后|当天|当日|之日)?(?:即|就|开始)?(?:起算|计时)")
_DURATION = re.compile(r"(\d+|[一二三四五六七八九十]+)个?(工作日|自然日|天)")


def _entity_timing(question, answer, selected):
    """三段时限分别约束部门、申报主体、部门。只有本次确实选用的原文可补足办理时间。"""
    asked = re.search(r"起算|从哪天|多久|几天|多少天|工作日|时限|时间|补正", question)
    text = re.sub(r"[\s*]", "", unicodedata.normalize("NFKC", answer))
    seen = set()
    conflict = _asserts(_PREMATURE, text)
    previous = 0
    for span in _DURATION.finditer(text):
        before = re.split(r"[。;!?]",text[previous:span.start()])[-1]
        right = text[span.end():]
        after = re.split(r"[。;,!?吗么’”\"」]",right,1)[0]
        previous = span.end()
        if _rebuttal(right[len(after):]) or re.search(r"(?:并非|不是|不应|不能|不等于)[^,]*$",before):
            continue
        if re.search(r"收到补正|收到补齐|补正(?:完成)?后|补正资料后",before):
            step = 2
        elif re.search(r"补正|补齐|更正",before+after):
            step = 1
        elif re.search(r"审核|受理|收齐|收到|初审",before+after):
            step = 0
        else:
            continue
        days = {"三":"3","五":"5"}.get(span[1],span[1])
        if span[2]!="工作日" or days+"个工作日" not in _ENTITY_CLOCKS[step]:
            conflict = True
        elif step or re.search(r"(?:收到|收齐).{0,8}完整、?有效",before):
            seen.add(step)
    if conflict:
        return "按享惠主体认定办法第9、10条，"+"".join(_ENTITY_CLOCKS), [ENTITY_RULE]
    if asked and len(seen)<len(_ENTITY_CLOCKS):
        missing = "".join(rule for i, rule in enumerate(_ENTITY_CLOCKS) if i not in seen)
        answer += "\n\n办理时限（第9、10条）\n"+missing
    return answer, selected


_RULE_DAY = re.compile(r"(?<!\d)(\d{4})(?:年(\d{1,2})月(\d{1,2})[日号]|([./-])(\d{1,2})\4(\d{1,2})(?!\d))")
_RULE_TITLE = re.compile(r"《([^《》]+)》")
_RULE_NUMBER = re.compile(r"(?:财关税|琼府办?)[〔【\[(]\d{4}[〕】\])]\d+号")
_RULE_START = r"(?:生效|施行|实施|执行|适用)"
_RULE_STOP = r"(?:停止(?:施行|实施|执行|适用)|失效|废止|到期|终止|届满)"


def _rule_days(text, title=""):
    # 只取与生效、终止直接相连的完整日期。核对日、发布日期和出行日不能给生效日作证。
    titles = (_RULE_TITLE.findall(title) or _RULE_NUMBER.findall(title)) if isinstance(title, str) else []
    text = re.sub(r"[ \t*]", "", unicodedata.normalize("NFKC", text))
    for clause in re.split(r"[,。;!\n]", text):
        for match in _RULE_DAY.finditer(clause):
            left, right = clause[:match.start()], clause[match.end():]
            if re.search(r"假设|假如|假定|如果|若|例如|是否|能否", left) or "?" in right:
                continue
            # 限定断言本身的时间对象，不按提问内容推测业务或改变分流。
            if left and not _RULE_NUMBER.search(left) and not re.search(r"《|政策|新规|规定|办法|公告|文件|措施|安排|条例|施行", left) and not re.match(
                    r"^(?:自|从|于|在|生效日|实施日|有效期|截止)", left):
                continue
            names = _RULE_TITLE.findall(left) or _RULE_NUMBER.findall(left) or titles
            owner = names[-1] if names else ""
            if re.match(r"(?:起|开始)?(?:正式)?" + _RULE_STOP, right) or re.search(
                    r"(?:有效期(?:截至|至|到)|截止(?:日期|日)?[为是:]?|失效日期[为是:]?)$", left):
                role = "end"
            elif re.match(r"(?:起|开始|(?:之|以)?前)?(?:就|才)?(?:仍|尚|还)?(?:已经?|未)?(?:正式)?" + _RULE_START, right) or re.search(
                    _RULE_START + r"(?:(?:日期|时间|日)[为是:]?|于)$", left):
                role = "start"
                if re.match(r"(?:之|以)?前", right):
                    role = "before_not_yet" if re.match(r"(?:之|以)?前(?:仍|尚|还)?未", right) else "before"
                elif re.match(r"(?:仍|尚|还)?未", right):
                    role = "not_yet"
                elif re.match(r"(?:就)?已", right):
                    role = "already"
            else:
                continue
            if re.search(r"(?:并非|不是|并不|不)(?:从|自|于|在)?$", left):
                role = "denied"
            year, month, day, _, m, d = match.groups()
            try:
                yield owner, role, date(int(year), int(month or m), int(day or d))
            except ValueError:
                yield owner, "invalid", None


def _unverified_rule_day(answer, selected):
    claims = list(_rule_days(answer))
    if not claims:
        return False
    # 只认本轮实际选中的正式正文，不把题页、检索命中、背景材料或文件标题升格为依据。
    formal = [row for row in selected if row.get("strength") == "binding"]
    proof = {item for row in formal for item in _rule_days(row["detail"], row.get("title", ""))}
    for owner, role, day in claims:
        # 明示文件名时逐项匹配。多份材料给出不同日期且无法区分时，保留待核。
        event = "end" if role == "end" else "start"
        dates = {d for name, kind, d in proof if kind == event and (not owner or name == owner)}
        if len(dates) != 1 or not day:
            return True
        bound = next(iter(dates))
        if not {"start": day == bound, "end": day == bound, "not_yet": day < bound,
                "before_not_yet": day <= bound, "already": day >= bound, "before": day > bound}.get(role):
            return True
    return bool(re.search(r"(?<!不)可(?:以)?提前(?:使用|适用)", answer) and
                any(re.search(r"(?:不能|不可|不得)提前(?:使用|适用)", row["detail"]) for row in formal))


def _web_sources(pages, answer, subjects=()):
    """模型联网读过的政府网页。摘出“答复里的数字 + 本次商品”同在的句子或表格行，后面的税率、税号核对就按这段原文来。

    整页里随便哪一行出现同一个数字不算数：税则页上别的商品的 5% 不能证明这件商品是 5%。
    """
    rates = {Decimal(n) for n in PERCENT.findall(answer)}
    codes = set(COMMODITY_CODE.findall(answer))
    subjects = [s.strip() for s in subjects if isinstance(s, str) and len(s.strip()) >= 2]

    threshold = PROCESSING_THRESHOLD.search(answer)

    def excerpt(sentence):
        if (any(name in sentence for name in subjects) and
                (any(Decimal(n) in rates for n in PERCENT.findall(sentence)) or any(code in sentence for code in codes))):
            return sentence
        # 通用门槛只摘取原文里对应的一处，不能捎带同一句中其他商品的税率。
        match = threshold and PROCESSING_THRESHOLD.search(sentence)
        return match.group() if match and "增值" in match.group() else ""
    rows = {}
    for page in pages:
        doc = {"url":page["url"], "title":page["title"], "body":page["body"], "level":"本次读取官方正文"}
        strength = document_strength(doc)
        sentences = [s.strip() for s in re.split(r"(?<=[。；;！？!?])|\n+", page["body"]) if s and s.strip()]
        if rates or codes:
            detail = " ".join(filter(None, map(excerpt, sentences)))[:600]
        else:
            detail = "".join(s for s in sentences if len(s) > 12)[:300]
        rows[page["id"]] = {"id":page["id"], "title":page["title"], "url":page["url"], "detail":detail,
                            "level":"本次联网读取官方正文" if strength == "binding" else "本次联网读取 · 参考线索",
                            "subject":"", "strength":strength}
    return rows


def _consult(key, question, plan, catalog, receipt, field=None):
    args = {name:plan[name] for name in ("subjects", "queries", "direction", "topics")}
    args["scope_topic"] = plan.get("evidenceTopic") or plan["topic"]
    processing = plan.get("processingRule")
    explicit_tax_scope = assistant_service.processing_tax_question(question)
    # 备案和主体认定并列时，即便分派只识别到主体认定，也要提供另一项手续的依据。
    if "加工增值备案" in question:
        processing = True
    elif processing is None:
        processing = bool(explicit_tax_scope or PROCESSING_TOPIC.search(question) or PROCESSING_TOPIC.search(plan.get("customerTopic", "")))
    commercial = (field is None and plan.get("action") in ("public","compare") and not plan.get("itinerary") and not processing
                  and plan.get("decisionPurpose") == "commercial" and not plan.get("policyTools")
                  and not POLICY_COMPARISON.search(question) and not EXTERNAL_FACT.search(question))
    if commercial:
        payload = {"question":question, "subject":args["scope_topic"], "subjects":plan["subjects"],
                   "sources":[], "decisionPurpose":"commercial"}
        if plan.get("policyPage"):
            policy_case_context.attach(payload,plan["policyPage"],30000)
        reply = _model(key, payload, "answer", receipt)
        advice = reply.get("answer")
        if not isinstance(advice,str) or not 1 <= len(advice) <= 440 or re.search(r"https?://|www\.|[<>]",advice,re.I):
            raise harness_runtime.HarnessUnavailable("经营建议未能完整返回，请重试。")
        return _business_advice(advice)
    catalogue_intent = plan.get("policyTools") or business_policy_tools.CODE.search(question)
    if field is None and plan.get("action") == "public" and catalogue_intent and not _archive_reference(question) and not _case_work(question):
        policy = business_policy_tools.consult(question, receipt, plan=plan, catalog_provider=lambda:catalog,
                                              topic=plan.get("customerTopic", ""))
        if policy:
            return policy
    # 关键词摘一句原文只在点名查原文或没有模型时用；有模型时由 DSH 读原文库、官方网页后作答。
    if (field is None and policy_rag_assistant.active() and plan.get("action") == "public" and not _case_work(question)
            and (not key or _archive_reference(question))):
        local = policy_rag_assistant.answer(key, question, queries=plan["queries"], topic=args["scope_topic"],
                                            receipt=receipt, model=_model)
        if local:
            return local
    evidence_mode = "retrieved"
    plain_term = not processing and DEFINITION.search(question) and not REGULATORY.search(question) and plan.get("action")!="compare"
    if plain_term:
        evidence = {"sources":[],"trace":{"queries":[],"bodiesRead":0,"citations":0}}
        evidence_mode = "explanation"
    else:
        try:
            evidence = research.collect_turn_evidence(key, question=question, catalog=catalog, **args)
        except research.ResearchUnavailable:
            evidence = research.collect_turn_evidence(None, question=question, catalog=catalog, **args)
            evidence_mode = "archive"
    sources = {row["id"]:row for row in evidence["sources"] if re.fullmatch(r"E[1-9]\d?", row["id"])}
    if plan.get("action") != "compare" and any(row.get("strength")=="binding" for row in sources.values()):
        sources = {key:row for key,row in sources.items() if row.get("strength")=="binding"}
    # 问加工增值免关税的条件或门槛：把网站依据的海关总署 158 号公告要点交给模型，让它有一条正式依据可以引用。
    if processing:
        sources = {**sources, "P158": PROCESSING_RULE}
    # 附上相关的原文要点，最终引用仍以模型选取且通过校验的资料为限。
    if re.search(r"享惠主体|财关税.{0,8}12号|琼府.{0,8}40号|[一二]线.{0,12}(?:关税|补缴|进岛|内地)|零关税.{0,10}(?:进口|二线|补税|主体|内销)", question):
        sources["P12"] = PORT_RULE
        if re.search(r"享惠主体|资格认定|主体认定|琼府.{0,8}40号", question):
            sources["P40"] = ENTITY_RULE
    bound = {"question":question, "subject":plan.get("evidenceTopic") or plan["topic"], "direction":plan["direction"],
             "subjects":plan["subjects"], "sources":[{name:str(row.get(name,""))[:800] for name in
             ("id", "title", "detail", "level", "subject","strength")} for row in sources.values()]}
    if field:
        bound["field"] = field
    needs_action = not plain_term and not plan.get("itinerary")
    if needs_action:
        bound["practicalTask"] = PRACTICAL_TASK
    if plain_term:
        bound["request"] = "用户只问一个词是什么意思。用一句日常话解释，再给具体用途或例子。省略税则、检索、单据与政策。"
    if plan.get("orderFlow"):
        bound["knownSalesDestination"]={"mainland":"卖到内地","island":"海南岛内销售","export":"出口境外"}[plan["orderFlow"]]
    if plan.get("repair"):
        bound["request"]="用户指出上一答没解决问题。这次从明确的一步做起，只追问一项决定性信息。"
    if plan.get("itinerary"):
        bound["itinerary"] = plan["itinerary"]
    if field is None and plan.get("policyPage"):
        policy_case_context.attach(bound,plan["policyPage"],30000)
    reply = _model(key, bound, "answer", receipt)
    answer, cites = reply.get("answer"), reply.get("cites")
    if isinstance(answer, str):
        # 资料编号（E1、W2）只用于 cites，客户看到的正文里不出现。
        answer = re.sub(r"\s*[（(]\s*[EWP]\d+(?:\s*[,，、]\s*[EWP]\d+)*\s*[）)]", "", answer)
        reply = {**reply, "answer": answer}
    web = _web_sources(reply.get("webPages", []), answer, plan.get("subjects") or []) if isinstance(answer, str) else {}
    passages = {row["id"]:row for row in reply.get("publicPassages", [])}
    sources.update(web)
    sources.update(passages)
    # 网页里可能写着假的“资料编号”，模型照着引用了没读过的页面：去掉这个引用，不让整条回答失败。
    if isinstance(cites, list):
        cites = [ref for ref in cites if not (isinstance(ref, str) and re.fullmatch(r"[WP]\d+", ref) and ref not in sources)]
    if (not isinstance(answer, str) or not 1 <= len(answer) <= 440 or not isinstance(cites, list) or
            len(cites) > 6 or any(not isinstance(ref,str) or ref not in sources for ref in cites) or
            re.search(r"https?://|www\.|[<>]", answer, re.I)):
        raise harness_runtime.HarnessUnavailable("助手的引用未能核实，请稍后再试。")
    selected = [sources[ref] for ref in dict.fromkeys(cites)]
    has_rule = any(row.get("strength")=="binding" for row in selected)
    # 没有正式依据时，回答里不能出现税率、税号、许可或资格的断言；有就退回核对提示，否则保留模型自己的解释。
    risky = bool(UNSOURCED_RULE.search(answer) or ABSOLUTE_ELIGIBILITY.search(answer) or COMMODITY_CODE.search(answer)
                 or REQUIREMENT_CLAIM.search(answer))
    # 一句空话（“你得查一下”）不算回答，同样退回有具体核对动作的提示。
    risky = risky or len(re.sub(r"\s","",answer)) < 20
    cumulative = plan.get("action") == "public" and _cumulative_scope(question,plan)
    correction = None
    if (processing or "加工增值" in question) and plan.get("action") != "compare":
        statement = re.sub(r"[\s*]", "", unicodedata.normalize("NFKC",answer))
        correction = _article11_correction(question,plan,statement,selected,processing and risky)
    practical = (_practical_step(reply.get("nextStep"),question,plan.get("customerTopic",""))
                 if needs_action and not has_rule and risky and not cumulative and not correction else "")
    if practical and re.search(r"如果|假如|假设|要是",question):
        practical = "按你说的假设，"+practical
    # A numerical rate must literally occur in the chosen sources, not merely a different search hit.
    if correction:
        answer, selected = correction
    elif cumulative and not has_rule and risky:
        answer, selected = _missing_evidence(plan,question), []
    elif practical:
        answer, selected = practical, []
    elif plan.get("action") == "compare":
        # Use per-commodity quotations even when all sources were found: a jointly selected
        # pair of rates is not evidence that either rate belongs to the other product.
        answer, selected = _comparison(plan, selected)
    elif plain_term:
        sentences = re.findall(r"[^。！？!?\n]+[。！？!?]?",answer)
        answer = "".join([s for s in sentences if not REGULATORY.search(s) and not UNSOURCED_RULE.search(s)][:2])
        if not answer:
            answer = "你把单据上写这个词的那一句发来，我可以结合它的用途解释。"
    elif selected and all(row.get("strength")!="binding" for row in selected) and re.search(r"海关编码|商品编号|商品编码|HS编码|税号|税率|品名",question,re.I):
        # A news/training mention cannot support a classification or a rate.
        answer, selected = _missing_evidence(plan,question), []
    elif selected and all(row.get("strength")!="binding" for row in selected):
        selected = selected[:1]
        if risky:
            answer = _context_only(plan, selected)
    elif not selected and risky:
        # Unsourced text can explain and suggest. It cannot invent a commodity code, a rate,
        # a licence requirement or an eligibility decision.
        answer = _missing_evidence(plan,question)
    supported = " ".join(row["detail"] for row in selected)
    # 加工增值门槛和商品税率即便数字相同，也必须各有依据。
    # 规则要点只说明门槛和计算公式，百分制换算和门槛都不能为商品税率背书。
    rate_sources = " ".join(row["detail"] for row in selected if row["id"] not in ("P158","P12","P40"))
    listed_rates = {Decimal(number) for number in PERCENT.findall(PROCESSING_THRESHOLD.sub("", rate_sources))}
    threshold_bound = any(row.get("strength")=="binding" and PROCESSING_THRESHOLD.search(row["detail"]) for row in selected)
    mentioned_rates = _other_rates(answer,processing and threshold_bound)
    unsupported_threshold = PROCESSING_THRESHOLD.search(answer) and not threshold_bound
    claim_text = re.sub(r"[\s*]", "", unicodedata.normalize("NFKC",answer))
    if (_asserts(ABSOLUTE_ELIGIBILITY, claim_text) or unsupported_threshold or not mentioned_rates.issubset(listed_rates) or
            not set(COMMODITY_CODE.findall(answer)).issubset(COMMODITY_CODE.findall(supported))):
        answer = _missing_evidence(plan,question)
        selected = []
    elif (processing or explicit_tax_scope or cumulative) and _processing_mismatch(claim_text,selected):
        # 有效的引用也可能与模型结论相反。仅用本次确实引用的本站公告要点纠正，不能补造来源。
        if any(row is PROCESSING_RULE for row in selected):
            selected = [PROCESSING_RULE]
            if cumulative:
                answer = ("按公告第5、7条，先确认是否由海南海关特殊监管区域、保税监管场所内企业或加工贸易企业保税进口，"
                          "再核对岛内不同备案企业的直接上下游加工关系。应汇总各家的原始进口和境内投入，避免重复计入中间品转移价。"
                          "进入内地符合条件时，仅免进口关税，进口环节增值税和消费税照章征收。")
            else:
                answer = "".join(assistant_service.PROCESSING_TAX_CHECK)
        else:
            answer, selected = _missing_evidence(plan,question), []
    if (field is None and plan.get("action") == "public" and not plain_term
            and _unverified_rule_day(answer, selected)):
        answer = "这项规定的生效或截止日期还没有核实。办理前请核对主管部门正式文件中的适用期限和实际业务日期。"
        selected = []
    if field is None and plan.get("action") == "public" and any(row is ENTITY_RULE for row in selected):
        answer, selected = _entity_timing(question, answer, selected)
    if (field is None and plan.get("action") == "public" and PROCESSING_RULE in selected
            and _asserts(_FILING_CONFLICT, re.sub(r"\s+", "", answer))):
        # 只从本轮已引用的依据中取回冲突段落，不把首次申请与海关申报混为一谈。
        dual = ENTITY_RULE in selected
        selected = [ENTITY_RULE, PROCESSING_RULE] if dual else [PROCESSING_RULE]
        answer = (("零关税享惠主体认定（琼府〔2025〕40号第8至10条）\n"+_ENTITY_APPLICATION+"\n\n" if dual else "")
                  + "加工增值备案（海关总署公告2025年第158号）\n"+_FIRST_FILING)
    trace = {**evidence["trace"], "citations":len(selected), "webPages":len(web)}
    if passages:
        trace["publicPassages"] = len(passages)
    label = ("已核对公开资料" if any(row.get("strength")=="binding" for row in selected) else "背景资料 · 适用要求待核") if selected else "尚缺直接依据"
    if selected and all(row["id"].startswith("W") for row in selected if row.get("strength")=="binding") and any(
            row.get("strength")=="binding" for row in selected):
        label = "联网查到的官方原文"
    if not selected and answer == reply.get("answer"):
        label = "一般说明 · 依据待核"
    if practical and answer == practical:
        label = "根据你提供的信息"
        if REGULATORY.search(question):
            answer += " 适用的政策条件还要按这批货另行核实。"
    if not selected and plain_term and not UNSOURCED_RULE.search(answer):
        label = "词语解释"
    result = {"answer":answer, "links":selected, "source":label, "trace":trace, "evidenceMode":evidence_mode}
    if field:
        result["materialIdeas"] = assistant_service.material_ideas(reply.get("materialIdeas"), question)
        result["candidates"] = assistant_service.confirmed_candidates(reply.get("candidates"), question)
    return result


def _organization_choices(question):
    subject=question.strip().rstrip("？?。！!").strip()
    profiles=[
        (r"[\u3400-\u9fffA-Za-z·]{2,18}(?:航空(?:公司)?|航司)",
         ("进口飞机或航材，怎么查关税？","进口机上食品或用品，先核对什么？","作为承运人，运货进出海南需要哪些单证？")),
        (r"[\u3400-\u9fffA-Za-z·]{2,18}(?:港|港口|码头|物流(?:公司)?|货运公司|船务(?:公司)?)",
         ("进口货物怎么准备报关资料？","转运时要核对哪些单证？","询问运输费用要提供哪些货物信息？")),
    ]
    if re.search(r"怎么|如何|能否|想查|有没有|运到|出口到|进口到|发往|卖到|想问",subject):
        return None
    for pattern,questions in profiles:
        if re.fullmatch(pattern,subject):
            return {"action":"clarify","topic":subject,"source":"确认问题","answer":f"你想从哪个角度了解{subject}？选一项，我按那件事往下查。",
                    "choices":[subject+question for question in questions]}
    return None


def _parts(question):
    """Split complete asks, keeping assumptions and comparative clauses with their question."""
    asks=re.compile(r"[？?]|怎么|怎样|什么|哪[些里种项个]|多少|能否|是否|可否|如何|需要|能不能")
    # 连着问的一件事（“增值率多少？够 30% 吗？”）整体交给模型；明说“另外、再问、其次”或用分号时才分开答。
    chunks=re.split(r"[；;]|(?:[，,。？?]\s*)(?=另外|还有一个问题|再问|其次)",question)
    phrases=[]
    for chunk in chunks:
        text=re.sub(r"^[，,。\s]*(?:(?:另外|还有一个问题|再问一下|再问|其次)[，,：:\s]*)?","",chunk).strip()
        if not text:
            continue
        if phrases and not asks.search(text):
            phrases[-1]+=text
        else:
            phrases.append(text)
    if len(phrases)<2 or not all(asks.search(item) for item in phrases):
        return [question]
    return phrases[:2]+([" ".join(phrases[2:])] if len(phrases)>2 else [])


def _case_work(question):
    """A catalogue row cannot answer an order calculation, an edit, or a delivery plan."""
    return bool(re.search(r"测算|算一算|省多少|减多少|能省|免多少|多少钱|毛利|利润|(?:怎么|如何)[填算]"
                          r"|回填|填入|替我填|帮我填|改(?:成|为|到|一下)|替换|录入|帮我提交|物流|找厂家|找货源"
                          r"|运费|询价|招标|投标|公司.{0,9}(?:享惠|免税资格|够不够资格)",question))


def _archive_reference(question):
    return bool(re.search(r"法规库|归档|第[〇零一二三四五六七八九十百千\d]+[条页]|哪(?:一)?[条页份]|文号|出处|原文", question))


def _resolve(key,packet,catalog_provider,receipt):
    research.remaining()
    question = packet["question"]
    # An explicit citation identifies the requested evidence even in a conversation about a company.
    if policy_rag_assistant.article_request(question):
        return policy_rag_assistant.answer(key, question, receipt=receipt)
    options=_organization_choices(packet["question"])
    if options:
        return options
    form_or_comparison = (ORDER_REFERENCE.search(question) or PAGE_REFERENCE.search(question)
                          or COMPARE_REQUEST.search(question) or _case_work(question))
    operations = business_policy_tools.select_operations(question)
    archive_request = _archive_reference(question) or packet.get("topic", "").startswith("归档法规·")
    if operations and not form_or_comparison and not archive_request:
        policy = business_policy_tools.consult(question, receipt, catalog_provider=catalog_provider)
        if policy:
            return policy
    policy_question = REGULATORY.search(question) or re.search(r"加工增值|鼓励类|封关|零关税",question)
    # Some EX export scopes are published only in attachments to the tariff
    # notice. The ordinary import schedule may legitimately have no such row.
    ex_attachment = (operations == ["provisional_scope"] and len(set(business_policy_tools.CODE.findall(question))) == 1)
    may_be_commercial = COMMERCIAL_CUE.search(question) and not POLICY_COMPARISON.search(question)
    archive_ready = policy_rag_assistant.active() and not form_or_comparison and not may_be_commercial

    def archive_answer(*, extract_only=False):
        lookup = question if ex_attachment else policy_rag_assistant.lookup_question(packet.get("topic", ""), question)
        if not lookup:
            return None
        with research.stage("archive"):
            return policy_rag_assistant.answer("" if extract_only else key, question, receipt=receipt,
                                               model=None if extract_only else _model,
                                               lookup_query=lookup if lookup != question else "",
                                               archive_thread=packet.get("topic", "").startswith("归档法规·"))
    # 法规原文库按关键词摘一句原文，只在点名查原文、查附件，或没有模型可用时先答。
    # 一般的政策问题交给 DSH 里的模型：它能读原文库、官方网页再作答，不会把专用车条款当成通用条件。
    if archive_ready and (archive_request or not key or ex_attachment):
        local = archive_answer()
        if local:
            return local
    try:
        plan=_scope(key,packet,receipt)
        if plan["action"] == "site":
            return {"action":"public", "source":"本站使用说明", "links":[],
                    "topic":plan["topic"], "answer":plan["answer"]}
        result={"action":plan["action"],"topic":plan["topic"],"links":[]}
        if plan["action"]=="order":
            result["topic"]=""
        elif plan["action"]=="clarify":
            result.update(answer=plan["clarification"] or "你想继续问刚才的话题，还是回到正在填的那批货？",
                          source="确认问题",choices=plan.get("choices",[]))
        else:
            with research.stage("catalog"):
                catalog = catalog_provider()
            result.update(_consult(key,packet["question"],plan,catalog,receipt))
        return result
    except _SiteUnavailable:
        raise
    except (research.TurnExpired, harness_runtime.HarnessUnavailable, research.ResearchUnavailable, QuotaReached) as exc:
        if isinstance(exc, research.ResearchUnavailable):
            research.note_failure("retrieval",exc.status)
        elif isinstance(exc,harness_runtime.HarnessUnavailable):
            research.note_failure("",exc.status)
        elif isinstance(exc,QuotaReached):
            research.note_failure("quota")
        # 这次模型没接通或额度用完：政策问题退回法规原文摘录，不让小助手空着；摘不到就照原样报错。
        if archive_ready and policy_question and not operations:
            scoped = research.remaining(extract=True) is not None
            with research.stage("fallback"):
                local = archive_answer(extract_only=scoped)
            research.remaining(extract=True)
            if local:
                if scoped:
                    return {**local, "fallbackReason":"deadline" if isinstance(exc, research.TurnExpired) else "unavailable"}
                return local
        raise


def turn(key, packet, catalog_provider):
    kind = packet["kind"]
    if kind=="procurement":
        return procurement_turn(packet)
    receipt = harness_runtime.dispatch_turn(packet["scene"], kind)
    result = {"ok":True, "action":kind, "receipt":receipt, "links":[]}
    if kind != "resolve":
        return result
    parts=_parts(packet["question"])
    if len(parts)==1:
        return {**result,**_resolve(key,packet,catalog_provider,receipt)}
    sections, links, choices=[],{},[]
    coverage = []
    topic=packet.get("topic","")
    for i,question in enumerate(parts,1):
        detail = {"ordinal":i}
        try:
            part={**packet,"question":question,"topic":topic}
            if i>1:
                part.pop("_policyCandidate",None)
            item=_resolve(key,part,catalog_provider,receipt)
            detail.update({key:item[key] for key in ("source","evidenceMode","fallbackReason") if item.get(key)})
            answer=item.get("answer") or "这部分要结合你正在填的订单。点下面的问题，可以接着看本单。"
            if item["action"]=="order":
                choices.append(question)
            choices.extend(item.get("choices",[]))
            for link in item.get("links",[]):
                if link.get("url"):links[link["url"]]=link
            topic=item.get("topic") or topic
        except (research.TurnExpired,harness_runtime.HarnessUnavailable,research.ResearchUnavailable) as exc:
            detail.update(source="未核实", evidenceMode="unavailable",
                          fallbackReason="deadline" if isinstance(exc, research.TurnExpired) else "unavailable")
            answer="这部分暂时没能核实。可以点下面的问题单独重试。"
            choices.append(question)
        coverage.append(detail)
        sections.append(f"{i}、{question}\n{answer}")
    reasons = {row.get("fallbackReason") for row in coverage} - {None}
    if reasons:
        result.update(evidenceMode="partial", fallbackReason="deadline" if "deadline" in reasons else "unavailable")
    return {**result,"action":"public","topic":topic,"source":"分项答复","answer":"\n\n".join(sections),
            "choices":list(dict.fromkeys(choices))[:3],"links":list(links.values())[:6],"sections":coverage}


def procurement_turn(packet):
    operation=packet["operation"]
    rows=lead_service.published_snapshot()["leads"]
    if operation=="search":
        keys=("id","title","buyer","product","region","budget","deadline","url","quantity","scenario","advice")
        rows=[{**{k:row.get(k) for k in keys},"reading":[{"point":r["point"]} for r in row.get("reading",[]) if r.get("point")],"supplierNotes":" ".join(
            s.get("note","") for s in row.get("supply",[]) if s.get("kind") not in ("route","forwarder"))} for row in rows]
    else:
        rows=[row for row in rows if row["id"]==packet["leadId"]]
        if not rows and (cached:=lead_service.published_cached_notice(packet["leadId"])):
            rows=[cached]
    bound={"operation":operation,"leadId":packet.get("leadId",""),"query":packet.get("query",""),"rows":rows}
    tool=PROCUREMENT_TOOLS[operation]
    run=harness_runtime.native_tool([str(harness_runtime.SCRIPTS / "procurement.mjs"), tool],bound,tool,14000)
    ids={r["id"] for r in rows}
    if (run.get("operation")!=operation or not isinstance(run.get("answer"),str) or not isinstance(run.get("source"),str) or
            not isinstance(run.get("links"),list) or (run.get("leadId")!="" and run.get("leadId") not in ids)):
        raise harness_runtime.HarnessUnavailable("项目来源未通过核对，请重新选择商机。")
    receipt={k:run[k] for k in ("engine","mode","modelCalls","runId","callId","usedTools","runtimeVersion")}
    return {"ok":True,"action":"procurement","receipt":receipt,**{k:run[k] for k in ("operation","leadId","answer","source","links","bid","routeLead") if k in run}}


def answer_order(key, fields, catalog):
    """Legacy field-help wire format; public text is handled by the same DSH evidence reader."""
    root = assistant_service.offline(fields)
    receipt = harness_runtime.dispatch_turn("journey", "resolve" if fields.get("product") and fields.get("question") else "scene")
    root["receipt"] = receipt
    if fields.get("question") and (policy_rag_assistant.article_request(fields["question"]) or
                                   policy_rag_assistant.active() and _archive_reference(fields["question"])):
        query = _public_text(fields["question"], 300)
        local = policy_rag_assistant.answer(key, query, receipt=receipt, model=_model)
        if local:
            return {**root, "answer":local["answer"], "sources":local["links"], "receipt":receipt,
                    "mode":"partial", "guidanceMode":"archive", "evidenceMode":local["evidenceMode"], "trace":local["trace"]}
    if not key:
        return root
    question = _public_text(fields["question"] or "这项应该怎么填？", 300)
    product = _public_text(fields.get("product", ""), 85)
    spec = _public_text(fields.get("spec", ""), 200)
    category = assistant_service.group(fields["field"])
    plan = {"topic":product or category, "subjects":[product] if product else [], "queries":[], "direction":"", "topics":[]}
    # Old clients can call this endpoint without first visiting /assistant/turn.
    # A question about another business must not inherit the active order on those clients either.
    if product and fields["question"]:
        plan = _scope(key, {"scene":"journey", "question":question, "orderProduct":product, "topic":""}, receipt)
        if plan["action"] != "order":
            result = {"ok":True, "mode":"partial", "guidanceMode":"model", "model":research.MODEL,
                      "receipt":receipt, "topic":plan["topic"], "checkedAt":stamp(), "steps":[], "documents":[],
                      "ideas":[], "questions":[], "candidates":[], "materialIdeas":[], "sources":[],
                      "trace":{"queries":[], "bodiesRead":0, "citations":0}}
            if plan["action"] == "clarify":
                return {**result, "answer":plan["clarification"]}
            read = _consult(key, question, plan, catalog, receipt)
            return {**result, "answer":read["answer"], "sources":read["links"], "trace":read["trace"],
                    "mode":"live" if read["links"] else "partial", "evidenceMode":read["evidenceMode"]}
        if not plan["subjects"]:
            plan["subjects"] = [product]
    field = {"name":category, "spec":spec, "stage":fields.get("stage",""),
             "missing":fields.get("missing",[]), "method":assistant_service.method(fields["field"])[0],
             "context":fields.get("context",{})}
    read = _consult(key, question, plan, catalog, receipt, field)
    root.update(answer=read["answer"], sources=read["links"], trace=read["trace"],
                mode="live" if read["links"] else "partial", guidanceMode="model", checkedAt=stamp(),
                model=research.MODEL, steps=[], evidenceMode=read["evidenceMode"],
                materialIdeas=read["materialIdeas"], candidates=read["candidates"])
    checks = assistant_service.evidence_checks(fields)
    if checks:
        root["materialIdeas"] = []
        root["documents"] = [assistant_service.method(fields["field"])[1]]
    return assistant_service.case_actions(assistant_service.apply_checks(root, checks), fields)


def answer_inquiry(key, inquiry, catalog):
    product = inquiry.get("product") or inquiry.get("company","")
    spec = inquiry.get("spec","")
    if inquiry["subject"] == "company":
        spec = "企业全称：" + inquiry["company"]
    fields = assistant_service.context({"product":product[:85], "spec":spec, "question":inquiry["question"],
                                        "field":"company" if inquiry["subject"]=="company" else "product"})
    return {**answer_order(key, fields, catalog), "subject":inquiry["subject"]}

