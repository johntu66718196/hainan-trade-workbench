"""Create source-bound classroom exercises. The caller authenticates every owner operation."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import hashlib
import json
import logging
from pathlib import Path
import re
import sqlite3
import unicodedata
from uuid import uuid4

from classroom_service import catalogue
import harness_runtime


class Conflict(ValueError):
    """The requested transition no longer applies to the stored revision."""


# The model chooses an instructional problem and writes a fictional situation. The
# answer key and rules always come from a reviewed concept, never model assertions.
# Each row contains lesson, matching cues, problem, missing evidence, sound response,
# tempting alternatives, and the reason that makes the correct response defensible.
CONCEPTS = {
    "classification": ("hs", "归类|税号|编码|规格书|HS", "怎么确认商品编码",
        "供应商表格只给了品名，规格书和实际交付状态还没有核齐。",
        "先用规格书核对结构、用途和交付状态，再查申报地税目与注释。",
        "直接使用同名商品上一次的完整税号。", "选一个税率最低的相邻税号。",
        "归类以实际货物和适用税则为依据。相同品名可能覆盖不同结构和用途。"),
    "origin": ("origin", "原产|发货地|转运|产地|协定", "从哪里发货就在哪里原产吗",
        "运输单写着中转港，但采购档案还缺生产地和加工资料。",
        "核实实际生产加工、适用协定及原产证明，再判断优惠待遇。",
        "将最后一个发货港直接填为原产地。", "用供应商的注册地替代原产证明。",
        "运输路线与原产资格分别核对。产品特定规则和证明要求取决于适用协定。"),
    "valuation": ("valuation", "估价|完税价格|包装费|发票外|计税价格", "发票外的费用要怎么核",
        "供应商的货物发票和买方支付的包装费用分别列示。",
        "先核对买方实际承担、已否计入成交价格及客观可量化金额。",
        "把货物发票上出现的金额当作唯一依据。", "把已含在发票价内的包装费再加一次。",
        "检查应计费用时要有客观、可量化的数据，同时避免漏记与重复计入。"),
    "rate": ("duty", "税率|税则|最惠国|暂定", "应当依据哪一栏税率",
        "报价单列出两个候选税率，却未注明适用日期或原产地。",
        "先确定申报日、税号及原产待遇，再核对有效税则和特殊措施。",
        "直接选两栏中数值较低的一栏。", "沿用上一批不同原产地货物的税率。",
        "税率栏各有适用条件。两个数字本身无法证明哪一栏适用于这一票。"),
    "documents": ("declaration", "申报|装箱单|单证|数量|报关|发票", "单据不一致时先做什么",
        "发票与装箱单数量不一致，仓库还有一张实际交付记录。",
        "先对照实物、交付记录和单据，查清差异后按实际情况申报。",
        "采用较少的数量以降低申报价值。", "把两个数量取平均并直接申报。",
        "申报应与实际货物和必要单据相符。数量差异需要可复核的解释。"),
    "remedies": ("remedies", "反倾销|反补贴|贸易救济|加征|保障措施", "听说有贸易措施，该先查什么",
        "采购听说目的地正在调查同类货物，尚未核对对应公告。",
        "查进口地正式措施公告的产品、来源、企业范围及实施时间。",
        "把行业传闻直接当作已生效的税率。", "因为没有收到供应商通知就认定不受措施影响。",
        "调查线索与已实施的征税措施各有依据。实际适用范围和日期须看主管机关公告。"),
    "materials": ("hainan-value", "金托|配石|领料|耗用|另一(?:笔|张|批)|归属|材料归集|料件归集", "哪份材料真正属于本批",
        "同一采购单覆盖两批成品，仓库记录尚未与这批货的领料明细逐项核对。",
        "按本批实际领用、耗用和规定的计价口径，与领料单及材料清单核对。",
        "将同一采购单上的全部材料都记到本批。", "把留给下一批要用的材料在本批也计一次。",
        "这道题只判断料件归属。领用批次和材料清单决定哪部分需要进入本批测算，享惠仍需其他证据。"),
    "value": ("hainan-value", "增值率|加工增值|门槛|分母|30[%％]", "本批加工增值率怎么算",
        "课程按同一批货物、相同计价口径演练。暂不考虑自产扣除和上下游累计。",
        "按同批内销价和政策计价的进口、境内采购料件计算，并核实各项口径。",
        "用销售毛利率直接代替加工增值率。", "只要营业收入比上年增长，就视为本批达标。",
        "加工增值率以本批内销价和相应料件价格计算。达到比例后仍需核对主体、工艺、备案和例外。"),
    "process": ("hainan-conditions", "工艺|组装|包装|贴标|组装|实质加工|能否免|免关税|减免|备案|享惠", "工序与享惠资格还缺哪些证据",
        "企业只有拟在岛内作业的名称，尚未提供工艺记录、主体备案和本批适用情况。",
        "核对实际作业、企业及产品备案、价格条件和例外，再形成条件判断。",
        "只看到在海南作业便认定整票货物获准免税。", "把工业园入驻证明当作本票享惠回执。",
        "岛内作业名称不足以判定免税；应核对实际工序与政策适用条件。"),
    "eu": ("eu", "欧盟|TARIC|德国", "欧盟税则查询还要补什么",
        "团队只查到一个 TARIC 条目，就准备给进口客户报含税交付价。",
        "核对商品和来源对应的欧盟措施，再向进口成员国核实国内税费。",
        "将 TARIC 查询结果当成全部本地税费清单。", "把其他成员国的增值税直接填入本票。",
        "共同税则与成员国征收的国内税费需要分别核对。"),
    "us": ("us", "美国|HTS|USITC|CBP", "改到美国申报时怎么查",
        "手中只有另一市场的完整申报码，还没有对照美国税则细分。",
        "按货物状态核对当期 HTSUS、相关注释和附加措施，必要时查询裁定。",
        "把上一市场的完整编码照搬到美国申报。", "把产品的商标或商品名当作完整归类结论。",
        "目的地的国内细分和附加措施须核对。已有编码可以做检索线索。"),
    "comparison": ("comparison", "成本|节省|盈亏|运费|少缴|省钱", "少缴关税后整批实际省多少",
        "按同一客户售价和交付数量比较，海南加工和运输费用与原方案不同。",
        "用条件成立时可免的进口关税扣除海南新增成本，按原方案同批总成本计算降幅。",
        "把客户售价调高的部分都算作成本下降。", "把可减关税直接当成整批净节省。",
        "成本对比使用同一销售和交付条件。增减的加工、运输等成本会改变净收益。"),
}

# The journey used to have fifteen pages; the overview and the six eligibility
# questions (old 6-12) now share page 6, so cost is 7 and the report 8.
# Checklists published before that still carry old page numbers 9-13, which
# no new checklist uses, so they can be told apart and moved on read.
def journey_page(page):
    return page if page<=8 else 6 if page<=12 else page-6

# Site owners can add evidence prompts at these existing stages. These entries
# are presentation data; no draft has access to any calculation or eligibility flag.
CHECKLISTS = {
    "import": (2,"进口料件","value",[
        ("批次与实际用量是否对应","对照进口清单、本批材料清单和领料单，记录零件或原料的实际归属。"),
        ("金额及币种是否能追溯","查原币发票、运保费分摊和折算凭据，注明尚待确认的费用。")]),
    "domestic": (3,"境内采购料件","materials",[
        ("采购项目属于哪一批","用采购、收货和领料记录将这批货与其他生产批次分开。"),
        ("采购金额是否重复归集","对照发票和用量台账，同一批料用于多批成品时记录分摊口径。"),
        ("单据是含税总价吗，运保费是否另付","查发票上的增值税率，再核对运费和保险费。已包含的费用不用重复添加，另付的费用按单据分列。")]),
    "sale": (4,"内销价格","value",[
        ("成交价是否对应同批成品","核对数量、规格、交付条件和本批合同。"),
        ("费用与价格口径是否一致","查正式报价、发票及价外费用的处理依据。")]),
    "filing": (6,"企业产品及料件备案","process",[
        ("实际加工主体与资料抬头能否对应","核对主体全称和记录的有效期间。"),
        ("本批成品和料件是否在记录范围内","对照当前有效的产品、料件、工序资料和批次清单。")]),
    "process": (6,"加工工序","process",[
        ("海南实际做了哪些工序","取得流程卡、生产工单或生产记录，将每道工序同本批货物逐项对应。"),
        ("加工前后发生了哪些可观察的变化","核对投入料件和交付成品的规格、形态与用途，区别制造环节和包装环节。"),
        ("现场记录能否追溯到本批","用批次、日期和既有检验或交付记录交叉核对。")]),
    "exceptions": (6,"例外与贸易措施","remedies",[
        ("措施的货物与来源范围是什么","对照料件及成品的商品描述、税号和原产地。"),
        ("公告是否覆盖业务日期","保存正式公告、附件、实施日期及排除范围。")]),
    "comparison": (7,"整批成本比较","comparison",[
        ("两个报价是否在同一交付条件下","对照同品、同量、同客户售价及物流服务范围。"),
        ("少缴关税与新增费用是否分开","列出基础进口关税及两地加工、物流的差额，保留报价和税票依据。")])
}

# Field notes only add copy beside an existing input. Dictionary keys travel
# between the authoring service and the form; instructions never become HTML.
FIELD_NOTES = {
    "金托": ("domestic",3,"境内采购","jewelry","hainan-value",
        "金托就是固定宝石的金属底座，比如戒指上托住宝石的那一圈。如果金托在国内买，这里只加这批首饰实际用掉的那部分，按不含增值税的到厂金额填。"),
    "配石": ("domestic",3,"境内采购","jewelry","hainan-value",
        "配石就是主石旁边用来搭配的小宝石。查一下领料单，只把国内购买、确实镶在这批首饰上的配石算进来。留给下一批的先放一边。"),
    "完税价格": ("imported",2,"进口料件","all","valuation",
        "完税价格是海关计算进口关税时采用的货物价值。看同批进口单据里的计税价格，再按这批成品实际用掉的料件数量分摊。"),
    "含税采购": ("domestic",3,"境内采购","all","hainan-value",
        "发票是含税总价时，选“我有单据总价”，按发票填增值税率。运保费已含的不用再加，另付的分别填。核对折算出的不含增值税到厂金额，再用于本批。"),
}


# These are reviewed product instructions, independent of classroom lessons and page numbers.
# Keep the target stable across text updates so that a withdrawn hint stays withdrawn.
EXPORT_HINTS = {
    "export_scope": (1, ("scopeA","scopeB"), "报价只到港，怎么选范围？",
        "只报到港就选“只到港或中转点”。补齐到约定交货点的费用和天数后，再按全程比较。",
        "EXP-SCOPE-01", "到港价和到港天数都缺少末段，直接按送仓全程比较会低估费用和时间。"),
    "export_received": (1, ("advance","later"), "预付比例能当作已收款吗？",
        "预付比例只用于试算，实收按到账记录填。确认没收到填 0，尚未核实先留空。其余实收不含预付。",
        "EXP-RECEIVED-01", "约定预付比例不能证明已到账，后续实收再加上已填预付会重复计入。"),
}


# The client has a fixed focus mapping. Never put a selector, an action or an order in a draft.
TRADE_GUIDES = {
    "funding_cash": (1, ("funds",), "手头的钱已经含首款，怎么填？",
        "手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。",
        "CASH-01", "虚构双屏核对中，首款是否另计会让周转结论从有余转为不足。不能据此推断真实用户频次。"),
    "exchange_fixed": (1, ("fixed",), "这笔已到账的外币算确定了吗？",
        "只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。",
        "FX-01", "虚构分批折算复核中，已收未换与已换会得到不同的目标毛利结论。不能当作实际收款记录。"),
}
HINT_CATALOGS={"export":EXPORT_HINTS,"guidance":TRADE_GUIDES}
HINT_KINDS={"export":"export_hint","guidance":"trade_guide"}
HINT_CHANNELS={"export_hint":"exportHints","trade_guide":"tradeGuides"}


def _hint(catalog,target):
    version,fields,title,text,evidence,reason=HINT_CATALOGS[catalog][target]
    return {"kind":HINT_KINDS[catalog],"target":target,"version":version,"fields":list(fields),
            "title":title,"explanation":text,"evidenceId":evidence,"evidenceReason":reason}


def _approved_hint(doc):
    target=doc.get("target")
    # JSON comparisons distinguish a boolean supplied in place of version 1.
    return isinstance(target,str) and any(doc.get("kind")==HINT_KINDS[catalog] and target in records
        and _json(doc)==_json(_hint(catalog,target)) for catalog,records in HINT_CATALOGS.items())


def _export_review(missing):
    return {"total":len(EXPORT_HINTS),"remaining":len(missing),
            "next":_hint("export",missing[0]) if missing else None}


def _field_note_term(instruction):
    if not re.search(r"填写说明|字段说明|旁边.{0,5}(?:解释|说明|提示)|填.{0,15}(?:旁边|旁).{0,6}解释",instruction):
        return None
    terms=[term for term in FIELD_NOTES if term in instruction]
    if len(terms)!=1:
        raise ValueError("一次可以给一个词加说明。现在支持境内采购页的金托、配石、含税采购，以及进口料件页的完税价格。")
    term=terms[0]
    if "页" in instruction and FIELD_NOTES[term][2]+"页" not in instruction and "每页" not in instruction:
        raise ValueError(f"现有的“{term}”说明适合放在{FIELD_NOTES[term][2]}页。请指定这个位置。")
    return term


def _field_note(term):
    field,page,section,audience,lesson_id,text=FIELD_NOTES[term]
    lessons,sources=catalogue()
    lesson=lessons[lesson_id]
    return {"kind":"field_note","term":term,"field":field,"page":page,"section":section,"audience":audience,
            "title":term+"的填写说明","explanation":text,"lessonId":lesson_id,
            "sourceIds":list(lesson["sourceIds"]),"sources":[sources[k] for k in lesson["sourceIds"]],
            "asOf":lesson["asOf"],"jurisdiction":lesson["jurisdiction"]}


def _workflow(instruction):
    intent=re.search(r"核对项|核查项|检查项|核查清单|核对清单|检查清单|资料清单|核对事项|补证清单|核对点|工单清单",instruction)
    if not intent or (re.search(r"练习|教学题",instruction) and not re.search(r"页|主线|工单",instruction)):
        return None
    for slot, pattern in [
        ("process","工序|工艺|组装|装配"),("domestic","境内采购|境内料件|国内料件"),("import","进口料件|进口材料"),
        ("filing","备案"),("exceptions","例外|反倾销|贸易措施|贸易救济"),("comparison","成本|运费|净省"),
        ("sale","内销价|成交价")]:
        if re.search(pattern,instruction):return slot
    raise ValueError("请说明核对项要放在进口料件、境内采购、内销价格、备案、加工工序、例外或整批成本中的哪一步。")


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def _payload(value, allowed):
    if not isinstance(value, dict) or set(value)-set(allowed):
        raise ValueError("请求字段有误，请从站长工作台重新提交。")


def _text(value, low, high):
    if not isinstance(value, str):
        raise ValueError("请用文字描述希望练习的问题。")
    text = unicodedata.normalize("NFKC", value).strip()
    if not low <= len(text) <= high or re.search(r"<\s*[/!?A-Za-z]|[\x00-\x08\x0b\x0c\x0e-\x1f]", text):
        raise ValueError(f"请使用 {low} 至 {high} 字的纯文字。")
    return text


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",",":"), sort_keys=True)


def _digest(doc):
    return hashlib.sha256(_json(doc).encode()).hexdigest()


def _stored(row):
    exercise=json.loads(row["exercise"])
    item=dict(id=row["id"], revision=row["revision"], status=row["status"], instruction=row["instruction"],
                mode=row["mode"], modeLabel=row["mode_label"], exercise=exercise,
                kind=exercise.get("kind","exercise"),validation=json.loads(row["validation"]), updatedAt=row["updated_at"])
    if item["kind"]=="workflow_checklist":item["checklist"]=exercise
    return item


@contextmanager
def _database(path):
    path=Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    con=sqlite3.connect(path,timeout=10)
    con.row_factory=sqlite3.Row
    try:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS exercise (
          id TEXT PRIMARY KEY, request_key TEXT UNIQUE, revision INTEGER NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('draft','published','withdrawn')),
          instruction TEXT NOT NULL, mode TEXT NOT NULL, mode_label TEXT NOT NULL,
          exercise TEXT NOT NULL, validation TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit (
          id TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL,
          evidence TEXT NOT NULL, PRIMARY KEY(id,revision)
        );
        CREATE TABLE IF NOT EXISTS studio_command (
          request_key TEXT PRIMARY KEY, id TEXT NOT NULL, expected_revision INTEGER NOT NULL,
          operation TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS studio_review (
          request_key TEXT PRIMARY KEY, result TEXT NOT NULL
        );
        """)
        yield con
        con.commit()
    finally:
        con.close()


