"""Operate the same case picker that an enterprise visitor sees."""
from playwright.sync_api import expect


def open_picker(page):
    trigger = page.locator("#role-select")
    if trigger.get_attribute("aria-expanded") != "true":
        trigger.click()
    expect(page.locator("#role-options")).to_be_visible()
    return page.locator("#role-options")


def choose_case(page, case):
    panel = open_picker(page)
    panel.locator(f'button[data-role-case="{case["id"]}"]').click()
    expect(panel).to_be_hidden()
    expect(page.locator("#role-select")).to_contain_text(case["role"])
    expect(page.locator("#story")).to_have_value("模拟询单｜" + case["story"])
    expect(page.locator("body")).to_have_attribute("data-page", "0")
    story = page.locator("#story")
    assert story.evaluate("e => e.scrollHeight <= e.clientHeight + 1"), "The selected case is clipped"
