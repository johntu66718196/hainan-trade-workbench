"""Verify an owner's two real publications in an independent guest browser, then withdraw them.

Local offline: python ops/test-owner-browser.py --isolated --expect-mode local
Cloud: set HAINAN_STUDIO_CODE_FILE and pass --url https://indusmind.ai/hainan-trade/
Use --expect-mode harness to require a live, source-reading author.
"""
import argparse
import json
import os
from contextlib import contextmanager
from pathlib import Path
import sys
import tempfile
from threading import Thread
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


FIRST = "给课堂加一道关于进口主石与境内金托的练习"
SECOND = "在工序判断页增加组装阀门的工艺资料核对项"
CLOUD = "https://indusmind.ai/hainan-trade/"


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def server_url(value):
    base = value.rstrip("/") + "/"
    parsed = urlsplit(base)
    local = parsed.hostname in {"127.0.0.1", "::1", "localhost"} and parsed.scheme in {"https", "http"}
    if not (local or base == CLOUD) or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("请选择本机回环地址或已登记的本站 HTTPS 地址。")
    return base


def read_code(path):
    source = path or os.getenv("HAINAN_STUDIO_CODE_FILE")
    code = Path(source).read_text(encoding="utf-8-sig").strip() if source else os.getenv("HAINAN_STUDIO_TEST_CODE", "").strip()
    if not code:
        raise ValueError("请指定 --code-file，或使用 HAINAN_STUDIO_CODE_FILE / HAINAN_STUDIO_TEST_CODE。")
    return code


