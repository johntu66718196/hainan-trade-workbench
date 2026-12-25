"""Build the public, order-free part of the local policy search catalogue."""
from pathlib import Path
import argparse
import gzip
import hashlib
import json
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
RULES = [
    ("reg", "海关总署公告2025年第158号 · 第2、3、7、8、11条",
     "https://www.mofcom.gov.cn/zcfb/zgdwjjmywg/art/2026/art_5f02e313bdac4d45aca1e8358d46a98b.html",
     "加工增值达到或超过30%",
     "海南登记的独立法人需从事鼓励类生产加工项目，并办理企业、料件、成品及工艺备案。首次向海南省商务厅指定单位申请。经市县初核、省商务厅会同相关单位审核同意、海口海关评估符合监管条件后，通过省级公共信息服务平台向海关备案。未办结进口纳税手续的料件在岛内加工，成品销往内地，增值达到或超过30%且其他条件满足，按规定申报后仅免进口关税。进口环节增值税、消费税照章征收。",
     "进口料件和成品都要查关税配额、贸易救济、中止关税减让义务及加征关税等措施。加征部分须逐项核实是否全部获得排除。仅有换包装、贴标、简单切割等微小加工，或另有应征规定，达到30%仍不免。微小加工由海南省商务厅会同有关单位认定。"),
    ("moft", "财关税〔2025〕12号 · 第一至三项",
     "https://gss.mof.gov.cn/gzdt/zhengcefabu/202507/t20250722_3968309.htm",
     "进口征税商品目录",
     "一线从境外入岛，享惠主体进口征税目录外货物，符合规定可免进口关税、进口环节增值税和消费税。零关税货物及其制成品经二线进入内地，原则上按进口料件补税，另有规定的按相应规定办理。岛内流通也要核对交易对象。"),
    ("duty", "财关税〔2025〕13号 · 进口征税商品目录",
     "https://www.mof.gov.cn/jrttts/202507/t20250729_3968915.htm",
     "进口征税商品目录",
     "目录包括附件清单内的货物以及实施贸易救济措施的货物。一线查清单还要查适用措施和当期税则，未列出不等于自动零关税。"),
    ("forty", "琼府〔2025〕40号 · 第8至10条",
     "https://hq.mof.gov.cn/tongzhitonggao/202509/t20250929_3973464.htm",
     "海关失信企业名单",
     "一线享惠主体认定需排查经营活动异常、海关失信和严重违法失信名单。每月前15日通过海南国际贸易单一窗口另行申报，填申报表、签承诺书。企业交营业执照副本电子件，省市场监管局审核登记、执照等事项，海口海关、省税务局按职责核查。加工增值转备案公告不能代替这项认定。"),
    ("sanya", "琼府办〔2025〕34号 · 第2、4、7、9条",
     "https://www.sanya.gov.cn/sanyasite/ysshyhzc/202507/e4aca17fe7eb45818c2cd47d22096be6.shtml",
     "海南自产货物认定管理暂行办法",
     "按认定名录逐一核对供应企业、采购货物和本批凭证，符合要求才可按规定从境内采购料件价格扣除。价格包含运输相关费用和保险，不含国内增值税。")
]


def build(source=None):
    data = json.loads(gzip.decompress((ROOT / "official_catalog_index.json.gz").read_bytes()))
    selected = {k: data[k] for k in ("projects","foreignProjects","goods","tariff","edition","industry","foreign")}
    if [len(selected[k]) for k in ("projects","foreignProjects","goods")] != [176,721,8972]:
        raise ValueError("基础目录版次变化，请对照公开文件重新检查")
    selected["rules"] = []
    for key, title, url, marker, summary, *extra in RULES:
        if source:
            raw = (source / (key+".src")).read_bytes()
        else:
            with urlopen(Request(url, headers={"User-Agent":"Mozilla/5.0 HainanTrade-Public-Archive"}), timeout=18) as r:
                if r.url != url:
                    raise ValueError("请核对重定向后的原文地址")
                raw = r.read(2_000_001)
        if raw.startswith(b"\x1f\x8b"):
            raw = gzip.decompress(raw)
        if len(raw)>2_000_000 or marker not in raw.decode("utf8"):
            raise ValueError(title)
        selected["rules"].append(dict(id=key,title=title,url=url,marker=marker,summary=summary,
                                      limit=extra[0] if extra else "",sha256=hashlib.sha256(raw).hexdigest()))
    return json.dumps(selected,ensure_ascii=False,separators=(",",":")).encode("utf8")+b"\n"


if __name__ == "__main__":
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument("--source", type=Path)
    args.add_argument("--out", type=Path)
    opt=args.parse_args()
    raw=build(opt.source)
    if opt.out:
        with opt.out.open("xb") as out:
            out.write(raw)
    elif raw != (ROOT / "policy-index.json").read_bytes():
        raise SystemExit("索引与公开文件不同，请先复核")
    print(len(raw), hashlib.sha256(raw).hexdigest())
