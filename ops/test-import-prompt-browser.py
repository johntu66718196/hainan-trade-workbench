"""TASK-027. Verify the unsolicited import prompt after a visible document adoption."""
import argparse
import json
import re
import runpy
import traceback
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from document_step_ui import show_document_field, show_in_details
from film import skip_opening

OPS = Path(__file__).resolve().parent
QA = runpy.run_path(str(OPS / "test-qa-assistant-browser.py"))
QUOTE = QA["QUOTE"]  # test-auto-quote-browser.py, including its isolated_page and static allowlist
BASE = "http://127.0.0.1:8875/"
STORY = "从日本进口密封轴承，在海南组装成水泵，成品卖到广东。境内采购2万元，内销成交价12万元。"
AMOUNT = '[data-value="imported"]'
INVITE = "#tariff-companion .companion-invitation"
FIRST = 1200 * 1100 * Decimal("0.047") + 7200 + 360
BOTH = FIRST + 1000 + 50 * Decimal("7.8")
ASKS_TOTAL = re.compile(r"整批金额是多少|(?:进口料件|整批).{0,12}(?:多少[钱元]?|几元)[?？]")


def save(file, data):
    with file.open("x", encoding="utf-8") as output:
        json.dump(data, output, ensure_ascii=False, indent=2)


def settle(page):
    # The invitation is scheduled by the document's trusted click handler on the next paint.
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))")


def exercise(page, folder, data):
    invite = page.locator(INVITE)
    amount = page.locator(AMOUNT)
    warning = page.locator("[data-quote-warning]")

    def fresh_click(button):
        if button.get_attribute("data-action") == "use-lines":
            # Keep the read-only total above the mobile invitation in the same viewport.
            page.locator("#controls").scroll_into_view_if_needed()
        button.scroll_into_view_if_needed()
        settle(page)
        page.keyboard.press("Escape")
        expect(invite).to_be_hidden()
        button.click()
        settle(page)

    def observe(name, expected):
        order = parse_qs(urlsplit(page.url).query)["order"][0]
        if data.setdefault("order", order) != order:
            raise AssertionError("操作中切换了订单")
        expect(amount).to_have_value("" if expected is None else f"{expected:.2f}")
        if expected is None:
            expect(invite).to_be_visible()
        else:
            expect(warning).to_contain_text(f"已采用单据合计 {expected:,.0f} 元")
            expect(amount).to_have_attribute("readonly", "")
        visible = invite.is_visible()
        prompt = invite.locator("p").inner_text() if visible else ""
        step = dict(name=name, amount=amount.input_value(), readonly=amount.get_attribute("readonly") is not None,
                    warning=warning.inner_text(), notice=page.locator("#notice").inner_text(), visible=visible,
                    prompt=prompt, asksTotal=bool(ASKS_TOTAL.search(prompt)), screenshot=name+".png")
        data["steps"].append(step)
        page.screenshot(path=folder / step["screenshot"], animations="disabled")
        if expected is not None and step["asksTotal"]:
            data["failures"].append(name)

    def field(row, key):
        return show_document_field(page.locator(f'[data-line-num="{row}"][data-line-field="{key}"]'))

    def enter(row, **values):
        for key, value in values.items():
            control = field(row, key)
            if key in {"mode", "currency", "importBasis", "freightStatus", "freightCurrency", "insuranceStatus"}:
                control.select_option(value)
            else:
                control.fill(value)
            expect(control).to_have_value(value)

    page.goto(BASE + "?journey=new", wait_until="domcontentloaded")
    skip_opening(page)
    page.locator("#story").fill(STORY)
    page.locator("#story").press("Enter")
    expect(page.locator("body")).to_have_attribute("data-page", "1")
    fresh_click(page.locator('button[data-action="next"]:visible').first)
    observe("01-空白对照", None)
    page.locator('[data-document-mode="unit"]').click()
    enter(0, currency="JPY", unitPrice="1100", exchange="0.047", quantity="1200", unit="套",
          importBasis="", freightStatus="extra", freightAmount="7200", insuranceStatus="extra", insuranceAmount="360")
    apply = page.locator('[data-action="use-lines"]')
    fresh_click(show_in_details(apply))
    observe("02-采用一行", FIRST)
    show_in_details(page.locator('[data-action="add-line"]')).click()
    enter(1, mode="total", documentTotal="1000", freightStatus="extra", freightCurrency="EUR",
          freightAmount="50", freightFx="7.8", insuranceStatus="included")
    expect(field(0, "unitPrice")).to_have_value("1100")
    expect(field(1, "freightFx")).to_have_value("7.8")
    expect(page.locator("[data-document-editor]")).to_have_attribute("data-doc-current", "1:freightFx")
    fresh_click(show_in_details(apply))
    observe("03-采用两行", BOTH)
    page.reload(wait_until="domcontentloaded")
    expect(amount).to_have_value(f"{BOTH:.2f}")
    fresh_click(page.locator("details[data-doc-jump] > summary"))
    observe("04-刷新后核对其他项", BOTH)
    fresh_click(show_in_details(apply))
    observe("05-刷新后再采用", BOTH)


def run(browser, folder, width):
    folder.mkdir()
    data = dict(width=width, story=STORY, steps=[], errors=[], failures=[], assets={}, blocked={}, api=[], unexpected=[])
    page = QUOTE["isolated_page"](browser, width, BASE, data["errors"])
    QA["serial_assets"](page.context, data)
    page.set_default_timeout(8000)

    def inspect(request):
        path = urlsplit(request.url).path
        if not request.url.startswith(BASE) or path == "/api/quote-rates":
            data["unexpected"].append("off-origin" if not request.url.startswith(BASE) else path)
        if request.method not in {"GET", "HEAD"} or path not in QUOTE["PUBLIC"]:
            key = request.method + " " + path
            data["blocked"][key] = data["blocked"].get(key, 0) + 1

    def response_seen(response):
        path = urlsplit(response.url).path
        if path.startswith("/api/"):
            data["api"].append([path, response.status])
            if response.status != 503:
                data["unexpected"].append(path)

    page.on("request", inspect)
    page.on("response", response_seen)
    try:
        exercise(page, folder, data)
    except Exception:
        data["errors"].append(traceback.format_exc())
        if not page.is_closed():
            page.screenshot(path=folder / "error.png", animations="disabled")
    finally:
        page.context.close()
        data["status"] = "ERROR" if data["errors"] or data["unexpected"] else "FAIL" if data["failures"] else "PASS"
        save(folder / "result.json", data)
    print(width, data["status"], data["failures"], data["errors"][:1], flush=True)
    return dict(width=width, status=data["status"], failures=data["failures"], file=f"{width}/result.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", nargs="+", type=int, choices=(390, 1440), default=[390, 1440])
    widths = parser.parse_args().widths
    proof = OPS.parent / "artifacts" / datetime.now().strftime("task027-ai-%Y%m%d-%H%M%S%f")
    proof.mkdir()
    print(proof, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            runs = [run(browser, proof / str(width), width) for width in dict.fromkeys(widths)]
            save(proof / "index.json", dict(browser=browser.version, runs=runs,
                 scriptSHA256=sha256(Path(__file__).read_bytes()).hexdigest()))
        finally:
            browser.close()
    return max({"PASS": 0, "FAIL": 1, "ERROR": 2}[item["status"]] for item in runs)


if __name__ == "__main__":
    raise SystemExit(main())
