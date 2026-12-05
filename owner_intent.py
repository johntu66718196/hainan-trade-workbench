"""Classify site-editing intent using only finite, non-identifying signals."""
import re

import research

# The old client sent one sentence. It is reduced locally to the same vocabulary
# and never included in model payloads, prompts, receipts or error messages.
FEATURES = {
    "self": r"我自己|我想.{0,4}(?:练|做题)|给我出|让我练|陪我|帮我做|我只想",
    "own_order": r"(?:这笔|这批|本单|订单|工单|测算).{0,5}草稿|我的测算|测算记录|本次测算|(?:仅|只)(?:改|算|填|处理).{0,3}(?:本单|本次测算|这笔|这单|这批)",
    "negated": r"(?:先别|别|不要|不用|不想).{0,8}(?:改|加|出题|编|发布|更新)",
    "public": r"大家|所有人|今后|以后.{0,12}(?:用户|客户|大家|填)|访客|学员|全站|每个客户|每个人|人人看|谁填",
    "inventory": r"(?:查看|列出|打开|管理|找出|翻出).{0,9}(?:网站草稿|发布记录|网站内容|我的草稿)|^我的草稿与发布$",
    "classroom": r"课堂|课程|题库",
    "page": r"网站|页面|平台|采购页|工序页|测算页|判断页|料件页",
    "exercise": r"练习|做题|一道题|出题|编题|教学题|一题|题目|一道.{0,16}题",
    "checklist": r"核对项|检查项|核对清单|检查清单|资料清单|逐项核对",
    "note": r"填写说明|字段说明|旁注|旁边|大白话|白话|顺手看到|看得懂|词义",
    "write": r"添|增加|加|放|补|挂|写|出题|编|提醒|做成|留一|看见|看到|旁边.{0,8}(?:解释|说明|提示)",
    "refer": r"这个|这一条|这项|进去|上去|刚才那",
    "style": r"颜色|色调|主色|字体|动画速度|背景|布局|登录方式|法定税率|法定门槛|海关公式",
    "meaning": r"怎么理解|什么意[思义]|是啥|指什么|怎么填|为什么|怎么计算",
}
PROMPT = """根据已抽取的信号判断是否请求给网站添加公开内容。输入只含有限语义标签。仅返回 JSON {"intent":"..."}。order 是咨询、自己的练习或订单，exercise 是为课堂编题，checklist 是可重复使用的核对事项，field_note 是页面词义或填写提示，clarify 是改动的用途尚不清楚，unsupported 是不支持的页面、样式或法定规则修改。classroom 表示地点，self 表示自己的学习；public 才明确面向别的用户。"""

def signals_for(question):
    return {name for name, pattern in FEATURES.items() if re.search(pattern, question)}

def candidates(signals):
    if signals & {"negated", "own_order"} or ("self" in signals and "public" not in signals):
        return ("order",)
    if "inventory" in signals:
        return ("inventory",)
    shared = bool(signals & {"public", "page", "classroom"})
    if shared and "style" in signals:
        return ("unsupported",)
    if not shared or "write" not in signals:
        return ("clarify",) if {"refer", "write"} <= signals else ("order",)
    allowed = [kind for tag, kind in (("note","field_note"), ("checklist","checklist"), ("exercise","exercise")) if tag in signals]
    if allowed:
        return (*allowed, "clarify", "order")
    return ("clarify", "order", "unsupported")

def fallback(question):
    return candidates(signals_for(question))[0]

def classify(key, payload):
    if not isinstance(payload, dict):
        raise ValueError("请再说一次你想做什么。")
    if set(payload) == {"signals"} and isinstance(payload["signals"], list):
        supplied = payload["signals"]
        if len(supplied) > len(FEATURES) or any(not isinstance(v,str) or v not in FEATURES for v in supplied):
            raise ValueError("请重新选择这次操作。")
        signals = set(supplied)
    elif set(payload) == {"question"} and isinstance(payload["question"], str) and 1 <= len(payload["question"].strip()) <= 500:
        signals = signals_for(payload["question"])
    else:
        raise ValueError("请再说一次你想做什么。")
    allowed = candidates(signals)
    kind = allowed[0]
    if key and len(allowed) > 1:
        try:
            result = research.ask_json(key, PROMPT, {"signals": sorted(signals)}, max_tokens=40)
            if isinstance(result,dict) and result.get("intent") in allowed:
                kind = result["intent"]
        except (RuntimeError, OSError, ValueError, TypeError):
            pass
    return {"ok": True, "intent": kind}
