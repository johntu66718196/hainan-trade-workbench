"""已成交价暂未定的销售单据在两种报价口径间切换后仍可继续填写。"""
import argparse
from functools import partial
import json
from pathlib import Path
import runpy

from playwright.sync_api import expect

from document_step_ui import show_document_field, show_in_details

import intake_browser as ui

edge = runpy.run_path(str(Path(__file__).with_name("test-sale-source-boundaries-browser.py")))


def exercise(page, data, prefix, *, switch):
    oid = edge["start"](page, data)
    ui.common["main_value"](page, 4, "sale")
    show_in_details(page.locator("[data-document-mode=total]")).click()
    row = page.locator('[data-line-key=sale][data-line-num="0"]')
    edge["fill"](show_document_field(row.and_(page.locator("[data-line-field=documentTotal]"))), "406800")
    show_document_field(row.and_(page.locator("[data-line-field=taxBasis]"))).select_option("gross")
    edge["fill"](show_document_field(row.and_(page.locator("[data-line-field=taxRate]"))), "13")
    show_in_details(page.locator("[data-action=use-lines]")).click()
    expect(edge["price"](page)).to_have_value("360000.00")
    show_in_details(page.locator("[data-document-mode=unknown]")).click()
    data["before"] = edge["facts"](page, oid)
    assert data["before"]["mode"] == "unknown" and data["before"]["deskSale"] == ""
    resume = page.locator("[data-action=resume-quote]")
    expect(resume).to_be_visible()
    ui.shot(page, prefix, "暂未定但保留单据和恢复入口")
    basis = page.locator("[data-sale-basis]")
    if switch:
        basis.select_option("target")
        edge["fill"](edge["price"](page), "470000")
        data["target"] = edge["facts"](page, oid)
        basis.select_option("agreed")
    data["after"] = edge["facts"](page, oid)
    data["visibleResume"] = resume.is_visible()
    ui.shot(page, prefix, "核对原价格状态")
    assert data["after"]["mode"] == "unknown" and data["visibleResume"], (data["after"], data["visibleResume"])
    assert data["after"]["rows"] == data["before"]["rows"] and data["after"]["beforeUnknown"] == "lines"
    resume.click()
    data["resumed"] = edge["facts"](page, oid)
    assert data["resumed"]["mode"] == "lines" and data["resumed"]["deskSale"] == "360000.00"
    ui.shot(page, prefix, "从原单据恢复成交价")


def index(proof, widths, cases):
    source = json.loads((proof / "源码和结果.json").read_text("utf-8"))
    rows = []
    for width in widths:
        for case in cases:
            stem = f"{width}-{case}"
            data = json.loads((proof / f"{stem}.json").read_text("utf-8"))
            rows.append({"屏宽":width, "场景":case, "编号":data.get("order"), "结果":data.get("result","未通过"),
                         "读数":stem+".json", "截图":sorted(pic.name for pic in proof.glob(stem+"-*.png"))})
    with (proof / "逐单索引.json").open("x", encoding="utf-8") as output:
        json.dump({"源码指纹一致":source["before"] == source["after"], "逐单结果":rows,
                   "错误":source["errors"]}, output, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(1440, 390), default=[1440, 390])
    parser.add_argument("--proof-dir", type=Path, required=True)
    args = parser.parse_args()
    cases = {"暂未定直接恢复": False, "暂未定切目标价再恢复": True}
    ui.CASES.update({name: partial(exercise, switch=switch) for name, switch in cases.items()})
    if args.proof_dir.exists():
        parser.error("须使用全新的证据目录")
    try:
        ui.run_suite(ui.quote["isolated_page"], args.widths, list(cases), args.proof_dir, ui.BASE)
    finally:
        if (args.proof_dir / "源码和结果.json").is_file():
            index(args.proof_dir, args.widths, cases)