def _audit(con, identifier, revision, action, time, evidence):
    con.execute("INSERT INTO audit VALUES(?,?,?,?,?)",(identifier, revision, action, time, _json(evidence)))


def _topic(instruction):
    scores={k:len(re.findall(row[1],instruction,re.I)) for k,row in CONCEPTS.items()}
    return max(scores, key=scores.get) if any(scores.values()) else None


def _subject(instruction):
    # Explicitly quoted subjects can include a model number or an entirely new product name.
    match=re.search(r'[《「“"]([^》」”"。！？?，,\n]{1,36})[》」”"]', instruction)
    if match and _safe_subject(match[1],instruction):
        return match[1]
    for pattern in (r"为([\w\-·]{2,32}?)出一道",r"出一道([\w\-·]{2,32}?)的(?:商品归类|原产地|成本比较|加工增值)",
                    r"(?:增加|新增|加入|添加)(?:一组|一份)?([\w\-·]{2,32}?)的(?:工艺|工序|进口|采购|成本|备案|核对|资料)",
                    r"(?:用|针对|关于|围绕|以|进口|面向)([\w\-·]{2,32}?)(?:为例|为题|的|在海南|进口|做|来|出|设计|生成|练习|核对|试算|，|,|。|$)",
                    r"([\w\-·]{2,28}?)(?:的)?(?:归类|原产地|加工增值率|进口估价)"):
        match=re.search(pattern,instruction)
        if match and _safe_subject(match[1],instruction) and not re.search(r"请|出一道|做一题|编一题|练习|生成|给课堂|设计|关于|针对",match[1]):
            return match[1]
    return "本批货物"


