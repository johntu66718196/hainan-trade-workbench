"""用单据页的“核对其他项”展开指定行的输入框或汇率按钮。"""
from playwright.sync_api import expect


def show_in_details(field):
    """从外到内展开原生折叠区，兼容直接可见的按钮和已展开的价格口径。"""
    field.wait_for(state="attached")
    for panel in field.locator("xpath=ancestor::details").all():
        if panel.get_attribute("open") is None:
            panel.locator(":scope > summary").click()
    expect(field).to_be_visible()
    return field


def show_document_field(field):
    field.wait_for(state="attached")
    if not field.is_visible():
        # 以本次渲染后的分组为准。切换币种或税费选项后，分组及其顺序都可能变化。
        group = field.locator("xpath=ancestor::*[@data-doc-group][1]")
        target = group.get_attribute("data-doc-group")
        editor = group.locator("xpath=ancestor::*[@data-document-editor][1]")
        jump = editor.locator("details[data-doc-jump]")
        show_in_details(jump.locator(f'button[data-doc-show="{target}"]')).click()
    expect(field).to_be_visible()
    return field
