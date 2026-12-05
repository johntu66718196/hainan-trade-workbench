"""The public coach receives business events, while quotation values stay in the browser."""

import re
import unicodedata

import classroom_service

from harness_runtime import HarnessUnavailable, run_classroom, run_coach


FIELDS = {
    "topic": {"cost", "process", "ingredient"},
    "mode": {"branch", "teach"},
    "event": {"open", "change", "answer"},
    "choice": {"none", "cost", "eligibility", "both", "use_case", "recheck"},
    "basis": {"example", "order"},
}
OUTCOMES = {
    "cost": {"saving", "loss", "even", "unknown"},
    "process": {"blocked", "unconfirmed", "unknown"},
    "ingredient": {"discarded", "retained", "unknown"},
}
PROCESS_SOURCE = {
    "title": "海关总署公告 2025 年第 158 号 · 第十一条",
    "url": "https://cws.mofcom.gov.cn/swcjzc/art/2025/art_aed05e0d9ef34930ad1ccfaffb7baac5.html",
}
INGREDIENT_SOURCE = {
    "title": "海关总署公告 2025 年第 158 号 · 第四条计价公式",
    "url": PROCESS_SOURCE["url"],
}


PRACTICE_SELECTIONS = {
    "ingredient": {"unknown": "尚未选择配石归属", "discarded": "这盒配石全部用于另一批首饰", "retained": "这盒配石全部镶在本批首饰上"},
    "process": {"unknown": "尚未作答", "pack": "试选仅换包装或贴标", "make": "试选另有制造加工",
                "blocked": "选择仅换包装或贴标", "unconfirmed": "选择另有制造加工，有关条件仍需核实"},
    "cost": {"unknown": "尚未作答", "saving": "本次试算净省", "loss": "本次试算多花", "even": "本次试算持平"},
}
PRACTICE_PHASES = {"question": "正在读题，尚未提交", "edit": "正在试改练习条件", "result": "已查看该次选择的结果"}
REFERENTS = {"none": "", "mount": "境内金托", "side": "境内配石", "center": "进口主石"}
PRIVATE_QUESTION = re.compile(
    r"[\w.+-]+@[\w.-]+|1[3-9]\d{9}|https?://|有限公司|集团公司|(?:合同|订单|银行|客户|信用|身份证)(?:号|编号|账户|账号|名称|代码)|我(?:们)?(?:公司|司|这单|的订单)|\d{7,}|"
    r"[\d一二两三四五六七八九十百千万][\d,.，一二两三四五六七八九十百千万]*\s*(?:块钱|元|美元|人民币)|[\x00-\x1f]", re.I)
LESSONS = {
    "ingredient": ("珠宝料件归属", "主石是本例首饰的主要宝石，题设按进口料件计 10 万元。金托是固定宝石的金属底座，题设在境内采购并用于本批，计 1 万元。配石是衬托主石的附属宝石，整盒 6,000 元，须按实际耗用归属。售价 14.5 万元。若配石用于另一单，本批料件 11 万元、增值率约 31.82%；若全用于本批，料件 11.6 万元、增值率 25%。本例无海南自产扣除。领料单、生产记录、采购凭据共同说明归属和计价。"),
    "cost": ("同价交付下的净成本", "比较同一批、同一售价、同一交付条件的成本。净节省等于可减基础关税减去新方案相对基准增加的非关税成本。新增费用和可减关税相等时持平。调整运费会影响成本优势，但未单独改变其他享惠条件。真实成本和试填金额均留在用户的浏览器中。"),
    "process": ("微小加工与其他工序", "例题假设账面增值达到 35%。仅换包装、贴标签属于题内微小处理情形，账面达到门槛也不能据此免进口关税。实际另有制造仍须进一步检查具体加工、企业备案、增值率和贸易措施。"),
}


