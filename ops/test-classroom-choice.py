"""Check that the classroom assistant explains the option the learner actually selected."""
import argparse
from contextlib import nullcontext
from pathlib import Path
import re
import runpy

from playwright.sync_api import expect, sync_playwright


QUESTION = "我选的这项该怎么判断？"


def check(browser, base, width):
    page = browser.new_page(viewport={"width": width, "height": 844},
                            is_mobile=width < 500, has_touch=width < 500,
                            locale="zh-CN", reduced_motion="reduce")
    try:
        url = base.rstrip("/") + "/"
        curriculum = page.request.get(url + "classroom-curriculum.json")
        assert curriculum.ok, f"Could not load the lesson bank ({curriculum.status})"
        lessons = {lesson["id"]: lesson for lesson in curriculum.json()["lessons"]}
        hs, origin = lessons["hs"], lessons["origin"]
        page.goto(url + "?classroom=1&lesson=hs", wait_until="domcontentloaded")
        dialog = page.locator("#tariff-classroom")
        assistant = dialog.locator("#tariff-companion")
        toggle = assistant.locator("[data-companion-toggle]")
        field = assistant.locator("#companion-question")
        turns = assistant.locator(".companion-turn")

        def close_chat():
            if field.is_visible():
                toggle.click()

        def open_chat():
            if not field.is_visible():
                toggle.click()
            expect(field).to_be_visible()

        def response(trigger):
            # Count before each send: consecutive questions are deliberately identical.
            previous = turns.count()
            trigger()
            expect(turns).to_have_count(previous + 1, timeout=20000)
            answer = turns.last.locator(".companion-answer")
            expect(answer).not_to_be_empty(timeout=90000)
            return answer

        def ask(question):
            open_chat()
            field.fill(question)
            return response(lambda: field.press("Enter"))

        def choose(lesson, index):
            close_chat()
            option = lesson["options"][index]
            letter = chr(65 + index)
            label = re.compile(r"选项\s*" + letter, re.I)
            radio = dialog.get_by_role("radio", name=option["text"], exact=True)
            radio.check()
            expect(radio).to_be_checked()
            open_chat()
            context = assistant.locator(":is(.companion-scene, .companion-intro):visible")
            current_choice = re.compile(r"(?:选项|(?:已|你)选(?:了|择了?)?)\s*" + letter, re.I)
            expect(context.filter(has_text=current_choice).first).to_be_visible()
            answer = ask(QUESTION)
            expect(answer).to_contain_text(label)
            expect(answer).to_contain_text(option["feedback"])
            for other in lesson["options"]:
                if other["id"] != option["id"]:
                    expect(answer).not_to_contain_text(other["feedback"])
            return answer

        expect(dialog.locator("[data-current-lesson]")).to_have_attribute("data-current-lesson", "hs")
        dialog.locator("[data-course-action=exercise]").click()
        empty = ask(QUESTION)
        expect(empty).to_contain_text(re.compile("先.{0,15}选|还没.{0,8}选|尚未.{0,6}选"))
        for option in hs["options"]:
            expect(empty).not_to_contain_text(option["feedback"])
        close_chat()
        hint = response(lambda: dialog.locator("[data-course-action=hint]").click())
        expect(hint).to_contain_text(re.compile("整套|整阀|完整蝶阀|电机|零件"))
        for option in hs["options"]:
            expect(hint).not_to_contain_text(option["feedback"])
        assert dialog.locator("[name=course-choice]:checked").count() == 0

        for index in range(len(hs["options"])):
            choose(hs, index)
        close_chat()
        dialog.locator("[data-course-action=check]").click()
        expect(dialog.locator("[data-course-feedback]")).to_contain_text(hs["options"][2]["feedback"])
        submitted = response(lambda: dialog.locator("[data-course-action=assistant]").click())
        expect(submitted).to_contain_text(re.compile(r"选项\s*C"))
        expect(submitted).to_contain_text(hs["options"][2]["feedback"])

        close_chat()
        dialog.locator("[data-course-action=map]").click()
        dialog.locator('.course-tiles [data-course-open="origin"]').click()
        dialog.locator("[data-course-action=exercise]").click()
        empty = ask(QUESTION)
        expect(empty).to_contain_text(re.compile("先.{0,15}选|还没.{0,8}选|尚未.{0,6}选"))
        answer = choose(origin, 2)
        expect(answer).not_to_contain_text(hs["options"][2]["feedback"])
        print(f"PASS {width}px: HS A/B/C, no choice, lesson hint, submission, new lesson")
    finally:
        page.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--url", help="Run against a live site including its base path")
    args = cli.parse_args()
    local_site = runpy.run_path(str(Path(__file__).with_name("test-harness-coach.py")))["local_site"]
    site = nullcontext(args.url) if args.url else local_site(order_turns=True)
    with site as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width in (1440, 390):
                check(browser, base, width)
        finally:
            browser.close()
