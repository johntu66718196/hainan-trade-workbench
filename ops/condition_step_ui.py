"""只用条件页可见入口，在原单核对指定题。"""
from playwright.sync_api import expect


def reveal_condition(page, key):
    row = page.locator(f'[data-condition-row="{key}"]')
    row.wait_for(state="attached")
    if not row.is_visible():
        jump = page.locator("details[data-condition-jump]")
        if jump.get_attribute("open") is None:
            jump.locator(":scope > summary").click()
        jump.locator(f'[data-condition-open="{key}"]').click()
    expect(row).to_be_visible()
    return row
