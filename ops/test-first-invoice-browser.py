"""B02. Begin with a brand new invoice page and the assistant's guided prompt."""
from datetime import datetime
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright,expect

vat=runpy.run_path(str(Path(__file__).with_name("test-domestic-vat-browser.py")))
qa=vat["qa"]


def first(run,quick=False):
    page=run.page
    # QA normally clicks “暂停提示” on mobile. Here the invitation itself is under test.
    if quick and page.viewport_size["width"]<600:
        page.remove_locator_handler(page.locator("#tariff-companion .companion-invitation:visible"))
    page.goto(qa["BASE"]+"?journey=new",wait_until="domcontentloaded")
    qa["COMMON"]["skip_opening"](page)
    story=page.locator("#story")
    story.fill(qa["STORY_A"])
    story.press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page","1")
    next_step=page.locator("#controls [data-action=next]")
    next_step.click()
    imported=page.locator('[data-value="imported"]')
    imported.fill("300000")
    next_step.click()
    domestic=page.locator('[data-value="domestic"]')
    expect(domestic).to_have_value("")
    run.capture("初次进入采购页")
    if quick:
        domestic.click()
        expect(domestic).to_be_focused()
        field=page.locator(".companion-invitation #companion-question")
        expect(field).to_be_visible()
        field.fill(vat["gross"])
        field.press("Enter")
        reply=page.locator(".companion-turn .companion-answer").last
        expect(reply).not_to_have_text("")
        run.capture("引导中直接回复",answer=reply.inner_text())
        run.check("快捷首发说明净额","100,000" in reply.inner_text(),True)
    else:
        run.answer("首发原句",vat["gross"],"113000","100000","13%")
    actual=vat["recorded"](run,"首发核对")
    run.check("原单据和净额",actual[:3],["100000.00","100000.00","lines"])
    row=actual[3][0] if actual[3] else {}
    run.check("核对票面",[row.get(k) for k in ("documentTotal","taxBasis","taxRate","freightStatus","insuranceStatus")],
              ["113000","gross","13","included","included"])
    run.ask("明确改为",vat["edit"])
    run.check("仍为一条",len(vat["recorded"](run,"避免重复")[3]),1)
    page.reload(wait_until="domcontentloaded")
    run.check("刷新后净额及来源",vat["recorded"](run,"刷新核对"),actual)
    run.ask("刷新再发",vat["edit"])
    run.check("原记录不变",vat["recorded"](run,"同票重发核对"),actual)
    next_step.click()
    page.locator("[data-sale-basis]").select_option("agreed")
    page.locator('[data-value="sale"]').fill("520000")
    next_step.click()
    expect(page.locator("#work")).to_contain_text("30%")
    run.answer("核对数值门槛","我这批货离30%还差多少？","达到 30%")


if __name__=="__main__":
    folder=qa["ROOT"]/"artifacts"/datetime.now().strftime("task026-first-invoice-%Y%m%d-%H%M%S%f")
    folder.mkdir()
    print(folder,flush=True)
    qa["CASES"].update(first=first,quick=lambda run:first(run,True))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        try:
            rows=[qa["exercise"](browser,folder/f"{w}-{key}",w,key,True) for w in (1440,390) for key in ("quick","first")]
            qa["save"](folder/"index.json",rows)
        finally:
            browser.close()
    raise SystemExit(int(any(r["status"]!="PASS" for r in rows)))