def _safe_subject(value,instruction):
    return isinstance(value,str) and 1<=len(value)<=36 and (value=="本批货物" or value in instruction) and bool(
        re.fullmatch(r"[\u3400-\u9fffA-Za-z0-9][\u3400-\u9fffA-Za-z0-9 \-·（）()]{0,35}",value)) and not re.search(
        r"免税|免关税|税率|获准|http|脚本|运行代码|官方认证|必然",value,re.I)


def _named_subject(instruction, preferred):
    extracted=_subject(instruction)
    if preferred in {"本批货物","本批产品","这批货物","某产品","货物","产品","料件","零件","商品"}:
        return extracted
    # A model may select only one member of the contrast named by the author.
    if preferred in extracted and re.search("与|和|及|以及",extracted):
        return extracted
    return preferred


def _premise(value):
    text=_text(value,0,76)
    if not text:return ""
    if not re.fullmatch(r"[\u3400-\u9fffA-Za-z0-9，,、：:。；;（）()\-· ]+",text):
        raise ValueError("invalid premise")
    # Keep neutral facts such as a mismatch between a packing list and an invoice.
    # Do not let a trailing model-supplied recommendation change the approved rule.
    claims=re.compile(r"税|法律|第.{0,6}条|获准|海关|合规|符合政策|合法|许可|备案|注册|已通过|无需|保证|肯定|必须|必定|豁免|认定|反倾销|退税|加征|官方|免征|可直接|资格|享惠|关号|货号|\d{4,}")
    neutral=[p.strip() for p in re.split("[，,。；;]",text) if p.strip() and not claims.search(p) and len(p.strip())>=5]
    if not neutral:raise ValueError("unverified premise")
    return "，".join(neutral)+"。"


