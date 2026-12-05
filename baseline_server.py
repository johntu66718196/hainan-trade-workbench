# -*- coding: utf-8 -*-
"""
加工增值测算工作台 · 网页 + AI 查询服务（单进程）
================================================================
同一份代码，两种跑法：

  本地：双击「启动AI查询.bat」→ http://127.0.0.1:8765
        网页用 file:// 打开时，前端会请求这个地址。

  线上：平台注入 PORT 环境变量 → 绑定 0.0.0.0:$PORT
        网页由本进程直接吐出，前端走同源 /api/lookup，不存在跨域。

安全边界：
  1. key 只存在服务端（环境变量 / deepseek_key.txt），网页源码里没有。
  2. 本进程只对外吐 index.html 一个文件，目录里其他东西不会被 HTTP 读到。
  3. 带限流：单 IP 每分钟 8 次、全站每天 300 次，防止链接被转发后刷额度。

零第三方依赖，只用标准库。
"""

import hashlib
import hmac
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))

# 云平台会注入 PORT；本地跑的时候没有这个变量，就用 8765
_ENV_PORT = os.environ.get("PORT")
PORT = int(_ENV_PORT) if _ENV_PORT else 8765
HOST = os.environ.get("HOST") or ("0.0.0.0" if _ENV_PORT else "127.0.0.1")

IS_CLOUD = bool(_ENV_PORT)

# ---------------------------------------------------------------- 访问码
# 公网链接谁拿到都能用 key 查，所以加一道门：
# 没码的人只看到一个输入框，看不到工作台，也调不动 /api/*（不烧额度）。
CODE_FILE = os.path.join(HERE, "access_code.txt")
COOKIE_NAME = "vrk"


def _read_code():
    c = (os.environ.get("ACCESS_CODE") or "").strip()
    if not c and os.path.isfile(CODE_FILE):
        try:
            with open(CODE_FILE, encoding="utf-8") as f:
                c = f.read().strip()
        except Exception:
            c = ""
    return c


ACCESS_CODE = _read_code()
# cookie 里存的不是明文码，是它的摘要
TOKEN = hashlib.sha256(("vr|" + ACCESS_CODE).encode("utf-8")).hexdigest()[:40] if ACCESS_CODE else ""