def public_practice(body):
    required = {"practice", "phase", "selection", "choice", "basis", "previous", "question"}
    if set(body) != required or not all(isinstance(v, str) for v in body.values()):
        raise ValueError("请从当前练习提问。")
    topic = body["practice"]
    if (topic not in LESSONS or body["selection"] not in PRACTICE_SELECTIONS[topic]
            or body["phase"] not in PRACTICE_PHASES or body["previous"] not in REFERENTS
            or body["choice"] not in {"none", "eligibility", "cost"} or body["basis"] not in FIELDS["basis"]
            or topic == "ingredient" and (body["basis"] != "example" or body["choice"] != "none")
            or topic != "ingredient" and body["previous"] != "none"):
        raise ValueError("请返回当前练习重试。")
    q = unicodedata.normalize("NFKC", body["question"]).strip()
    if not 1 <= len(q) <= 240 or PRIVATE_QUESTION.search(q):
        raise ValueError("请用简短的课堂问题提问，实际报价请填在你自己的测算里。")
    return {**body, "question": q}


def discuss(key, event):
    topic = event["practice"]
    # Questions outside this example can use the same published lessons and their jurisdiction checks.
    question = event["question"]
    other = next((lesson for lesson, pattern in (("hs", r"税号|归类|商品编码|税则|日本|欧盟|美国海关"), ("origin", r"原产地|原产证明"), ("valuation", r"完税价格|估价"))
                  if re.search(pattern, question)), None)
    if other:
        return classroom_service.guide(key, {"lessonId": other, "action": "hint", "question": question})
    title, explanation = LESSONS[topic]
    source = {"ingredient": INGREDIENT_SOURCE, "process": PROCESS_SOURCE}.get(topic)
    detail = {"title": title, "jurisdiction": "海南自由贸易港", "explanation": explanation,
              "phase": PRACTICE_PHASES[event["phase"]], "selectedAnswer": PRACTICE_SELECTIONS[topic][event["selection"]],
              "judgment": {"none": "未选判断", "eligibility": "选择影响免税资格", "cost": "选择影响整批成本"}[event["choice"]],
              "previousSubject": REFERENTS[event["previous"]], "references": [source] if source else [],
              "scope": "直接回答题内疑问，使用两三段清晰的中文。超过讲义的结论请指出需要核对的材料。数量比例换算金额须对应相同单价，等级或单价不同要分项计价。"}
    run = run_classroom(key, {"action": "explain" if event["phase"] == "result" else "hint",
                              "studentQuestion": event["question"], "material": detail})
    guidance = checked_text(run.get("guidance"))
    response = {"ok": True, "engine": "deepseek-harness", "guidance": guidance, "receipt": {"id": run["runId"]}}
    if source:
        response["source"] = source.copy()
    return response


def checked_text(value):
    if not isinstance(value, str) or not 6 <= len(value.strip()) <= 1200 or value.strip(" 。！!，,") in {"请确认", "请核实", "请继续", "建议核实", "请核对", "收到"}:
        raise HarnessUnavailable("本次未取得完整讲解。")
    return value.strip()


def public_event(body):
    if isinstance(body, dict) and 'practice' in body:
        return public_practice(body)
    if not isinstance(body, dict) or body.keys() != FIELDS.keys() | {"outcome"}:
        raise ValueError("请使用本页助手选项提交，金额和自由文本保留在本机。")
    for name, choices in FIELDS.items():
        if not isinstance(body[name], str) or body[name] not in choices:
            raise ValueError("这项助手选项已失效，请刷新后重试。")
    outcome = body["outcome"]
    if not isinstance(outcome, str) or outcome not in OUTCOMES[body["topic"]]:
        raise ValueError("变化结果与当前问题不匹配。")
    answering = body["event"] == "answer"
    if answering != (body["choice"] != "none") or (answering and body["mode"] != "teach"):
        raise ValueError("请先打开练习，再选择你的判断。")
    if answering and ((body["topic"] == "ingredient") != (body["choice"] in {"use_case", "recheck"})):
        raise ValueError("所选答案与当前练习不符。")
    return body.copy()


def guide(key, event):
    if 'practice' in event:
        return discuss(key, event)
    result = run_coach(key, event)
    guidance = checked_text(result.get("guidance"))
    response = {"ok": True, "engine": "deepseek-harness", "guidance": guidance.strip()}
    if event["topic"] == "process":
        response["source"] = PROCESS_SOURCE.copy()
    elif event["topic"] == "ingredient":
        response["source"] = INGREDIENT_SOURCE.copy()
    # run_coach verifies the UUID, installed version and completed tool call.
    response["receipt"] = {"id": result["runId"], "version": result["runtimeVersion"], "tools": result["usedTools"]}
    return response