def _plan(instruction,key,slot=None):
    lessons,sources=catalogue()
    fallback=CHECKLISTS[slot][2] if slot else _topic(instruction)
    packet={"instruction":instruction,"subjectHint":_subject(instruction),"mode":"workflow_checklist" if slot else "exercise","concepts":[{"id":k,"topic":v[2],"basis":v[7],
            "sources":[sources[s]["title"] for s in lessons[v[0]]["sourceIds"]]} for k,v in CONCEPTS.items()]}
    if slot:packet["concepts"]=[c for c in packet["concepts"] if c["id"]==fallback]
    mode_label="按已核教案在本地编排，本次没有调用在线创作。"
    if key:
        try:
            run=harness_runtime._run_agent(key,packet,"author.mjs","read_authoring_basis")
            plan=json.loads(run["guidance"])
            if (not isinstance(plan,dict) or set(plan)!={"concept","product","approach","detail"}
                    or plan["concept"] not in {c["id"] for c in packet["concepts"]} or not isinstance(plan["product"],str)
                    or plan["approach"] not in ("evidence","mistake","change")):
                raise ValueError("invalid plan")
            # Free prose is limited to an explicitly fictional operational premise. All legal claims,
            # documents, rates, arithmetic, answers and citations are compiled on the server.
            plan["detail"]=_premise(plan["detail"])
            plan["product"]=_named_subject(instruction,plan["product"]) if _safe_subject(plan["product"],instruction) else packet["subjectHint"]
            return plan,"harness","关税小助手已读取预审教案并生成草稿。",{"run":run["runId"],"tool":run["usedTools"],"version":run["runtimeVersion"]}
        except (harness_runtime.HarnessUnavailable, ValueError, TypeError, KeyError):
            mode_label="在线创作本次未取得可验证的结果，已按现有教案在本地编排。"
    if not fallback:
        raise ValueError("目前的教案无法为这个主题提供依据。可以具体指定商品归类、原产地、估价、加工增值、申报或成本比较等问题。")
    approach="mistake" if re.search(r"纠错|误区|错误|陷阱",instruction) else "change" if re.search(r"变化|调整|改成|情景变",instruction) else "evidence"
    return {"concept":fallback,"product":_subject(instruction),"approach":approach,"detail":""},"local",mode_label,{}


def _amount(instruction, labels, signed=False):
    instruction=re.sub(r"(?<=\d),(?=\d{3}(?:\D|$))","",instruction)
    match=re.search("(?:"+labels+r")(?:价格|金额|价)?\s*(?:为|是|=|:)?\s*([+-]?[0-9]+(?:\.\d{1,2})?)\s*(万)?\s*元",instruction)
    if not match: return None
    try: n=Decimal(match[1])*(10000 if match[2] else 1)
    except InvalidOperation: return None
    return n if abs(n)<=Decimal("999999999999") and (signed or n>=0) else None


def _rmb(amount):
    return format(amount,",f").rstrip("0").rstrip(".") if "." in format(amount,"f") else format(amount,",f")


_DOMESTIC=r"(?:境内|国内)(?:采购)?(?:料件|材料)"
_GROSS=r"(?<!不)含\s*(?:价内)?(?:增值税|税|\d+(?:\.\d+)?\s*%)|价税合计|税后价"


def _domestic_basis(instruction,amount):
    if not re.search(_GROSS,instruction):
        return amount,""
    # Only an explicit rate bound to the domestic line can be used. Other lines
    # and unallocated freight need a separated amount from the document tool.
    prompt="请分别注明未税内销价和境内采购到厂净额。含税采购请紧跟金额注明增值税率、运费和保险费是否已含。"
    text=re.sub(r"\s+|(?<=\d),(?=\d{3}(?:\D|$))","",instruction)
    rate=r"(\d{1,3}(?:\.\d{1,6})?)%"
    line=re.search(_DOMESTIC+r"(?:价格|金额|价)?(?:为|是|=|:)?\d+(?:\.\d{1,2})?万?元[,、(]?"
                   +r"含(?:(?:增值税|税)"+rate+r"|"+rate+r"增值税)\)?",text)
    if (not line or amount is None or len(re.findall(_DOMESTIC,text))!=1
            or len(re.findall(_GROSS,text))!=1 or re.search("另付|另计|不含税|未含|未税|不含增值税",line[0]+text[line.end():].split("内销")[0])
            or not re.match(r"[,、]?(?:运保费|运费[、和及与]?保险费)(?:均|都)?已含",text[line.end():])):
        raise ValueError(prompt)
    vat=Decimal(line[1] or line[2])
    if vat>100:raise ValueError(prompt)
    net=(amount*100/(100+vat)).quantize(Decimal(".01"),rounding=ROUND_HALF_UP)
    return net,f"境内采购含税总价 {_rmb(amount)} 元，含 {_rmb(vat)}% 增值税，运保费已含。按 {_rmb(amount)} ÷ (1 + {_rmb(vat)}%) 折为 {_rmb(net)} 元。"


