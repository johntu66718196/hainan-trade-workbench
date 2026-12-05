"""Give the tutor a published lesson and just the learning question the visitor submitted."""
from decimal import Decimal
from functools import lru_cache
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit

from harness_runtime import HarnessUnavailable, run_classroom


COURSE = Path(__file__).with_name("classroom-curriculum.json")

CODE_WORDS = re.compile(r"编码|税号|商品码|税则号|统计号|海关号|HS|HTS|TARIC|tariff code", re.I)
CODE_SCOPE = re.compile(r"几位|位数|多少位|几个数字|[\d零一二两三四五六七八九十]+\s*位|完整|全码|照(?:搬|抄)|沿用|通用|直接(?:拿|用|写|填)|同一套|一样|通行|几码|多少码|是多少|是啥|选哪个号|具体(?:税号|编码)|给(?:出|我).{0,8}(?:税号|编码)|\bdigits?\b|\bfull\b", re.I)
RATE_WORDS = re.compile(r"税率|关税|进口税|tariff rate|duty rate|customs duty", re.I)
RATE_SCOPE = re.compile(r"多少|确切|具体|实际|适用几|几个点|百分之|[%％]|税率(?:是|为|有)\d|税率是几|明年|后年|未来|20\d{2}年|latest|exact|how much", re.I)
CODE_CLAIM = re.compile(r"[\d零一二两三四五六七八九十]+\s*(?:位|[- ]?digits?\b)", re.I)
HS_PREFIX = re.compile(r"(?:前|HS\s*(?:的)?|国际(?:通用)?)[6六]\s*位|[6六]位\s*(?:HS|国际通用)", re.I)
PERCENT = re.compile(r"[\d]+(?:\.\d+)?\s*%|百分之[\d零一二两三四五六七八九十百点.]+|(?:零|免)税率")
ACTUAL_CODE = re.compile(r"(?:HS|HTS|税号|编码|归入)\s*(?:为|是|[:：])?\s*\d[\d. -]{2,}\d(?!\d|年)", re.I)


def _scope(question, lesson_id):
    q = unicodedata.normalize("NFKC", question)
    code = bool(CODE_SCOPE.search(q) and (CODE_WORDS.search(q) or
                lesson_id == "hs" and re.search(r"几位|位数|几码|几个数字|多少位|\bdigits?\b", q, re.I)))
    course_math = re.search(r"题(?:设|内|中|给)|本题|这道题|课堂示例|(?:假设|假定|给定)税率", q)
    rate = bool(RATE_WORDS.search(q) and RATE_SCOPE.search(q) and not course_math)
    return code, rate


def _grounding(question, code, rate):
    parts, refs, followups = [], [], {}
    if code:
        japan = bool(re.search(r"日本|Japan|\bJP\b", question, re.I))
        if japan:
            parts.append("不能照抄另一市场的完整编码。日本海关现行申报用九位商品统计编码，由六位 HS 加三位日本国内码组成，进出口的国内细分可能不同。其他市场的细分须另外核对。")
            refs.append("jp-codes")
        else:
            parts.append("仅凭另一市场的完整编码不能直接申报。同一版 HS 的前六位国际协调。各市场自行细分，本课没有核实你所问目的地的完整编码和位数。")
        parts.append("请按实际进出口方向，在申报地海关当期税则中查对应商品。")
        refs.append("wco-hs")
        followups.update(goods="有哪些材料、功能或用途能把这件货与相邻税目区别开？", features="规格书里的商品描述和税目注释能一一对应吗？")
    if rate:
        parts.append("本课没有这笔交易在指定日期的有效税率。需要在进口地官方税则中核对税号、原产地、协定及附加措施。")
        if "wco-hs" not in refs:
            refs.append("wco-hs")
        followups.update(date="能用正式公布且覆盖申报日的税则表核对吗？", origin="有哪份原产证明可用于核对协定待遇？")
    return {"statement":"".join(parts), "sourceIds":refs, "followups":followups}


@lru_cache(maxsize=1)
def catalogue():
    course = json.loads(COURSE.read_text(encoding="utf-8-sig"))
    return ({row["id"]: row for row in course["lessons"]},
            {row["id"]: row for row in course["sources"]})


def _animation(lesson, request):
    phase = request.get("phase")
    if phase is None and "setting" not in request and "saleTenths" not in request:
        return ""
    if phase not in ("explore", "practice"):
        raise ValueError("请选择有效的课堂环节。")
    if phase == "practice":
        if "saleTenths" in request or "setting" in request:
            raise ValueError("练习题不接收演示数值。")
        return "正在作答本题。"
    display = lesson.get("rehearsal", {})
    if lesson["id"] == "hainan-value" and "setting" not in request:
        value = request.get("saleTenths", "")
        if value.isascii() and value.isdigit() and len(value) == 3 and 750 <= int(value) <= 810:
            sale = Decimal(value) / 10
            added = sale - 60
            rate = round(added * 100 / 60, 2).normalize()
            position = "已达到价格门槛，仍须核对其余享惠条件。" if sale >= 78 else f"距门槛还差 {78-sale:f} 万元内销价。"
            return f"课堂演示，内销价 {sale:f} 万元，进口及境内料件 50＋10＝60 万元。加工增值率＝({sale:f}－60)÷60×100%＝{rate:f}%。内销价达到 78 万元时比例为 30%。{position}"
    elif request.get("setting") in ("0", "1") and "saleTenths" not in request:
        states = display.get("states", [])
        if len(states) == 2:
            label, value, measure, meaning = states[int(request["setting"])]
            return f"课堂演示，已选择「{label}」。{measure}为{value}。{meaning}"
    raise ValueError("请在当前演示中选择有效的数值或选项。")


