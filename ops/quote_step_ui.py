"""通过报价页的可见按钮到达原控件，不改价格口径、比较方案或计税方式。"""
from playwright.sync_api import expect


_COSTS = {"quoteCommonCost", "quoteOrdinaryDuty", "quoteReliefCost"}
_COMPARISON = {"rate", "paid", "baseline", "extra"}
_MODES = {"compareMode": "[data-compare-mode]", "dutyMode": "[data-duty-mode]"}


def _open(panel):
    if panel.get_attribute("open") is None:
        panel.locator(":scope > summary").click()


def _show_costs(page):
    sale = page.locator("details.quote-sale[open]")
    compare = page.locator("details.quote-compare[open]")
    if sale.is_visible():
        sale.locator("[data-quote-cost]").click()
    if compare.is_visible():
        close = compare.locator("[data-compare-close]")
        if close.is_visible():
            close.click()
        else:
            # 切换方式或编辑分项时，底部的返回按钮也收起了。
            compare.locator(":scope > summary").click()


def reveal_quote_field(page, key):
    """只展开指定栏所在段。依赖方案的字段由用例先明确选好方案。"""
    if key not in _COSTS and key not in _COMPARISON and key not in _MODES and key != "sale":
        raise ValueError(f"未识别的报价字段 {key!r}")
    field = page.locator(_MODES.get(key, f'[data-value="{key}"]'))
    if not field.is_visible():
        if key == "sale":
            _open(page.locator("details.quote-sale"))
        elif key in _COSTS:
            _show_costs(page)
        else:
            compare = page.locator("details.quote-compare")
            _open(compare)
            if not field.is_visible():
                if key in _MODES:
                    _open(compare.locator("details.quote-method"))
                else:
                    back = compare.locator("[data-compare-return]:visible")
                    if back.is_visible():
                        back.click()
    expect(field).to_be_visible()
    return field


def reveal_duty_field(page, index, key):
    """逐行展开已存在的料件，不自动选分项计税，也不添加新行。"""
    if not isinstance(index, int) or index < 0 or key not in {"name", "amount", "rate", "basis"}:
        raise ValueError(f"未识别的料件行或字段 {index!r} {key!r}")
    field = page.locator(f'[data-duty-index="{index}"][data-duty-field="{key}"]')
    if not field.is_visible():
        compare = page.locator("details.quote-compare")
        _open(compare)
        if not field.is_visible():
            row = compare.locator(f'details[data-duty-row="{index}"]')
            _open(row)
            basis = row.locator("details.quote-basis")
            if key == "basis":
                _open(basis)
            elif basis.get_attribute("open") is not None:
                basis.locator(":scope > summary").click()
    expect(field).to_be_visible()
    return field