def _numeric(instruction,concept):
    # Only integer/decimal numbers explicitly supplied with currency units are reused.
    if concept=="value":
        imp=_amount(instruction,"进口(?:料件|材料|原料)")
        domestic=_amount(instruction,_DOMESTIC)
        sale=_amount(instruction,"内销|成交|售价")
        basis=""
        if any(n is not None for n in (imp,domestic,sale)):
            domestic,basis=_domestic_basis(instruction,domestic)
            if basis and None in (imp,sale):
                raise ValueError("请同时列出进口料件金额、境内未税到厂金额和未税内销价。")
        if None not in (imp,domestic,sale) and imp+domestic>0:
            base=imp+domestic
            rate=(sale-base)*100/base
            rounded=rate.quantize(Decimal(".01"),rounding=ROUND_HALF_UP)
            number=f"{rounded:.2f}%"
            boundary="按未取整的结果达到价格门槛" if (sale-base)*100>=base*30 else "按未取整的结果低于价格门槛"
            scope=f"假设同一批进口料件 {_rmb(imp)} 元、境内采购料件 {_rmb(domestic)} 元、内销价 {_rmb(sale)} 元，均按规定计价，且无累计和自产扣除。"
            return basis+scope,"按这三笔金额，如何计算增值率？",f"以全部料件 {_rmb(base)} 元为分母，结果约 {number}。",f"（{_rmb(sale)} − {_rmb(base)}）÷ {_rmb(base)} × 100% ≈ {number}，{boundary}。其他资格条件仍需逐项核对。"
    if concept=="comparison":
        duty=_amount(instruction,"可减关税|可免关税|少缴关税|假设关税")
        extra=_amount(instruction,"新增成本|额外成本|多付运费",signed=True)
        if duty is not None and extra is not None:
            net=duty-extra
            result=f"整批净省 {_rmb(net)} 元" if net>0 else (f"整批多花 {_rmb(-net)} 元" if net<0 else "整批成本持平")
            change=f"海南额外成本增加 {_rmb(extra)} 元" if extra>=0 else f"海南其他成本减少 {_rmb(-extra)} 元"
            return f"假设享惠成立、可少缴进口关税 {_rmb(duty)} 元，{change}，两方案售价及其他条件一致。","这一批的净成本差额是多少？",result+"。",f"可少缴关税减去新增成本，结果为 {result}。这是教学假设下的净成本差额。"
    return None


def _compile(plan,instruction,slot=None):
    concept=plan["concept"];lesson_id,_,title,scenario,correct,wrong1,wrong2,reason=CONCEPTS[concept]
    lesson,source_map=catalogue()
    refs=lesson[lesson_id]["sourceIds"]
    subject=plan["product"]
    if slot:
        page,section,_,entries=CHECKLISTS[slot]
        checks=[dict(id="check"+str(i),text=text,evidence=hint) for i,(text,hint) in enumerate(entries,1)]
        if slot=="process" and re.search(r"阀门|阀体|球阀|调节阀",subject+" "+instruction):
            checks.append(dict(id="valve-assembly",text="阀门装配内容和交付状态是否明确",
                evidence="用装配图、料件清单和生产工单比对阀体、内件等的实际来源及装配地点；如实际做过检验，可附对应批次的检验记录。"))
        elif plan["detail"]:
            checks.append(dict(id="example",text="类似情形在本批是否发生",
                evidence="创作时的示例情境为“"+plan["detail"].rstrip("。")+"”。如与实际情况相符，请记录本批对应凭据。"))
        heading=section+"资料核对" if subject=="本批货物" else f"{subject} · {section}核对"
        return dict(kind="workflow_checklist",page=page,lessonId=lesson_id,title=heading,
                    checks=checks,scope="这些问题帮助整理材料，勾选仅表示已核对资料，不改变享惠条件或测算结果。",
                    sourceIds=list(refs),sources=[source_map[k] for k in refs],asOf=lesson[lesson_id]["asOf"])
    prompts={"evidence":"要判断这一票，先做哪件事？","mistake":"同事要直接沿用旧单。你会怎样改正？","change":"需要重新评估这笔业务，你会先核对哪一项？"}
    question=prompts[plan["approach"]]
    numeric=_numeric(instruction,concept)
    if numeric: scenario,question,correct,reason=numeric
    rows=[(correct,reason),(wrong1,"这项选择跳过了用于判断本题的关键条件。"+reason),
          (wrong2,"沿用这种做法会使结论缺少依据。"+reason)]
    position=int(hashlib.sha256((instruction+concept).encode()).hexdigest()[:8],16)%3
    rows=rows[position:]+rows[:position]
    options=[dict(id=k,text=text,feedback=feedback) for k,(text,feedback) in zip("abc",rows)]
    heading=title if subject=="本批货物" else f"{subject} · {title}"
    return {"kind":"exercise","lessonId":lesson_id,"title":heading,"scenario":"教学假设。"+("本题货物为"+subject+"。" if subject!="本批货物" else "")+
            (plan["detail"].rstrip("。，,")+"。" if plan["detail"] else "")+scenario,
            "question":question,"options":options,"correctOptionId":next(o["id"] for o in options if o["text"]==correct),
            "explanation":reason,"sourceIds":list(refs),"sources":[source_map[k] for k in refs],
            "asOf":lesson[lesson_id]["asOf"],"jurisdiction":lesson[lesson_id]["jurisdiction"]}


