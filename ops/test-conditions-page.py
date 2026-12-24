"""The six eligibility questions share one page: answer, change and review them without turning pages."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from film import skip_opening  # noqa: E402
import argparse
import json
from playwright.sync_api import expect, sync_playwright
from condition_step_ui import reveal_condition

LABELS=["业务描述","卖到哪里","进口料件","境内采购","内销价","增值率","条件核对","报价","参考结论"]
CONDITIONS=["legal","industry","filing","process","exceptions","regime"]
STORY="我想进口冻牛肉，在海南做成牛肉干，再卖到内地。"
ANSWERS={"industry":"yes","filing":"yes","process":"make","exceptions":"clear","regime":"bonded"}


def advance(page, step):
    if page.locator("body").get_attribute("data-page")==str(step):
        page.locator('#controls button[data-action="next"]').click()
    expect(page.locator("body")).to_have_attribute("data-page",str(step+1))


def open_conditions(page, base):
    page.goto(base,wait_until="domcontentloaded")
    skip_opening(page)
    expect(page.locator("body")).to_have_attribute("data-page","0")
    page.locator("#story").fill(STORY)
    page.locator('#controls button[data-action="next"]').click()
    expect(page.locator("body")).to_have_attribute("data-page","1")
    for step in range(1,6):
        advance(page,step)


def verify_page(browser, base, width):
    context=browser.new_context(locale="zh-CN",viewport={"width":width,"height":900},reduced_motion="reduce")
    page=context.new_page()
    page.set_default_timeout(12000)
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    open_conditions(page,base)

    # Nine pages in all; the seventh holds every condition.
    steps=page.locator("#progress button")
    expect(steps).to_have_count(len(LABELS))
    for index,label in enumerate(LABELS):
        # Page 2 names itself after the triage question it is asking (sales destination, process, producer).
        if index!=1:expect(steps.nth(index)).to_contain_text(label)
    expect(page.locator("body")).to_have_attribute("data-stage","条件核对")
    expect(page.locator('#progress button[aria-current="step"] span')).to_have_text("07")
    # The page names its step once, in the progress bar; no numbered label repeats it above the title.
    expect(page.locator(".scene-index,#station,#chapter")).to_have_count(0)
    rows=page.locator("#work [data-condition-row]")
    expect(rows).to_have_count(len(CONDITIONS))
    assert [rows.nth(i).get_attribute("data-condition-row") for i in range(len(CONDITIONS))]==CONDITIONS
    row=lambda name: page.locator(f'#work [data-condition-row="{name}"]')
    pick=lambda name,answer: row(name).locator(f'[data-condition="{name}"][data-answer="{answer}"]')
    expect(row("legal")).to_have_attribute("data-current","true")
    expect(page.locator("#work [data-current]")).to_have_count(1)
    for name in CONDITIONS:
        reveal_condition(page, name)
        expect(row(name).locator("h3")).to_be_visible()
        assert row(name).locator("[data-answer]").count()>=3
        # Skipping the process question on page 2 records it as "to be confirmed"; every other row starts empty.
        expect(row(name).locator('[aria-pressed="true"]')).to_have_count(1 if name=="process" else 0)
    expect(pick("process","unknown")).to_have_attribute("aria-pressed","true")
    expect(page.locator("#policy-evidence")).to_have_count(1)

    # An answer is recorded in place: no page turn, and the next open question is marked.
    reveal_condition(page, "legal")
    pick("legal","yes").click()
    page.wait_for_timeout(700)
    expect(page.locator("body")).to_have_attribute("data-page","6")
    expect(pick("legal","yes")).to_have_attribute("aria-pressed","true")
    expect(pick("legal","yes")).to_be_focused()
    expect(row("industry")).to_have_attribute("data-current","true")

    # A typed answer goes to the row being answered, and the row shows it at once.
    def say(text):
        page.locator("#companion-question").fill(text)
        page.locator("[data-companion-send][type=submit]").click()
        expect(page.locator(".companion-answer").last).to_contain_text("已记")
    page.locator("[data-companion-toggle]").click()
    say("是")
    expect(pick("industry","yes")).to_have_attribute("aria-pressed","true")
    expect(pick("legal","yes")).to_have_attribute("aria-pressed","true")
    expect(row("filing")).to_have_attribute("data-current","true")
    page.locator("[data-companion-toggle]").click()
    reveal_condition(page, "process")
    page.locator("[data-companion-toggle]").click()
    say("仅换包装")
    expect(pick("process","pack")).to_have_attribute("aria-pressed","true")
    page.locator("[data-companion-toggle]").click()
    reveal_condition(page, "filing")
    page.locator("[data-companion-toggle]").click()
    say("已备案")
    expect(pick("filing","yes")).to_have_attribute("aria-pressed","true")
    page.locator("[data-companion-toggle]").click()

    # Clicking a later question makes it the row being answered; a note opened there stays open while other rows are answered.
    expect(row("process").locator(".condition-more")).to_be_hidden()
    reveal_condition(page, "process")
    row("process").locator("h3").click()
    expect(row("process")).to_have_attribute("data-current","true")
    expect(page.locator("#work [data-current]")).to_have_count(1)
    note=row("process").locator('details:has([data-public="processDetail"])')
    note.locator("summary").click()
    row("process").locator('[data-public="processDetail"]').fill("焙炒、切片、密封包装")
    for name,answer in ANSWERS.items():
        if pick(name,answer).get_attribute("aria-pressed")!="true":
            reveal_condition(page, name)
            pick(name,answer).click()
        expect(pick(name,answer)).to_have_attribute("aria-pressed","true")
    assert note.get_attribute("open") is not None,"an opened note survives answering"
    expect(row("process").locator('[data-public="processDetail"]')).to_have_value("焙炒、切片、密封包装")
    expect(page.locator("#work [data-current]")).to_have_count(0)
    expect(page.locator("body")).to_have_attribute("data-page","6")

    # Any answer can be changed, and taken back, where it stands.
    reveal_condition(page, "legal")
    pick("legal","no").click()
    expect(pick("legal","no")).to_have_attribute("aria-pressed","true")
    expect(pick("legal","yes")).to_have_attribute("aria-pressed","false")
    reveal_condition(page, "filing")
    pick("filing","yes").click()
    expect(row("filing").locator('[aria-pressed="true"]')).to_have_count(0)
    expect(row("filing")).to_have_attribute("data-current","true")
    reveal_condition(page, "filing")
    pick("filing","no").click()
    reveal_condition(page, "filing")
    expect(row("filing").locator(".condition-alert")).to_be_visible()
    expect(row("filing").locator(".condition-alert")).to_contain_text("请关务同事核对")
    # Each row has its own question-mark hint.
    for name in CONDITIONS:
        expect(row(name).locator(".question-help-heading .question-help-trigger")).to_have_count(1)
    reveal_condition(page, "regime")
    row("regime").locator(".question-help-heading .question-help-trigger").click()
    expect(page.locator(".question-help-pop")).to_contain_text("报关单")

    # Cost and report follow directly.
    advance(page,6)
    expect(page.locator("body")).to_have_attribute("data-stage","报价")
    advance(page,7)
    expect(page.locator("body")).to_have_attribute("data-stage","参考结论")
    expect(page.locator("#results")).to_be_visible()
    expect(page.locator("#results")).to_contain_text("海南登记与独立法人")
    expect(page.locator('#controls button[data-action="workorder"]')).to_be_visible()

    # Going back lands on the one page with the answers intact.
    page.locator('#progress [data-step="6"]').click()
    expect(page.locator("body")).to_have_attribute("data-page","6")
    expect(pick("legal","no")).to_have_attribute("aria-pressed","true")
    expect(pick("regime","bonded")).to_have_attribute("aria-pressed","true")
    saved=page.evaluate("()=>Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k)]))")
    assert not errors,errors
    context.close()
    return saved


def verify_saved_progress(browser, base, saved, width):
    """A visit saved under the 15-page layout reopens on the matching page of the 9-page one."""
    key=next(k for k in saved if k.startswith("hainan-trade-voyage-v"))
    state=json.loads(saved[key])
    for was,now,label in ((10,6,"条件核对"),(13,7,"报价"),(14,8,"参考结论")):
        old={k:v for k,v in saved.items() if k!=key}
        old["hainan-trade-voyage-v19"]=json.dumps({**state,"step":was,"furthest":14})
        context=browser.new_context(locale="zh-CN",viewport={"width":width,"height":900},reduced_motion="reduce")
        context.add_init_script("(entries=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');for(const [k,v] of Object.entries(entries))localStorage.setItem(k,v);})("+json.dumps(old)+")")
        page=context.new_page()
        page.set_default_timeout(12000)
        page.goto(base,wait_until="domcontentloaded")
        skip_opening(page)
        expect(page.locator("body")).to_have_attribute("data-page",str(now))
        expect(page.locator("body")).to_have_attribute("data-stage",label)
        expect(page.locator('#progress [data-step="8"]')).to_have_count(1)
        assert page.locator("#progress button:not([disabled])").count()==len(LABELS)-1,"every page already visited stays reachable"
        context.close()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("base")
    parser.add_argument("--width",type=int,default=1280)
    args=parser.parse_args()
    with sync_playwright() as p:
        browser=p.chromium.launch()
        saved=verify_page(browser,args.base,args.width)
        verify_saved_progress(browser,args.base,saved,args.width)
        browser.close()
    print(json.dumps({"pages":len(LABELS),"conditions":CONDITIONS,"width":args.width,"savedProgress":"converted"},ensure_ascii=False))


if __name__=="__main__":
    main()
