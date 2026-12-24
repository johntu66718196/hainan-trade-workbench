"""Local, isolated studio + guest. No production URL, secrets or model required."""
import json
from pathlib import Path
import runpy
from types import SimpleNamespace
from unittest.mock import patch
from datetime import datetime
import os

from playwright.sync_api import expect, sync_playwright

helper=runpy.run_path(str(Path(__file__).with_name("test-owner-browser.py")))
journey=runpy.run_path(str(Path(__file__).with_name("test-route-handoff-browser.py")))
options=SimpleNamespace(isolated=True,expect_mode="local")
proof=Path("artifacts")/("task026-studio-"+datetime.now().strftime("%Y%m%d-%H%M%S%f"))


def exercise(browser,width):
    with helper["service"](options) as (base,code):
        sessions=[]
        errors=[]
        for _ in range(2):
            ctx=browser.new_context(viewport={"width":width,"height":850},reduced_motion="reduce",service_workers="block")
            ctx.route("**/*",lambda route:route.continue_() if route.request.url.startswith(base) else route.abort())
            ctx.route_web_socket("**/*", lambda ws:ws.close())
            ctx.on("page",lambda p:p.on("pageerror",lambda e:errors.append(str(e))))
            sessions.append(ctx)
        admin,guest=sessions
        url=base+"api/owner/improve"
        assert guest.request.post(url,data={"requestId":"guest"},max_redirects=0).status==401
        helper["login"](admin,base,code)
        page=admin.new_page()
        page.goto(base+"?studio=1")
        toolbar=page.locator(".studio-toolbar")
        toolbar.locator(":scope > summary").click()
        cards=toolbar.locator(".studio-list [data-studio-preview]")
        with page.expect_response(url) as response:
            toolbar.get_by_role("button",name="检查并起草").click()
        result=response.value.json()
        assert result["mode"]=="local" and result["total"]==11 and result["remaining"]==8
        packet=response.value.request.post_data_json
        assert set(packet)=={"requestId"}
        assert admin.request.post(url,data=packet).json()["items"]==result["items"]
        expect(cards).to_have_count(3)
        expect(toolbar).to_contain_text("3 份待审草稿")
        assert not helper["public_items"](guest,base)
        item=result["items"][0]["id"]
        card=toolbar.locator(f'[data-studio-preview="{item}"]')
        expect(card).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        page.screenshot(path=str(proof/f"{width}-preview.png"))
        card.locator("[data-studio-action=publish]").click()
        expect(card).to_contain_text("已发布")
        viewer=guest.new_page()
        journey["new_order"](viewer,base,"进口意大利阀芯，在海南加工调节阀，销往苏州。")
        for name,amount in zip(("imported","domestic","sale","tariffRate"),("300000","100000","520000","12")):
            viewer.locator("#"+name).fill(amount)
        journey["submit"](viewer)
        viewer.locator('#progress button[data-step="2"]').click()
        expect(viewer.locator('[data-value="imported"]')).to_have_value("300000")
        expect(viewer.locator(".studio-header")).to_have_count(0)
        sheet=viewer.locator(f'[data-workflow-id="{item}"]')
        sheet.locator("summary").click()
        expect(sheet).to_contain_text("批次与实际用量是否对应")
        sheet.scroll_into_view_if_needed()
        viewer.screenshot(path=str(proof/f"{width}-visitor.png"))
        card.locator("..").locator(":scope > summary").click()
        card.locator("[data-studio-action=withdraw]").click()
        expect(card).to_contain_text("已撤回")
        viewer.reload()
        expect(sheet).to_have_count(0)
        assert not helper["public_items"](guest,base)
        assert admin.request.post(url,data=packet).json()["items"][0]["status"]=="withdrawn"
        # The fourth pass contains the domestic invoice hint. Only publish that one.
        for count,left in ((6,5),(9,2),(11,0)):
            with page.expect_response(url) as response:
                toolbar.get_by_role("button",name="再次检查").click()
            scan=response.value.json()
            assert scan["remaining"]==left
            expect(cards).to_have_count(count)
        note=next(i for i in scan["items"] if i["exercise"].get("term")=="含税采购")
        detail=toolbar.locator(f'[data-studio-preview="{note["id"]}"]')
        if not detail.is_visible():
            detail.locator("..").locator(":scope > summary").click()
        detail.locator("[data-studio-action=publish]").click()
        expect(detail).to_contain_text("已发布")
        viewer.reload()
        hint=viewer.locator(f'[data-field-hint-id="{note["id"]}"]')
        expect(hint).to_have_count(0)
        viewer.locator('#progress button[data-step="3"]').click()
        expect(hint).to_contain_text("按发票填增值税率")
        expect(viewer.locator('[data-value="domestic"]')).to_have_value("100000")
        hint.scroll_into_view_if_needed()
        viewer.screenshot(path=str(proof/f"{width}-invoice.png"))
        detail.locator("..").locator(":scope > summary").click()
        detail.locator("[data-studio-action=withdraw]").click()
        expect(detail).to_contain_text("已撤回")
        viewer.reload()
        expect(hint).to_have_count(0)
        assert not guest.request.get(base+"api/classroom/published").json().get("fieldNotes")
        with page.expect_response(url) as response:
            toolbar.get_by_role("button",name="再次检查").click()
        assert response.value.json()["items"]==[]
        expect(cards).to_have_count(11)
        for session in sessions:session.close()
        assert not errors,errors
        return dict(width=width,mode=result["mode"],drafts=len(result["items"]),guestDenied=True,
                    checkedInGuestPage=True,replayVerified=True,withdrawn=True,invoiceChecked=True,
                    stoppedAt=11,noAutoRevival=True)


if __name__=="__main__":
    proof.mkdir(parents=True)
    print(proof,flush=True)
    with patch.dict(os.environ,{"POLICY_REFRESH_HOURS":"0","DEEPSEEK_API_KEY":""}),sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",args=["--disable-background-networking"])
        try:
            results=[exercise(browser,width) for width in (1440,390)]
        finally:
            browser.close()
    (proof/"results.json").write_text(json.dumps(results,indent=2),encoding="utf-8")
    print(results)