@contextmanager
def service(args):
    if not args.isolated:
        yield server_url(args.url), read_code(args.code_file)
        return
    from unittest.mock import patch
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import owner_access
    import server
    with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {
        "APP_DATA_DIR": folder, "HOST": "127.0.0.1", "COOKIE_SECURE": "0", "APP_BASE_PATH": "/",
        "TRUST_PROXY": "0", "HAINAN_STUDIO_CLOUD_MIRROR": "0",
    }):
        app = server.Service()
        if args.expect_mode == "local":
            app.key = ""
        http = server.WorkbenchHTTPServer(("127.0.0.1", 0), server.Handler)
        http.app = app
        thread = Thread(target=http.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{http.server_port}/", owner_access.secret(app.store.path.parent)
        finally:
            app.quit.set()
            http.shutdown()
            http.server_close()
            thread.join(timeout=5)


def public_items(viewer, base):
    result = viewer.request.get(base+"api/classroom/published", max_redirects=0)
    check(result.ok, "访客未能读取公开发布物。")
    data = result.json()
    return {item["id"]: item for item in data["exercises"] + data["checklists"]}


def login(admin, base, code):
    try:
        result = admin.request.post(base+"api/studio/login", data={"code": code}, max_redirects=0)
    except Exception:
        # Transport diagnostics can contain request metadata. Report only the public endpoint status.
        raise RuntimeError("未能连接站长登录服务。") from None
    check(result.status == 200, f"站长登录服务返回 {result.status}。")
    cookie = result.headers.get("set-cookie", "").lower()
    check("httponly" in cookie and "samesite=strict" in cookie, "身份凭据缺少保护标记。")
    if base == CLOUD:
        check("secure" in cookie, "云端身份凭据缺少 HTTPS 保护标记。")


def propose(panel, author, student, base, prompt, publications, mode):
    question = panel.locator("#companion-question")
    question.fill(prompt)
    with author.expect_response(lambda r: r.url.endswith("/api/owner/propose"), timeout=100000) as response:
        question.press("Enter")
    result = response.value
    check(result.ok, f"创建草稿返回 {result.status}。")
    item = result.json()["item"]
    identifier = item["id"]
    draft_revision = item["revision"]
    publications[identifier] = draft_revision + 1
    check(identifier not in public_items(student, base), "草稿提前出现在公开目录。")
    check(item["validation"]["ok"], "草稿未校验。")
    check(mode == "either" or item["mode"] == mode, f"实际创作方式为 {item['mode']}。")
    card = panel.locator(f'.companion-turn [data-studio-preview="{identifier}"]').last
    expect(card).to_contain_text(item["exercise"]["title"])
    if item["mode"] == "local":
        expect(card).to_contain_text("已用核过依据的教材")
    with author.expect_response(lambda r: r.url.endswith("/api/owner/publish")) as published:
        card.locator("[data-studio-action=publish]").click()
    check(published.value.ok, "站长发布失败。")
    live = published.value.json()["item"]
    check(live["revision"] == publications[identifier], "发布版本与预览不一致。")
    row = public_items(student, base).get(identifier)
    check(row and row["revision"] == live["revision"], "独立访客看不到这次发布。")
    check(set(row) == set(item["exercise"]) | {"id","revision"}, "访客返回值超出公开教学字段。")
    raw = json.dumps(row, ensure_ascii=False)
    check(not any(word in raw for word in (prompt, "request_key", "runId", "usedTools", "deepseek_key.txt", "owner-login.txt")), "公开内容含站长私人字段。")
    check(all(ref["url"].startswith("https://") for ref in row["sources"]), "此版本缺少可阅的原文链接。")
    return card, item


def guest_exercise(learner, base, item, capture):
    definition = item["exercise"]
    check(all(name in definition["title"] for name in ("主石", "金托")), "课堂目录标题未交代两种料件。")
    learner.goto(base+"?classroom=1")
    dialog = learner.locator("#tariff-classroom")
    dialog.locator("[data-course-action=map]").click()
    dialog.locator(f'[data-course-published="{item["id"]}"]').click()
    expect(dialog.locator("h3")).to_have_text(definition["question"])
    incorrect = next(row for row in definition["options"] if row["id"] != definition["correctOptionId"])
    for option, feedback in [(incorrect["id"], incorrect["feedback"]), (definition["correctOptionId"], "答对了")]:
        dialog.locator(f'[name=course-choice][value="{option}"]').check()
        dialog.locator("[data-course-action=check]").click()
        expect(dialog.locator("[data-course-feedback]")).to_contain_text(feedback)
        if option == incorrect["id"]:
            dialog.locator("[data-course-action=retry]").click()
    check(learner.locator(".studio-header").count() == 0, "访客出现站长编辑控件。")
    with learner.expect_response(lambda r: r.url.endswith("/api/classroom/guide"), timeout=100000) as guide:
        dialog.locator("[data-course-action=assistant]").click()
    result = guide.value
    check(result.request.post_data_json["publishedId"] == item["id"], "答疑未绑定发布题。")
    check(result.ok or result.status == 503, f"答疑返回 {result.status}。")
    answer = dialog.locator(".companion-turn").last.locator(".companion-answer")
    expect(answer).not_to_have_text("")
    # An unavailable online guide must still explain this very exercise from its published basis.
    if not result.ok:
        expect(answer).to_contain_text(definition["explanation"][:10])
    if capture:
        learner.screenshot(path=str(capture/"published-classroom.png"))
    dialog.locator("[data-companion-toggle]").click()
    return result.status


def guest_checks(learner, base, item, capture):
    checklist = item["exercise"]
    check("阀门" in checklist["title"] and int(checklist["page"]) == 10, "工序标题或目标页面不正确。")
    learner.goto(base+"?journey=1")
    story = learner.locator("#story")
    story.fill("进口意大利阀芯，在海南加工调节阀，销往苏州。")
    story.press("Enter")
    learner.locator("[data-flow=mainland]").click()
    for page in range(2,11):
        learner.locator("[data-action=next]").click()
        expect(learner.locator("body")).to_have_attribute("data-page", str(page))
    sheet = learner.locator(f'[data-workflow-id="{item["id"]}"]')
    sheet.locator("summary").click()
    choice = sheet.locator("[data-workflow-check]").first
    choice.check()
    note = "演示工单已核对装配清单与试压记录"
    sheet.locator("[data-workflow-note]").fill(note)
    learner.reload()
    sheet.locator("summary").click()
    expect(choice).to_be_checked()
    expect(sheet.locator("[data-workflow-note]")).to_have_value(note)
    if capture:
        learner.screenshot(path=str(capture/"published-workflow.png"))
    return sheet


def cleanup(admin, guest, base, code, publications):
    public = public_items(guest, base)
    identifiers = [identifier for identifier in publications if identifier in public]
    if not identifiers:
        return
    state = admin.request.get(base+"api/owner/studio", max_redirects=0)
    if state.status == 401:
        login(admin, base, code)
    for identifier in identifiers:
        target = publications[identifier]
        check(public[identifier]["revision"] == target, f"条目 {identifier} 已被更新，保留外部版本。")
        packet = {"id":identifier,"revision":target,"requestId":"qa-"+uuid4().hex}
        for attempt in range(2):
            try:
                result = admin.request.post(base+"api/owner/withdraw", data=packet, max_redirects=0)
                check(result.ok or result.status == 409, f"撤回本次版本返回 {result.status}。")
                break
            except Exception:
                if attempt:
                    raise
    remaining = public_items(guest, base)
    check(all(i not in remaining for i in identifiers), "本次创建的发布物尚在访客目录中。")


def run(browser, base, code, mode, proof_dir):
    admin = browser.new_context(viewport={"width":1320,"height":860}, reduced_motion="reduce")
    student = browser.new_context(viewport={"width":1190,"height":860}, reduced_motion="reduce")
    author, learner = admin.new_page(), student.new_page()
    publications, sent, js_errors = {}, [], []
    for page in (author, learner):
        page.set_default_timeout(20000)
        page.on("pageerror", lambda _: js_errors.append(True))
    author.on("request", lambda r: sent.append(set(r.post_data_json)) if r.url.endswith("/api/owner/propose") else None)
    try:
        check(student.request.get(base+"api/owner/studio").status == 401, "站长工作台未隔离访客。")
        for action, packet in (("propose",{"instruction":FIRST}),("publish",{"id":"0"*32,"revision":1}),("withdraw",{"id":"0"*32,"revision":2})):
            check(student.request.post(base+"api/owner/"+action, data=packet).status == 401, "访客获得写入权限。")
        author.goto(base+"?studio=1")
        panel = author.locator("#tariff-companion")
        form = panel.locator("form:has(input[name=studio-code])")
        expect(form).to_be_visible()
        login(admin, base, code)
        author.reload()
        expect(panel.locator(".studio-toolbar")).to_be_visible()
        card, lesson = propose(panel, author, student, base, FIRST, publications, mode)
        guide = guest_exercise(learner, base, lesson, proof_dir)
        stale = admin.request.post(base+"api/owner/withdraw", data={"id":lesson["id"],"revision":lesson["revision"]})
        check(stale.status == 409, "过期的预览版本未被拒绝。")
        card.locator("[data-studio-action=withdraw]").click()
        expect(card).to_contain_text("已撤回")
        learner.goto(base+"?classroom=1")
        classroom = learner.locator("#tariff-classroom")
        classroom.locator("[data-course-action=map]").click()
        expect(classroom.locator(f'[data-course-published="{lesson["id"]}"]')).to_have_count(0)
        card, workflow = propose(panel, author, student, base, SECOND, publications, mode)
        sheet = guest_checks(learner, base, workflow, proof_dir)
        card.locator("[data-studio-action=withdraw]").click()
        expect(card).to_contain_text("已撤回")
        learner.reload()
        expect(sheet).to_have_count(0)
        panel.locator(".studio-toolbar summary").click()
        panel.locator(".studio-toolbar").get_by_role("button",name="退出").click()
        expect(form).to_be_visible()
        check(admin.request.get(base+"api/owner/studio").status == 401, "退出后仍能读取私人草稿。")
        check(sent == [{"instruction","requestId"},{"instruction","requestId"}] and not js_errors, "界面请求字段或脚本运行异常。")
        return {"site":base,"exercise":lesson["exercise"]["title"],"exerciseMode":lesson["mode"],
                "checklist":workflow["exercise"]["title"],"checklistMode":workflow["mode"],"guideHttpStatus":guide,
                "draftPrivate":True,"publicSchemaChecked":True,"visitorWritesDenied":True,"staleWriteRejected":True,"withdrawn":True}
    finally:
        try:
            if publications:
                cleanup(admin, student, base, code, publications)
        finally:
            student.close()
            admin.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group()
    target.add_argument("--url", default="http://127.0.0.1:19170/")
    target.add_argument("--isolated", action="store_true", help="启动临时站点，退出后清理独立数据")
    parser.add_argument("--code-file",type=Path)
    parser.add_argument("--expect-mode",choices=("harness","local","either"),default="either")
    parser.add_argument("--proof-dir", type=Path, help="保存访客截图和无身份信息的结果摘要")
    args=parser.parse_args()
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True, exist_ok=True)
    with service(args) as (base, code), sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        try:
            report=run(browser, base, code, args.expect_mode, args.proof_dir)
        finally:
            browser.close()
    result=json.dumps(report,ensure_ascii=False,indent=2)
    if args.proof_dir:
        (args.proof_dir/"result.json").write_text(result,encoding="utf-8")
    print(result)


if __name__ == "__main__":
    main()
