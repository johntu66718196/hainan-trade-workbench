"""测试用：首页的开场短片会盖住页面。页面打开后如果出现，就点“跳过开场”。

    from film import skip_opening  # 在 ops/ 下的测试脚本里
    page.on("load", lambda _: skip_opening(page))   # 或在 goto 之后直接调用
"""
from playwright.sync_api import Error as PlaywrightError


def skip_opening(page, timeout=3000):
    film = page.locator("#opening-film")
    try:
        film.wait_for(state="visible", timeout=timeout)
        film.get_by_role("button", name="跳过开场").click(timeout=timeout)
        film.wait_for(state="hidden", timeout=timeout)
        return True
    except PlaywrightError:
        return False