def _validate(exercise):
    if not isinstance(exercise,dict) or not isinstance(exercise.get("kind","exercise"),str):
        raise ValueError("草稿类型无效，请重新核对。")
    if exercise.get("kind") in HINT_CHANNELS:
        if not _approved_hint(exercise):
            raise ValueError("出口提示的依据、文字或位置已变化，请重新核对。")
        effect=("由访客点击后定位当前字段，不跳页、不改值、不存单" if exercise["kind"]=="trade_guide"
                else "仅显示提示，不修改订单或对外正文")
        return {"ok":True,"checks":["已核对出口步骤、字段和依据",effect],
                "digest":_digest(exercise)}
    lessons,sources=catalogue()
    lesson=lessons.get(exercise.get("lessonId"))
    options=exercise.get("options",[])
    if not lesson or exercise.get("sourceIds")!=lesson["sourceIds"] or exercise.get("sources")!=[sources[k] for k in lesson["sourceIds"]]:
        raise ValueError("所据教案及来源已变化，请重新生成后预览。")
    if exercise.get("kind")=="field_note":
        term=exercise.get("term")
        if term not in FIELD_NOTES or exercise!=_field_note(term):
            raise ValueError("这条说明的文字或填写位置有变，请重新预览。")
        findings=["已核对字段与页面","只在测算适用货物时显示","金额仍以客户填写的为准"]
    elif exercise.get("kind")=="workflow_checklist":
        checks=exercise.get("checks",[])
        if (journey_page(exercise.get("page") if isinstance(exercise.get("page"),int) else -1) not in {p[0] for p in CHECKLISTS.values()} or not 2<=len(checks)<=5
                or len({c["id"] for c in checks})!=len(checks) or not all(c.get("text") and c.get("evidence") for c in checks)):
            raise ValueError("核对事项或页面位置无效。")
        findings=["显示在已有业务步骤","每项附可核对的证据提示","勾选不影响测算与资格结论"]
    elif (exercise.get("kind","exercise")!="exercise" or len(options)!=3 or {o.get("id") for o in options}!={"a","b","c"} or len({o.get("text") for o in options})!=3
        or exercise.get("correctOptionId") not in {"a","b","c"}
        or not exercise.get("scenario","").startswith("教学假设。")
        or not all(isinstance(s,str) and s.strip() for s in [exercise.get("title"),exercise.get("question"),exercise.get("explanation"),
                                                            *(o.get("feedback") for o in options)])):
        raise ValueError("草稿题面或来源已经变化，请重新生成后预览。")
    else:
        findings=["三个不同选项且只有一个正确答案","教学假设与企业实况分开","讲解及引用来自当前预审教案"]
    return {"ok":True,"checks":findings,"digest":_digest(exercise)}


