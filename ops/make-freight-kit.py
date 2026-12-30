"""生成发给货代的运价填报材料：填好接收单位信息的填报表，以及邀请函正文。

用法：
  python ops/make-freight-kit.py --unit 接收单位 --contact "联系人及邮箱或微信" --deadline "每周五18:00前"

输出到 .freight-sheets/外发材料/（不进仓库）：
  货代每周运价填报表.xlsx  “填写说明”表的接收单位、网站、发回方式三栏已填
  邀请函.txt               可粘贴为邮件或微信正文，附上填报表发出
只改“填写说明”表的三个单元格，“运价填报”和“选项表”原样保留。
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import re
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "ops" / "freight-template" / "货代每周运价填报表（模板）.xlsx"
OUT_DIR = ROOT / ".freight-sheets" / "外发材料"
SHEET = "xl/worksheets/sheet1.xml"  # “填写说明”表
RATES = "xl/worksheets/sheet2.xml"  # “运价填报”表，B列为分组
EXTRA = "补充航线"
SITE = "海南税贸 https://indusmind.ai/hainan-trade/"
MAX_LEN = 120
CELL = r'(<c r="{ref}"[^>]*t="inlineStr"[^>]*><is><t[^>]*>)[^<]*(</t></is></c>)'


class KitError(ValueError):
    pass


def clean(value: str, name: str) -> str:
    text = " ".join(value.split())
    if not text:
        raise KitError(f"{name}不能为空。")
    if len(text) > MAX_LEN:
        raise KitError(f"{name}不超过{MAX_LEN}字。")
    return text


def fill_sheet(xml: str, cells: dict[str, str]) -> str:
    for ref, value in cells.items():
        xml, hits = re.subn(CELL.format(ref=ref), lambda m: m.group(1) + escape(value) + m.group(2), xml, count=1)
        if hits != 1:
            raise KitError(f"模板“填写说明”表的{ref}单元格与预期不符，请核对模板。")
    return xml


def count_rows(xml: str) -> tuple[int, int]:
    """预填航线行数、留作补充的行数"""
    groups = [html.unescape(m.group(1)) for m in re.finditer(r'<c r="B(?:[7-9]|[1-9]\d+)"[^>]*><is><t[^>]*>([^<]*)</t>', xml)]
    extra = groups.count(EXTRA)
    return len(groups) - extra, extra


def write_book(template: Path, target: Path, cells: dict[str, str]) -> None:
    with zipfile.ZipFile(template) as src, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            data = src.read(item)
            if item.filename == SHEET:
                data = fill_sheet(data.decode("utf-8"), cells).encode("utf-8")
            dst.writestr(item, data)


def letter(unit: str, contact: str, deadline: str, site: str, day: dt.date, rows: tuple[int, int] = (44, 30)) -> str:
    name, _, url = site.partition(" ")
    where = f"{name}（{url}）" if url else name
    lines = [
        "主题：邀请填报海运运价周报",
        "",
        "贵司负责人：",
        "",
        f"{unit}正在{where}建设海运运价查询功能，供进出口企业比较“境外—海南—内地”与“境外直达内地”两种路线的运费。现邀请贵司每周填报一次所经营航线的整柜运价。",
        "",
        "一、填报方式",
        "1. 请使用附件《货代每周运价填报表》填写。表内“填写说明”载明各栏要求和报价口径。",
        f"2. 表中已按航线和箱型预填{rows[0]}行重点航线，另留{rows[1]}行供补充。贵司只填经营的航线；不经营的留空或选“无”，须逐票询价的选“单独询价”。",
        f"3. 请于{deadline}将Excel原文件发至{contact}，不要转成图片或PDF。",
        "",
        "二、展示方式",
        "1. 表头“网站展示”选“同意公开展示”的，运价在网站向访客展示，并标明报价日期、有效期和价格性质（可订舱价或参考价）；选“仅供内部参考”的，不对外展示。",
        "2. “是否公开单位名称”选“不同意”的，网站不显示贵司名称。",
        "3. 填报人、联系电话和备注栏只用于核对报价，不在网站展示。",
        "4. 本网站不收取佣金，不提供在线订舱和付款。",
        "",
        "三、核对与反馈",
        "收到填报表后，我们逐行核对，有误的行不予收录，并向贵司发送核对结果，列明行号和原因。常见问题如下：",
        "1. 有效期超过92天，或有效期起始日与报价日期相差超过60天。",
        "2. 选“中转”未填中转港，或选“直达”却填写了中转港。",
        "3. 金额栏填写了文字（如“已含”）。已包含或不收取的附加费请填0。",
        "4. 洋浦、海口出发的内贸出岛航线未用人民币报价。",
        "5. 船公司、中转港栏填写了联系方式或内部说明。",
        "6. 插入、删除或移动了表格栏目，导致整表无法读取。请在原表上填写。",
        "更正时请整表重新发回，不要只发更正的行。",
        "",
        "四、其他",
        "贵司应确认有权提供表中运价。船公司或其他供价方限制公开的价格，请不要填入，或选“仅供内部参考”。",
        "",
        f"联系人：{contact}",
        "",
        unit,
        f"{day.year}年{day.month}月{day.day}日",
    ]
    return "\r\n".join(lines) + "\r\n"


def make_kit(unit: str, contact: str, deadline: str, site: str = SITE, out_dir: Path = OUT_DIR,
             template: Path = TEMPLATE, day: dt.date | None = None) -> list[Path]:
    unit, contact, deadline, site = (clean(v, n) for v, n in ((unit, "接收单位"), (contact, "联系方式"), (deadline, "截止时间"), (site, "网站")))
    if not template.is_file():
        raise KitError(f"找不到模板：{template}")
    out_dir.mkdir(parents=True, exist_ok=True)
    book = out_dir / "货代每周运价填报表.xlsx"
    write_book(template, book, {"B3": unit, "B4": site, "B5": f"{contact}；{deadline}"})
    note = out_dir / "邀请函.txt"
    with zipfile.ZipFile(template) as src:
        rows = count_rows(src.read(RATES).decode("utf-8"))
    note.write_text("\ufeff" + letter(unit, contact, deadline, site, day or dt.date.today(), rows), encoding="utf-8", newline="")
    return [book, note]


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="生成发给货代的运价填报材料")
    parser.add_argument("--unit", required=True, help="接收单位名称，写入填报表和邀请函落款")
    parser.add_argument("--contact", required=True, help="联系人及邮箱或微信，填报表发回至此")
    parser.add_argument("--deadline", required=True, help="每周截止时间，如“每周五18:00前”")
    parser.add_argument("--site", default=SITE, help=f"网站名称和网址，默认“{SITE}”")
    parser.add_argument("--out", type=Path, default=OUT_DIR, help="输出目录，默认 .freight-sheets/外发材料/")
    args = parser.parse_args(argv)
    try:
        files = make_kit(args.unit, args.contact, args.deadline, args.site, args.out)
    except (KitError, OSError, zipfile.BadZipFile) as error:
        print(f"✗ {error}", file=sys.stderr)
        return 1
    for path in files:
        print(f"✓ {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