GATE_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>需要访问码</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;color:#1f2937}
.box{width:100%;max-width:380px;margin:24px;padding:28px 26px 24px;background:#fff;border:1px solid #e3eaf3;
border-radius:14px;box-shadow:0 10px 30px rgba(31,45,61,.08)}
h1{font-size:17px;margin:0 0 6px;font-weight:800}
p{font-size:13px;line-height:1.7;color:#5b6b7f;margin:0 0 16px}
input[type=password]{width:100%;padding:10px 12px;font-size:14px;border:1px solid #cfd8e3;border-radius:8px;outline:none}
input[type=password]:focus{border-color:#2f6fed;box-shadow:0 0 0 3px rgba(47,111,237,.12)}
button{width:100%;margin-top:12px;padding:11px;font-size:14px;font-weight:700;color:#fff;background:#2f6fed;
border:0;border-radius:8px;cursor:pointer}
button:active{background:#2559c4}
.err{margin-top:12px;font-size:12.5px;color:#c0392b}
.foot{margin-top:18px;font-size:11.5px;color:#93a1b3;text-align:center}
</style></head>
<body><form class="box" method="get" action="/">
<h1>需要访问码</h1>
<p>这是内部测算工具，输入访问码后进入。首次输入会记住这台设备。</p>
<input type="password" name="k" placeholder="访问码" autocomplete="off" autofocus required>
<input type="hidden" name="sharecode" value="{{SHARECODE}}">
<button type="submit">进入</button>
{{ERR}}
<div class="foot">加工增值测算工作台</div>
</form></body></html>"""


BASE = "https://api.deepseek.com"
MODEL = "deepseek-flash"
REPORT_MODEL = "deepseek-chat"      # 报告用推理更强的模型，失败降级 flash
TIMEOUT_SEARCH = 45
TIMEOUT_CHAT = 100
TIMEOUT_REPORT = 200

# key 查找顺序：环境变量 → 同目录 txt → 上一级 txt
KEY_FILES = [
    os.path.join(HERE, "deepseek_key.txt"),
    os.path.join(os.path.dirname(HERE), "deepseek_key.txt"),
]

KEY = ""

CODE_RE = re.compile(r"^\d{4}(\.\d{2}){0,3}$")

# ---------------------------------------------------------------- 限流
MAX_PER_MIN = 8       # 同一 IP 每分钟
MAX_PER_DAY = 300     # 全站每天，防链接被转发后刷爆额度

MAX_REPORT_PER_MIN = 1    # 报告生成慢且贵，同一 IP 每分钟 1 次
MAX_REPORT_PER_DAY = 50   # 全站每天报告上限

_rl_lock = threading.Lock()
_rl_ip = {}            # ip -> [时间戳]
_rl_day = {"date": "", "count": 0}
_rl_report_day = {"date": "", "count": 0}


def rate_check(ip):
    """返回 (允许?, 提示语)"""
    now = time.time()
    today = time.strftime("%Y-%m-%d", time.localtime(now))
    with _rl_lock:
        if _rl_day["date"] != today:
            _rl_day["date"] = today
            _rl_day["count"] = 0
        if _rl_day["count"] >= MAX_PER_DAY:
            return False, "今天全站的查询次数已经用完（%d 次），明天再试" % MAX_PER_DAY

        bucket = [t for t in _rl_ip.get(ip, []) if now - t < 60]
        if len(bucket) >= MAX_PER_MIN:
            _rl_ip[ip] = bucket
            return False, "查得太快了，等一分钟再试"
        bucket.append(now)
        _rl_ip[ip] = bucket
        _rl_day["count"] += 1
    return True, ""


def report_check(ip):
    """报告生成的独立限流（键前缀 r: 与普通查询分钟桶隔离）。"""
    now = time.time()
    today = time.strftime("%Y-%m-%d", time.localtime(now))
    with _rl_lock:
        if _rl_report_day["date"] != today:
            _rl_report_day["date"] = today
            _rl_report_day["count"] = 0
        if _rl_report_day["count"] >= MAX_REPORT_PER_DAY:
            return False, "今天全站的报告生成次数已用完（%d 次），明天再试" % MAX_REPORT_PER_DAY

        key = "r:" + ip
        bucket = [t for t in _rl_ip.get(key, []) if now - t < 60]
        if len(bucket) >= MAX_REPORT_PER_MIN:
            _rl_ip[key] = bucket
            return False, "报告生成较慢，请等一分钟再试"
        bucket.append(now)
        _rl_ip[key] = bucket
        _rl_report_day["count"] += 1
    return True, ""


SYS_COMPANY = """你是中国海关与海南自贸港政策的资料助手。只根据用户提供的检索片段作答，不得凭记忆编造。

输出严格 JSON，字段固定：
{"found": true 或 false, "name": "", "city": "", "biz": "", "hs": "", "note": ""}

规则：
1. name 必须是检索片段里出现过的企业工商全称；片段里没有，就 found=false 且 name 留空。
2. city 填市县或园区（如 海口、洋浦、琼海、海口综保区）；片段没写就留空。
3. biz 用不超过 20 字说主营产品，只写片段支持的。
4. hs 填该企业主要产品对应的中国海关商品编码，10 位带点，如 1507.90.00.00。没有明确依据就填空字符串，绝对不许猜。
5. note 用不超过 30 字说明依据，例如「海南省商务厅首批备案名单」。
6. 不要输出 JSON 以外的任何文字。"""

SYS_PRODUCT = """你是中国海关商品归类助手。只根据用户提供的检索片段作答，不得凭记忆编造。

输出严格 JSON，字段固定：
{"found": true 或 false, "items": [{"code": "", "name": "", "keywords": "", "unit": "", "cat": ""}]}

规则：
1. code 是中国海关商品编码，10 位带点，如 2008.19.00.00；片段里查不到依据就 found=false，绝不许猜。
2. name 写税则品名，简洁。
3. keywords 写 2 到 5 个别名，英文逗号分隔。
4. unit 写法定单位，只能取：千克、台、个、辆、件、双、条、艘、升、平方米、立方米；不确定写 千克。
5. cat 只能取：农产品、食品饮料、水产品、化工塑料、纸与包装、纺织轻工、机械装备、电气新能源、车辆、医药健康。
6. 最多 3 条，按可能性从高到低。
7. 不要输出 JSON 以外的任何文字。"""

CATS = {"农产品", "食品饮料", "水产品", "化工塑料", "纸与包装", "纺织轻工",
        "机械装备", "电气新能源", "车辆", "医药健康"}

# 政策咨询测算报告：面向企业经营者，6 段固定结构，通俗、结论前置、不编数字
SYS_REPORT = """你是海南自贸港加工增值政策咨询测算顾问，服务对象是企业经营者。你依据用户提供的「检索片段」和「工作台已算好的数字」作答，绝不凭记忆编造企业状态、税率或金额。

政策依据（供你把握口径，不要整段照抄法条原文）：
- 海南自贸港对鼓励类产业企业，加工增值比例≥30% 的货物，经"二线"进入内地免征进口关税；进口增值税、消费税按规定照常征收、不减免。
- 按第158号公告第二、三、七、十一条核对海南生产、备案、料件、比例及例外情形。备案本身不能证明同一批货已经享惠。
- 未在海南制造、加工，不满足第二、三条。若仅经过第十一条第二项的一种或多种微小加工，不免进口关税。微小加工由海南省商务厅会同省内相关单位认定。遇到分拣、新工艺或事实不清时应核实，勿自行扩大条文举例。
- 第五条累计仅针对规定的区内、保税场所或加工贸易企业保税进口的货物，须在岛内经上下游不同备案企业加工制造。核对第七条备案链及各家投入的料件，不得直接相加百分比。

输出严格用 Markdown，固定 6 个大标题（用 ## 开头），顺序不得调换、不得合并删减：
## 1. 资质核验
## 2. 业务合规判定
## 3. 卡点定位说明
## 4. 落地改造方案
## 5. 税费对比测算
## 6. 风险与合规提示

每段要求：
1. 资质核验：判断该企业是否属于加工增值备案主体。公开渠道无法确认备案状态时，如实写"公开渠道无法实时核验，需向海南省商务厅、属地海关确认备案名录"；若确认未备案，写明备案前置基础条件与资质缺陷；并区分"备案只是资格，不等于自动免税"。
2. 业务合规判定：判定这一票业务能否适用政策。查本批进口料件状态、海南实际完成的制造加工、增值率和第十一条例外。仅原样转售时指出缺少制造加工。仅涉及加征且已全部依法排除的，核对排除凭证及其他条件。
3. 卡点定位：逐条列卡点，用编号 ①未备案 ②无海南制造加工 ③仅作第十一条第二项所述微小加工 ④增值率达不到30% ⑤料件来源/链条不符；多条同时存在全部列明。
4. 落地改造：①资质路径（是否要备案、门槛、主体要求）②合规加工方案（说明需要核实的实际工序、备案文件及本批凭证，勿承诺某项加工必获认可）③成本与定价指引（在增值率≥30%前提下给成本结构思路，兼顾利润；说明多备案企业合并累计增值的适用条件与限制）④业务流程调整建议。
5. 税费对比：方案A=内地直接进口成品（缴关税+进口增值税）；方案B=海南加工增值内销达标（关税免征，增值税、消费税照常征收）。对比关税差额与可节约金额。**金额规则**：只引用我在下面「工作台已算好数字」里给你的数；缺少 HS 编码、CIF 到岸价、确切关税税率、加工成本等关键参数时，必须写明【需要补充 xxx 信息，才能精准测算金额，当前仅做政策逻辑参考，不预估金额】，严禁编造数字。若给了关税税率和进口料件金额，可用"进口料件金额×税率"作为可免关税的粗口径，并标注这是估算口径、非 CIF 到岸价口径。
6. 风险与合规：增值核算口径风险、账册管理、单证留存、料件流向监管；工艺认定有争议时向海南省商务厅及相关单位核实。计价、归类等问题向主管海关核实适用程序；说明后续海关核查与举证要求。

硬性规范：
- 语言通俗，面向企业经营者，少堆法条原文。
- 每条政策结论紧邻列明原文、条款号及本批依据来源。无法核实时写出具体缺少的材料。首页与报告边界为“只做测算练习，不构成报关或税务意见”。
- 不确定就标注，不编政策/企业状态/税率/金额。
- 区分"政策理论可行"与"实际申报一定通过"，说明存在海关审核裁量空间。
- 关键风险、红线内容用【⚠️】标记。
- 长内容分段、多用短句和列表，不要一大坨。
- 末尾加一个【简短总结】段：一句话概括这笔业务当前整体状态，再写清楚优先要落地的第一件事。
- 不要额外扩展与本题无关的话题，不主动推荐其他税收优惠或无关业务。"""


# ---------------------------------------------------------------- 工具
def norm_code(raw):
    """把各种写法的编码统一成 2008.19.00.00 这种形式；不合法返回空串。"""
    s = str(raw or "").strip().replace(" ", "").replace("．", ".").replace("。", ".")
    if not s:
        return ""
    if re.fullmatch(r"\d{10}", s):
        return "%s.%s.%s.%s" % (s[0:4], s[4:6], s[6:8], s[8:10])
    if re.fullmatch(r"\d{8}", s):
        return "%s.%s.%s" % (s[0:4], s[4:6], s[6:8])
    if re.fullmatch(r"\d{6}", s):
        return "%s.%s" % (s[0:4], s[4:6])
    if CODE_RE.match(s):
        return s
    return ""


def code_ok(code):
    if not code:
        return False
    try:
        chapter = int(code.split(".")[0][:2])
    except Exception:
        return False
    return 1 <= chapter <= 97


def parse_json(txt):
    txt = (txt or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```[a-zA-Z]*\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    try:
        return json.loads(txt)
    except Exception:
        pass
    m = re.search(r"\{[\s\S]*\}", txt)
    if m:
        try:
            return json.loads(m.group(0))
        except Exception:
            pass
    return {}


def ds_post(key, path, body, timeout):
    from model_budget import charge
    charge(key)
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        BASE + path, data=data, method="POST",
        headers={"Content-Type": "application/json",
                 "Authorization": "Bearer " + key})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", "replace")[:260]
        except Exception:
            pass
        if exc.code == 401:
            raise RuntimeError("key 无效或已失效，去 platform.deepseek.com 换一个")
        if exc.code == 402:
            raise RuntimeError("DeepSeek 账户余额不足")
        raise RuntimeError("DeepSeek 接口返回 %s：%s" % (exc.code, detail))
    except urllib.error.URLError as exc:
        raise RuntimeError("连不上 DeepSeek（%s）" % (exc.reason,))
    except Exception as exc:
        raise RuntimeError("调用 DeepSeek 失败：%s" % (exc,))


def ds_search(key, query, count=6):
    body = {"query": query[:128], "count": count, "need_content": False}
    data = ds_post(key, "/v1/tools/search", body, TIMEOUT_SEARCH)
    hits = []
    for item in (data.get("results") or []):
        hits.append({
            "title": item.get("title") or "",
            "url": item.get("url") or "",
            "summary": (item.get("summary") or item.get("snippet") or "")[:700],
        })
    return hits


def ds_chat_json(key, system, user):
    body = {
        "model": MODEL,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
        "temperature": 0.1,
        "stream": False,
        "response_format": {"type": "json_object"},
    }
    try:
        data = ds_post(key, "/chat/completions", body, TIMEOUT_CHAT)
    except RuntimeError:
        body.pop("response_format", None)
        data = ds_post(key, "/chat/completions", body, TIMEOUT_CHAT)
    choices = data.get("choices") or [{}]
    txt = (choices[0].get("message") or {}).get("content") or ""
    return parse_json(txt)


def ds_chat_text(key, system, user, model=None):
    """纯文本长回复（报告用），非 JSON 模式。"""
    body = {
        "model": model or REPORT_MODEL,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
        "temperature": 0.2,
        "stream": False,
    }
    data = ds_post(key, "/chat/completions", body, TIMEOUT_REPORT)
    choices = data.get("choices") or [{}]
    return (choices[0].get("message") or {}).get("content") or ""


def render_ctx(hits):
    lines = []
    for i, h in enumerate(hits, 1):
        if not h["summary"]:
            continue
        lines.append("[%d] %s\n来源：%s\n%s" % (i, h["title"], h["url"], h["summary"]))
    return "\n\n".join(lines)[:6000]


# ---------------------------------------------------------------- 两个查询
def lookup_company(key, q):
    try:
        hits = ds_search(key, "%s 公司 主营业务 产品" % q, 6)
    except RuntimeError as exc:
        return {"name": "", "reason": "联网检索失败：%s" % exc}

    ctx = render_ctx(hits)
    if not ctx:
        return {"name": "", "reason": "联网检索没有找到可用资料，换个全称试试"}

    data = ds_chat_json(
        key, SYS_COMPANY,
        "检索片段如下：\n%s\n\n需要核实的对象：%s" % (ctx, q))

    if not data or not data.get("found") or not str(data.get("name") or "").strip():
        return {"name": "", "reason": "检索到的资料不足以确认这家企业"}

    code = norm_code(data.get("hs"))
    if not code_ok(code):
        code = ""

    return {
        "name": str(data.get("name")).strip()[:60],
        "city": str(data.get("city") or "").strip()[:20],
        "biz": str(data.get("biz") or "").strip()[:40],
        "hs": code,
        "note": str(data.get("note") or "").strip()[:40],
        "sources": [{"title": h["title"], "url": h["url"]} for h in hits[:3]],
    }


def lookup_product(key, q):
    try:
        hits = ds_search(key, "%s 海关编码 HS 税则号列 归类" % q, 6)
    except RuntimeError as exc:
        return {"items": [], "reason": "联网检索失败：%s" % exc}

    ctx = render_ctx(hits)
    if not ctx:
        return {"items": [], "reason": "联网检索没有找到该品名的归类依据"}

    data = ds_chat_json(
        key, SYS_PRODUCT,
        "检索片段如下：\n%s\n\n需要归类的产品：%s" % (ctx, q))

    items = []
    for it in ((data or {}).get("items") or [])[:3]:
        code = norm_code(it.get("code"))
        if not code_ok(code):
            continue
        cat = str(it.get("cat") or "").strip()
        items.append({
            "code": code,
            "name": str(it.get("name") or "").strip()[:60],
            "keywords": str(it.get("keywords") or "").strip()[:80],
            "unit": str(it.get("unit") or "千克").strip()[:6],
            "cat": cat if cat in CATS else "",
        })

    if not items:
        return {"items": [], "reason": "没有拿到可用的编码，换个更具体的品名（带材质、加工方式）"}

    return {"items": items,
            "sources": [{"title": h["title"], "url": h["url"]} for h in hits[:3]]}


def _n(v, empty="未填"):
    """把 None/空转成可读文本。"""
    if v is None or v == "":
        return empty
    return str(v)


def build_report_user(p, ctx):
    gates = p.get("gates") or {}
    gt = "，".join([
        "资质(备案)=" + ("已勾选" if gates.get("g1") else "未勾选"),
        "实质加工=" + ("已勾选" if gates.get("g2") else "未勾选"),
        "贸易措施=" + ("已勾选" if gates.get("g3") else "未勾选"),
    ])
    lines = [
        "企业全称：" + _n(p.get("company")),
        "商品：" + _n(p.get("product")),
        "海关编码（如有）：" + _n(p.get("hs")),
        "进口关税税率（%，如已填）：" + _n(p.get("tariff")),
        "内销价 S（万元）：" + _n(p.get("sales")),
        "业务流程：" + _n(p.get("flow")),
        "料件来源：" + _n(p.get("source")),
        "加工地点：" + _n(p.get("place")),
        "内销目的地：" + _n(p.get("dest")),
        "前置三关：" + gt,
    ]
    mats = p.get("materials") or []
    if mats:
        lines.append("料件清单（I=进口料件 / C=境内采购料件）：")
        for m in mats:
            lines.append("  - %s｜%s｜%s｜%s 万元" % (
                _n(m.get("name"), "?"), _n(m.get("code"), "无编码"),
                "进口" if m.get("type") == "I" else "境内", _n(m.get("amount"))))
    lines.append("")
    lines.append("工作台已算好的数字（请直接引用，不要重算、不要改）：")
    lines.append("  - 料件合计（分母）：%s 万元" % _n(p.get("base")))
    vr = p.get("vr")
    if vr is None or vr == "":
        lines.append("  - 加工增值率 VR：未算（料件或售价没填全）")
    else:
        lines.append("  - 加工增值率 VR：%s%%" % vr)
        lines.append("  - 判定：%s" % ("≥30% 达标" if p.get("qualified") else "<30% 不达标"))
    tf = p.get("taxFree")
    lines.append("  - 若免关税可免税额（进口料件×税率，粗口径）：%s 万元" %
                 (_n(tf) if tf is not None else "未算（缺关税税率）"))
    lines.append("")
    if ctx:
        lines.append("以下是联网检索到的企业/政策资料片段（只依据片段判断企业状态；片段没有的，如实写“无法实时核验”）：")
        lines.append(ctx)
    else:
        lines.append("（本次没有联网检索到有效资料，企业备案状态请如实写“公开渠道无法实时核验”。）")
    return "\n".join(lines)


def lookup_report(key, p):
    q = "%s 海南自贸港 加工增值 备案 主营业务" % (_n(p.get("company"), ""))
    try:
        hits = ds_search(key, q, 6)
    except RuntimeError as exc:
        hits = []
        print("  报告检索失败（继续生成）：%s" % exc, flush=True)

    ctx = render_ctx(hits)
    user = build_report_user(p, ctx)

    text = ""
    try:
        text = ds_chat_text(key, SYS_REPORT, user, REPORT_MODEL)
    except RuntimeError:
        # 报告模型不可用/额度告警时，降级 flash 再试一次
        text = ds_chat_text(key, SYS_REPORT, user, "deepseek-flash")

    if not text or not text.strip():
        return {"report": "", "reason": "没有生成出报告内容，请稍后再试"}

    return {"report": text.strip(),
            "sources": [{"title": h["title"], "url": h["url"]} for h in hits[:3]]}
class Handler(BaseHTTPRequestHandler):
    server_version = "VRWorkbench/2.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ---- 访问码校验 ----
    def _has_token(self):
        if not ACCESS_CODE:
            return True
        raw = self.headers.get("Cookie") or ""
        for part in raw.split(";"):
            if "=" not in part:
                continue
            name, val = part.split("=", 1)
            if name.strip() == COOKIE_NAME:
                return hmac.compare_digest(val.strip(), TOKEN)
        return False

    def _gate(self, bad=False):
        """没码时唯一能看到的东西：一个输入框。"""
        qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        sc = (qs.get("sharecode") or [""])[0]
        sc = re.sub(r"[^0-9A-Za-z_-]", "", sc)[:64]
        err = '<div class="err">访问码不对，再试一次。</div>' if bad else ""
        body = GATE_HTML.replace("{{SHARECODE}}", sc).replace("{{ERR}}", err).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _serve_index(self, cookie=None):
        fp = os.path.join(HERE, "index.html")
        if not os.path.isfile(fp):
            self._json(404, {"ok": False, "error": "页面文件缺失：index.html"})
            return
        with open(fp, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def _pass_through(self, qs):
        """码对了：种 cookie。地址里还有 sharecode 才跳干净地址，
        否则直接吐页面——网关会吃掉 sharecode，跳过去会变成「链接不完整」。"""
        keep = []
        for name, vals in qs.items():
            if name == "k":
                continue
            for v in vals:
                keep.append("%s=%s" % (urllib.parse.quote(name), urllib.parse.quote(v)))
        cookie = "%s=%s; Path=/; Max-Age=31536000; SameSite=Lax" % (COOKIE_NAME, TOKEN)
        if IS_CLOUD:
            cookie += "; Secure"
        if not keep:
            self._serve_index(cookie)
            return
        self.send_response(302)
        self.send_header("Location", urllib.parse.urlsplit(self.path).path + "?" + "&".join(keep))
        self.send_header("Set-Cookie", cookie)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _check_gate(self, path, qs):
        """返回 True 表示这道门已经回过响应了（入口页 / 跳转 / 401），调用方直接 return。"""
        if self._has_token():
            return False
        code = (qs.get("k") or [""])[0].strip()
        if code and ACCESS_CODE and hmac.compare_digest(code, ACCESS_CODE):
            self._pass_through(qs)
            return True
        if path.startswith("/api/"):
            self._json(401, {"ok": False, "error": "需要访问码"})
            return True
        self._gate(bad=bool(code))
        return True

    # ---- 响应工具 ----
    def _json_head(self, status):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")

    def _json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._json_head(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _page(self, name="index.html"):
        fp = os.path.join(HERE, name)
        if not os.path.isfile(fp):
            self._json(404, {"ok": False, "error": "页面文件缺失：" + name})
            return
        with open(fp, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.end_headers()
        self.wfile.write(body)

    # ---- 路由 ----
    def do_OPTIONS(self):
        self._json_head(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        if self._check_gate(path, qs):
            return
        if path.startswith("/api/ping"):
            self._json(200, {"ok": True, "hasKey": bool(KEY), "mode": "cloud" if IS_CLOUD else "local"})
        elif path in ("/", "/index.html"):
            self._page()
        elif path == "/api/health":
            self._json(200, {"ok": True, "day": _rl_day["count"], "cap": MAX_PER_DAY})
        else:
            self._json(404, {"ok": False, "error": "not found"})

    def do_HEAD(self):
        path = self.path.split("?", 1)[0]
        if not self._has_token():
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path in ("/", "/index.html"):
            fp = os.path.join(HERE, "index.html")
            if not os.path.isfile(fp):
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            size = os.path.getsize(fp)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(size))
            self.end_headers()
        else:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if not self._has_token():
            # 没码就不往下走，既不查也不花额度
            self._json(401, {"ok": False, "error": "需要访问码"})
            return
        if not path.startswith("/api/lookup"):
            self._json(404, {"ok": False, "error": "not found"})
            return
        if not KEY:
            self._json(200, {"ok": False, "error": "服务端没有配置 API key"})
            return

        ip = self.headers.get("X-Forwarded-For") or self.client_address[0]
        ip = ip.split(",")[0].strip()

        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except Exception:
            self._json(200, {"ok": False, "error": "请求格式不对"})
            return

        kind = req.get("type")

        # ---- 报告：独立限流 ----
        if kind == "report":
            ok, why = report_check(ip)
            if not ok:
                self._json(200, {"ok": False, "error": why})
                return
            company = str(req.get("company") or "").strip()
            if not company:
                self._json(200, {"ok": False, "error": "缺少企业全称"})
                return
            print("  生成报告：%s" % company, flush=True)
            try:
                data = lookup_report(KEY, req)
                self._json(200, {"ok": True, "data": data})
            except Exception as exc:
                print("  报告出错：%s" % exc, flush=True)
                self._json(200, {"ok": False, "error": str(exc)[:200]})
            return

        # ---- 普通查询 ----
        ok, why = rate_check(ip)
        if not ok:
            self._json(200, {"ok": False, "error": why})
            return

        q = str(req.get("q") or "").strip()
        if not q:
            self._json(200, {"ok": False, "error": "没输入内容"})
            return
        if len(q) > 60:
            q = q[:60]

        print("  查询 %s：%s" % ("企业" if kind == "company" else "产品", q), flush=True)

        try:
            if kind == "company":
                data = lookup_company(KEY, q)
            elif kind == "product":
                data = lookup_product(KEY, q)
            else:
                self._json(200, {"ok": False, "error": "未知查询类型"})
                return
            self._json(200, {"ok": True, "data": data})
        except Exception as exc:
            print("  出错：%s" % exc, flush=True)
            self._json(200, {"ok": False, "error": str(exc)[:200]})


# ---------------------------------------------------------------- 启动
def load_key():
    env = (os.environ.get("DEEPSEEK_API_KEY") or "").strip()
    if env:
        return env

    for fp in KEY_FILES:
        if os.path.exists(fp):
            try:
                with open(fp, "r", encoding="utf-8-sig") as fh:
                    saved = fh.read().strip()
            except Exception:
                saved = ""
            if saved:
                return saved

    if IS_CLOUD:
        # 云端没有交互终端，不能卡在 input() 上
        print("  [警告] 云端模式没找到 key，查询会失败", flush=True)
        return ""

    print("")
    print("第一次使用，需要你的 DeepSeek API key。")
    print("  获取地址：https://platform.deepseek.com/api_keys")
    print("  key 只保存在本机，不会出现在网页里。")
    print("")
    print("把 key 粘贴到这里，回车（粘贴后屏幕不显示是正常的）：")
    try:
        entered = input("> ").strip()
    except (EOFError, KeyboardInterrupt):
        entered = ""

    if entered:
        try:
            with open(KEY_FILES[0], "w", encoding="utf-8") as fh:
                fh.write(entered)
            print("已保存到 %s" % KEY_FILES[0])
            print("这个文件别发给别人，也别传网盘。")
        except Exception as exc:
            print("保存失败：%s（本次仍可使用）" % exc)
    return entered


def main():
    global KEY
    KEY = load_key()

    print("")
    print("=" * 52)
    print("  加工增值测算工作台 · 服务已启动")
    print("  模式：%s" % ("云端（平台注入端口）" if IS_CLOUD else "本机"))
    print("  地址：http://%s:%d" % (HOST, PORT))
    print("  状态：%s" % ("key 已就绪" if KEY else "缺 key，查询会失败"))
    print("  这个窗口别关，用完再关。")
    print("=" * 52)
    print("", flush=True)

    try:
        httpd = HTTPServer((HOST, PORT), Handler)
    except OSError as exc:
        print("端口 %d 打不开：%s" % (PORT, exc))
        print("可能是已经开着一个了 —— 直接去网页里用就行；")
        print("否则关掉旧的命令行窗口，再双击一次。")
        try:
            input("按回车退出…")
        except EOFError:
            pass
        return

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
