"""通过路线页原有按钮显示输入栏或切换教学示例，兼容未分步的页面。"""
from playwright.sync_api import expect


STEPS = {
    "imported": "amounts", "domestic": "amounts", "sale": "amounts",
    "tariffRate": "rate",
    "onList": "status", "checks": "status", "regime-note": "status",
    "extraPerBatch": "cost", "oneOff": "cost", "batches": "cost",
    "days": "fund", "fundRate": "fund", "vatRate": "fund",
}


def reveal_route_field(page, key):
    """只打开目标栏所在段，返回可见的原始 locator，填写和断言由调用方完成。"""
    key = key.removeprefix("#")
    step = STEPS[key]
    field = page.locator("#" + key)
    field.wait_for(state="attached")
    if not field.is_visible() and step in ("cost", "fund"):
        panel = page.locator("#entry details")
        if panel.get_attribute("open") is None:
            panel.locator(":scope > summary").click()
    if not field.is_visible():
        current = page.locator("#entry").get_attribute("data-route-step")
        if current is not None and current != step:
            page.locator(f'[data-route-show="{step}"]').click()
    expect(field).to_be_visible()
    return field


def route_example(page, key):
    """按需展开示例，点击指定按钮一次。返回已点击的 locator，勿重复点击。"""
    button = page.locator(f'#goods [data-id="{key}"]')
    button.wait_for(state="attached")
    if not button.is_visible():
        panel = page.locator("details#export-examples")
        if panel.get_attribute("open") is None:
            panel.locator(":scope > summary").click()
    expect(button).to_be_visible()
    button.click()
    return button