def _request_key(payload):
    rid=payload.get("requestId")
    if rid is not None and (not isinstance(rid,str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}",rid)):
        raise ValueError("本次请求标记无效。")
    return rid


def _cas(payload):
    _payload(payload,("id","revision","requestId"))
    identifier=payload.get("id"); revision=payload.get("revision")
    if not isinstance(identifier,str) or not re.fullmatch("[a-f0-9]{32}",identifier) or type(revision) is not int or revision<1:
        raise ValueError("请带上工坊中显示的练习标识及版次。")
    return identifier,revision


def propose(path,key,payload):
    _payload(payload,("instruction","requestId"))
    instruction=_text(payload.get("instruction"),4,500)
    private = r"[\w.+-]+@[\w.-]+|(?<!\d)1[3-9]\d{9}(?!\d)|客户(?:名称|全称|底价)|合同(?:编号|号)|订单编号|银行账号|信用代码|身份证|(?:真实|实际)(?:采购价|报价|合同价)|(?:API.?KEY|口令|密钥|密码|令牌)\s*[:=：]|\bsk-[A-Za-z0-9_-]{12,}"
    private_identity = re.search(r"项目(?:代号|编号)|客户(?:是|叫)|供应商(?:是|叫)|有限公司",instruction)
    actual_price = re.search(r"(?:运费|单价|实际售价|实际货款).{0,5}[\d一二两三四五六七八九十百千万]",instruction)
    fictional = re.search(r"虚构|假设|模拟|题设|教学例题|示例金额",instruction)
    if re.search(private,instruction,re.I) or private_identity or (actual_price and not fictional):
        raise ValueError("请移除客户、合同、账户及实际报价信息。可以用教学假设和商品名称描述要创作的内容。")
    rid=_request_key(payload)
    def existing(con):
        row=con.execute("SELECT * FROM exercise WHERE request_key=?",(rid,)).fetchone() if rid else None
        if row and row["instruction"]!=instruction: raise Conflict("这一请求标记已用于另一份教学说明。")
        return {"ok":True,"item":_stored(row)} if row else None
    if rid:
        with _database(path) as con:
            previous=existing(con)
            if previous:return previous
    if re.search(r"(?:修改|改写|篡改|取消|调低|降低|改成|设为).{0,8}(?:法定门槛|海关公式|法定税率)|(?:法定门槛|海关公式|法定税率).{0,8}(?:改为|改成|调到)",instruction):
        raise ValueError("工坊支持编写课堂练习和流程核对项，法定门槛与测算公式由已核政策维护。")
    term=_field_note_term(instruction)
    if term:
        plan,mode,label,receipt={"term":term},"reviewed","已从校对过的填写说明中起草。",{}
        exercise=_field_note(term)
    else:
        slot=_workflow(instruction)
        plan,mode,label,receipt=_plan(instruction,key,slot)
        exercise=_compile(plan,instruction,slot)
    validation=_validate(exercise)
    identifier,at=uuid4().hex,_now()
    with _database(path) as con:
        con.execute("BEGIN IMMEDIATE")
        previous=existing(con)
        if previous:return previous
        con.execute("INSERT INTO exercise VALUES(?,?,1,'draft',?,?,?,?,?,?)",
            (identifier,rid,instruction,mode,label,_json(exercise),_json(validation),at))
        _audit(con,identifier,1,"propose",at,{"mode":mode,"plan":plan,"receipt":receipt,"digest":validation["digest"]})
        return {"ok":True,"item":_stored(con.execute("SELECT * FROM exercise WHERE id=?",(identifier,)).fetchone())}


def _review_content(target):
    if target in FIELD_NOTES:
        return _field_note(target)
    plan={"concept":CHECKLISTS[target][2],"product":"本批货物","approach":"evidence","detail":""}
    return _compile(plan,"",target)


def _missing(con,catalog=None):
    # Even withdrawn topics are deliberate owner choices. A page can host several distinct checks.
    if catalog in HINT_CATALOGS:
        # Read only the immutable creation receipts. A later template change cannot revive a target.
        missing=dict.fromkeys(HINT_CATALOGS[catalog])
        for row in con.execute("SELECT evidence FROM audit WHERE action='propose'"):
            evidence=json.loads(row["evidence"])
            if evidence.get("catalog")==catalog:
                missing.pop(evidence.get("target"),None)
        return list(missing)
    missing=dict.fromkeys([*CHECKLISTS,*FIELD_NOTES])
    for row in con.execute("SELECT exercise FROM exercise"):
        doc=json.loads(row["exercise"])
        if doc.get("kind")=="field_note":
            missing.pop(doc["term"],None)
        elif doc.get("kind")=="workflow_checklist":
            texts={check["text"] for check in doc["checks"]}
            for target,(page,_,_,entries) in CHECKLISTS.items():
                # The first two prompts also identify older, shorter checklists on this page.
                if page==journey_page(doc["page"]) and all(text in texts for text,_ in entries[:2]):
                    missing.pop(target,None)
    return list(missing)


def _review_plan(key,missing,hints=None,catalog=None):
    if not missing:
        return [],"complete","每项都已有记录，已撤回的内容保持撤回。",{}
    guidance=catalog=="guidance"
    if guidance and not all(isinstance(doc.get(k),str) and doc[k].strip()
                            for doc in hints.values() for k in ("evidenceId","evidenceReason")):
        return [],"hold","核对依据不完整，本轮暂不起草。",{}
    if key:
        # Never pass the inventory, instructions, owner session or order data to the planner.
        candidates=[]
        for target in missing:
            if hints is not None:
                doc=hints[target]
                candidates.append({"id":target,"title":doc["title"],"fields":list(doc["fields"]),
                    "content":doc["explanation"],"version":doc["version"],
                    "evidenceId":doc["evidenceId"],"evidenceReason":doc["evidenceReason"]})
                continue
            doc=_review_content(target)
            candidates.append({"id":target,"title":doc["title"],"page":doc["page"],
                "content":doc.get("explanation") or doc["checks"],
                "sources":[s["title"] for s in doc["sources"]]})
        try:
            packet={"candidates":candidates}
            if hints is not None:packet["catalog"]=catalog
            run=harness_runtime._run_agent(key,packet,"improve.mjs","read_site_coverage")
        except harness_runtime.ReplyFormatError as exc:
            raise ValueError("未能核实改进计划。") from exc
        except harness_runtime.HarnessUnavailable:
            pass
        else:
            plan=json.loads(run["guidance"])
            if not isinstance(plan,dict) or set(plan)!={"targets","reason"}:
                raise ValueError("未能核实改进计划。")
            targets=plan["targets"]
            if (not isinstance(targets,list) or len(targets)>(1 if guidance else 3) or any(t not in missing for t in targets)
                    or len(set(targets))!=len(targets)):
                raise ValueError("改进计划包含重复或未开放的项目。")
            reason=_text(plan["reason"],1,96)
            if guidance and re.search(r"https?://|[<>]",reason,re.I):
                raise ValueError("请用纯文字说明选择理由。")
            mode="hold" if guidance and not targets else "harness"
            return targets,mode,reason,{"run":run["runId"],"tool":run["usedTools"],"version":run["runtimeVersion"]}
    if guidance:
        return [],"hold","助手暂时无法对照审核依据，本轮不按目录顺序代选。",{}
    if hints is not None:
        return missing[:3],"local","已按本机核过的出口提示顺序检查。",{}
    return missing[:3],"local","在线规划不可用，已按本地核对清单和填写说明的顺序检查。",{}


def _review_response(con,result):
    # A lost response may be retried after a draft was already published or withdrawn.
    items=[_stored(con.execute("SELECT * FROM exercise WHERE id=?",(i,)).fetchone()) for i in result["ids"]]
    catalog=result.get("catalog")
    response={"ok":True,"items":items,"mode":result["mode"],"reason":result["reason"],
              "remaining":len(_missing(con,catalog)),"total":len(CHECKLISTS)+len(FIELD_NOTES)}
    if catalog in HINT_CATALOGS:
        response.update(catalog=catalog,total=len(HINT_CATALOGS[catalog]))
    return response


def improve(path,key,payload):
    """One owner-initiated pass. Only validated drafts may be written, never a publication."""
    _payload(payload,("requestId","catalog"))
    catalog=payload.get("catalog")
    if "catalog" in payload and (not isinstance(catalog,str) or catalog not in HINT_CATALOGS):
        raise ValueError("请从站长工作台选择已开放的检查范围。")
    rid=_request_key(payload)
    if not rid:
        raise ValueError("请带上本次检查标记。")
    def previous(con):
        row=con.execute("SELECT result FROM studio_review WHERE request_key=?",(rid,)).fetchone()
        if not row:return None
        result=json.loads(row[0])
        if result.get("catalog")!=catalog:
            raise Conflict("本次检查标记已用于另一份目录，请重新检查。")
        return _review_response(con,result)
    with _database(path) as con:
        saved=previous(con)
        if saved:return saved
        missing=_missing(con,catalog)
    # The model may be slow. Do not hold the writer lock while planning.
    hints={target:_hint(catalog,target) for target in missing} if catalog else None
    targets,mode,reason,receipt=_review_plan(key,missing,hints,catalog)
    with _database(path) as con:
        con.execute("BEGIN IMMEDIATE")
        saved=previous(con)
        if saved:return saved
        current=_missing(con,catalog)
        result={"ids":[],"mode":mode,"reason":reason,"at":_now(),"receipt":receipt}
        if catalog:result["catalog"]=catalog
        # Another scan may already have drafted or withdrawn the single selected target.
        if catalog=="guidance" and not current:
            result.update(mode="complete",reason="每项都已有记录，已撤回的内容保持撤回。")
        elif catalog=="guidance" and targets and targets[0] not in current:
            result.update(mode="hold",reason="选中的提示已有记录，本轮未代选其他项目。")
        for target in targets:
            if target not in current:continue
            # Validate the exact snapshot considered by the planner against the current registry.
            doc=hints[target] if hints is not None else _review_content(target)
            validation=_validate(doc)
            identifier,at=uuid4().hex,_now()
            con.execute("INSERT INTO exercise VALUES(?,NULL,1,'draft',?,?,?,?,?,?)",
                (identifier,"站内检查 · "+doc["title"],mode,reason,_json(doc),_json(validation),at))
            evidence={"target":target,"mode":mode,"receipt":receipt,"digest":validation["digest"]}
            if catalog:
                evidence.update(catalog=catalog,evidenceId=doc["evidenceId"],version=doc["version"])
            _audit(con,identifier,1,"propose",at,evidence)
            result["ids"].append(identifier)
        con.execute("INSERT INTO studio_review VALUES(?,?)",(rid,_json(result)))
        return _review_response(con,result)


def _transition(path,payload,origin,target,action):
    identifier,rev=_cas(payload)
    rid=_request_key(payload)
    with _database(path) as con:
        con.execute("BEGIN IMMEDIATE")
        row=con.execute("SELECT * FROM exercise WHERE id=?",(identifier,)).fetchone()
        if not row:raise KeyError("没有这道练习。")
        if rid:
            prior=con.execute("SELECT id,expected_revision,operation FROM studio_command WHERE request_key=?",(rid,)).fetchone()
            if prior and tuple(prior)!=(identifier,rev,action):
                raise Conflict("该请求标记已被另一项操作使用。")
            if prior:return {"ok":True,"replayed":True,"item":_stored(row),"appliedRevision":rev+1}
        if row["revision"]!=rev or row["status"]!=origin:raise Conflict("练习状态或版次已变化，请刷新后再操作。")
        digest=json.loads(row["validation"]).get("digest")
        exercise=json.loads(row["exercise"])
        if action!="withdraw" and _validate(exercise)["digest"]!=digest:
            raise Conflict("草稿校验与预览时不同，请重新生成。")
        if action!="withdraw" and exercise.get("question")=="按这三笔金额，如何计算增值率？":
            expected=_numeric(_text(row["instruction"],4,500),"value")
            if (not expected or not exercise["scenario"].endswith(expected[0])
                    or exercise["explanation"]!=expected[3]):
                raise Conflict("原始金额和草稿的计价口径有出入，请核对税费并重新生成。")
        if target=="published":
            note=json.loads(row["exercise"])
            if note.get("kind")=="field_note":
                others=con.execute("SELECT exercise FROM exercise WHERE status='published'")
                if any(item.get("kind")=="field_note" and item.get("term")==note["term"] for item in
                       (json.loads(other["exercise"]) for other in others)):
                    raise Conflict("这个词已有生效的填写说明。需要替换时，请先撤回旧版。")
        at=_now()
        if target:
            con.execute("UPDATE exercise SET revision=revision+1,status=?,updated_at=? WHERE id=? AND revision=?",(target,at,identifier,rev))
            _audit(con,identifier,rev+1,action,at,{"digest":digest})
            if rid:con.execute("INSERT INTO studio_command VALUES(?,?,?,?)",(rid,identifier,rev,action))
        return {"ok":True,"item":_stored(con.execute("SELECT * FROM exercise WHERE id=?",(identifier,)).fetchone())}


def validate(path,payload):
    return _transition(path,payload,"draft",None,"validate")


def publish(path,payload):
    return _transition(path,payload,"draft","published","publish")


def withdraw(path,payload):
    return _transition(path,payload,"published","withdrawn","withdraw")


def _published_object(value):
    # A malformed record must not block unrelated public content or expose the damaged text.
    try:
        data=json.loads(value)
    except (json.JSONDecodeError,UnicodeDecodeError,TypeError):
        data=None
    if isinstance(data,dict) and isinstance(data.get("kind","exercise"),str):
        return data
    logging.getLogger(__name__).warning("已跳过无法核对的站内发布记录。")
    return None


def _is_hint(doc):
    return doc.get("kind") in HINT_CHANNELS or any(k in doc for k in ("evidenceId","evidenceReason","target"))


def public_list(path):
    result={"ok":True,"exercises":[],"checklists":[]}
    if not Path(path).exists():return result
    with _database(path) as con:
        rows=con.execute("SELECT id,revision,exercise,validation FROM exercise WHERE status='published' ORDER BY updated_at DESC").fetchall()
        for row in rows:
            doc=_published_object(row["exercise"])
            if not doc:continue
            if _is_hint(doc):
                # An approved template must still be the one the owner reviewed for this record.
                validation=_published_object(row["validation"])
                if (validation and validation.get("ok") is True and _approved_hint(doc)
                        and _digest(doc)==validation.get("digest")):
                    hint={key:doc[key] for key in ("kind","target","title","explanation","fields","version")}
                    channel=HINT_CHANNELS[doc["kind"]]
                    result.setdefault(channel,[]).append(dict(hint,id=row["id"],revision=row["revision"]))
                continue
            item=dict(doc,id=row["id"],revision=row["revision"])
            channel={"workflow_checklist":"checklists","field_note":"fieldNotes"}.get(item.get("kind"),"exercises")
            if isinstance(item.get("page"),int):item["page"]=journey_page(item["page"])
            result.setdefault(channel,[]).append(item)
        return result


def get_published(path,identifier,revision):
    if not Path(path).exists():return None
    with _database(path) as con:
        row=con.execute("SELECT exercise FROM exercise WHERE id=? AND revision=? AND status='published'",(identifier,revision)).fetchone()
        if not row:return None
        doc=_published_object(row["exercise"])
        if not doc or _is_hint(doc):return None
        return dict(doc,id=identifier,revision=revision)


def state(path):
    if not Path(path).exists():
        return {"ok":True,"items":[],"history":[],"exportReview":_export_review(list(EXPORT_HINTS)),
                "guidanceReview":{"total":len(TRADE_GUIDES),"remaining":len(TRADE_GUIDES)}}
    with _database(path) as con:
        con.execute("BEGIN")
        items=[_stored(r) for r in con.execute("SELECT * FROM exercise ORDER BY updated_at DESC")]
        history=[dict(id=r["id"],revision=r["revision"],action=r["action"],at=r["at"]) for r in
                 con.execute("SELECT id,revision,action,at FROM audit ORDER BY at DESC")]
        return {"ok":True,"items":items,"history":history,"exportReview":_export_review(_missing(con,"export")),
                "guidanceReview":{"total":len(TRADE_GUIDES),"remaining":len(_missing(con,"guidance"))}}