def validate_request(request):
    allowed = {"lessonId", "action", "choiceId", "question", "variantId", "phase", "saleTenths", "setting", "publishedId", "revision"}
    if (not isinstance(request, dict) or set(request) - allowed
            or any(not isinstance(value, str) for value in request.values())
            or request.get("action") not in ("hint", "explain")):
        raise ValueError("请从课堂里选择课程和辅导方式。")
    question = request.get("question", "").strip()
    if len(question) > 240 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", question):
        raise ValueError("请将学习问题缩短到 240 字以内。")
    if re.search(r"[\w.+-]+@[\w.-]+|1[3-9]\d{9}|(?:订单号|合同编号|银行账号|身份证|信用代码|客户名称|手机号)|有限公司|我们(?:公司|这批|的订单)|(?:本票|这单|这票|本批).{0,20}(?:客户|实付|报价|成交)", question):
        raise ValueError("请改问通用的课堂问题。报价、订单、企业和联系信息留在本机。")
    if "publishedId" in request or "revision" in request:
        if (not re.fullmatch(r"[0-9a-f]{32}",request.get("publishedId","")) or
                not re.fullmatch(r"[1-9][0-9]{0,8}",request.get("revision","")) or
                request.get("phase")!="practice" or request.get("variantId")):
            raise ValueError("请重新打开已发布的练习。")
    return question


def guide(key, request, published_lookup=None):
    question=validate_request(request)
    lessons, sources = catalogue()
    lesson = lessons.get(request.get("lessonId"))
    if lesson is None:
        raise ValueError("本节课已更新，请重新打开课程。")
    animation = _animation(lesson, request)
    exercise = lesson
    if request.get("variantId"):
        exercise = next((item for item in lesson.get("practice", [])
                         if item["id"] == request["variantId"]), None)
        if exercise is None:
            raise ValueError("请选择本节课中的练习。")
    if request.get("publishedId"):
        published=published_lookup(request["publishedId"],int(request["revision"])) if published_lookup else None
        if not published or published.get("lessonId")!=lesson["id"] or not published.get("options"):
            raise ValueError("这道练习已更新或撤回，请返回课程地图。")
        exercise={**published,"takeaway":published["explanation"],
                  "hint":"从题设与依据中找出真正影响此题结论的事实。"}
    choice = next((row for row in exercise["options"] if row["id"] == request.get("choiceId")), None)
    if request.get("choiceId") and choice is None:
        raise ValueError("请选择本题列出的选项。")
    ref_ids = exercise.get("sourceIds", lesson["sourceIds"])
    code, rate = _scope(question, lesson["id"])
    boundary = _grounding(question, code, rate) if code or rate else None
    if boundary:
        ref_ids = list(dict.fromkeys([*boundary["sourceIds"], *ref_ids]))
    references = [sources[ref] for ref in ref_ids]
    if not references or any(urlsplit(ref["url"]).scheme != "https" for ref in references):
        raise HarnessUnavailable("本课来源暂时不可用，请先查看讲义。")
    material = {name: lesson[name] for name in ("title", "jurisdiction", "asOf", "explanation")}
    if request.get("publishedId"):
        material.update(title=exercise["title"],explanation=exercise["explanation"])
    material.update(scenario=exercise["scenario"], question=exercise["question"],
                    hint=exercise.get("hint", lesson["hint"]),
                    options=[row["text"] for row in exercise["options"]],
                    references=[{name: ref[name] for name in ("issuer", "title", "locator")}
                                for ref in references])
    if animation:
        material["animation"] = animation
    if choice:
        material["selectedAnswer"] = choice["text"]
        if request["action"] == "explain":
            material["selectedFeedback"] = choice["feedback"]
    context = {"action": request["action"], "studentQuestion": question, "material": material}
    if boundary:
        context["boundary"] = boundary
    run = run_classroom(key, context)
    guidance = run["guidance"]
    if boundary:
        # In a country/date-specific answer the model selects the follow-up after
        # reading the source. Jurisdiction and legal numbers come from reviewed text.
        if guidance not in boundary["followups"]:
            raise HarnessUnavailable("教练未选出有依据的追问，请再试一次。")
        guidance = boundary["statement"] + boundary["followups"][guidance]
    else:
        # An ordinary open question can elicit an unsolicited national code or rate.
        # Compare complete rates and exclude distractors from the set of true claims.
        answer = unicodedata.normalize("NFKC", guidance)
        known = unicodedata.normalize("NFKC", " ".join([lesson["explanation"], exercise["scenario"], exercise["takeaway"], animation]))
        verified_rates = {n.replace(" ", "") for n in PERCENT.findall(known)}
        rates = PERCENT.findall(answer)
        unsourced_rate = any(v.replace(" ", "") not in verified_rates for v in rates)
        unexplained_length = CODE_CLAIM.search(HS_PREFIX.sub("", answer)) or ACTUAL_CODE.search(answer)
        if unexplained_length or unsourced_rate:
            safe = _grounding(question, bool(unexplained_length), unsourced_rate)
            guidance = safe["statement"]
            references = [sources[k] for k in safe["sourceIds"]]
    source = {name: references[0][name] for name in ("title", "url", "issuer", "locator")}
    return {"ok": True, "engine": "deepseek-harness", "guidance": guidance,
            "source": source, "sources": references,
            "receipt": {"id": run["runId"], "tools": run["usedTools"],
                        "version": run["runtimeVersion"]}}
