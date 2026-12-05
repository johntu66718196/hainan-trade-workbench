"""Return to the signed-in Windows browser and display the native DSH team."""
import argparse
import os
import time
from pathlib import Path
from pywinauto import Desktop
import psutil

TITLE = "海南工贸 · 我的账号 · 50 岗评审"
HERE = Path(__file__).resolve().parent
OUT = HERE / "account"

def find(elements, predicate):
    return next((element for element in elements if predicate(element)), None)

def window_for_team():
    for window in Desktop(backend="uia").windows():
        if window.class_name()!="Chrome_WidgetWin_1":continue
        if psutil.Process(window.process_id()).name().lower() not in ("msedge.exe","chrome.exe"):continue
        tabs=window.descendants(control_type="TabItem")
        target=find(tabs,lambda tab:TITLE in tab.window_text())
        if target:
            if window.is_minimized():window.restore()
            window.set_focus()
            target.select()
            return window
        docs=window.descendants(control_type="Document")
        if any("DeepSeek Harness" in doc.window_text() for doc in docs):
            main=find(window.descendants(control_type="TreeItem"),lambda item:TITLE in item.window_text())
            if main:
                window.set_focus();main.click_input();return window
    return None

def document(window):
    for _ in range(24):
        document=find(window.descendants(control_type="Document"),lambda d:TITLE in d.window_text())
        if document:return document
        time.sleep(.25)
    raise RuntimeError("请在原登录页面的工作区选择置顶的账户评审会话")

def show(verify=False):
    window=window_for_team()
    if not window:
        # Windows opens the original workbench using the signed-in default browser.
        desktop=Path(os.environ.get("USERPROFILE",str(Path.home())))/"Desktop"
        shortcut=desktop/"DeepSeek Harness.lnk"
        if shortcut.is_file():os.startfile(shortcut)
        else:os.startfile("http://127.0.0.1:19471/")
        for _ in range(25):
            time.sleep(.65)
            window=window_for_team()
            if window:break
    if not window:raise RuntimeError("未找到原工作台登录浏览器的团队页")
    root=document(window)
    roster=find(root.descendants(control_type="Button"),lambda e:e.window_text().lower() in {"50 个子智能体","50 subagents"})
    if not roster:raise RuntimeError("未找到五十位成员的原生入口")
    def member(number):
        return find(root.descendants(),lambda e:e.window_text().startswith(number+" "))
    if not member("01"):
        roster.click_input()
        time.sleep(.5)
    if verify:
        OUT.mkdir(parents=True,exist_ok=True)
        root.capture_as_image().save(OUT/"DSH账号原生名单.png")
        entry=member("24")
        if not entry:raise RuntimeError("原生名单未找到第24号成员")
        entry.click_input()
        time.sleep(.8)
        child=find(window.descendants(control_type="Document"),lambda e:"DeepSeek Harness" in e.window_text())
        if not child:raise RuntimeError("未打开第24号岗位")
        available=child.descendants()
        if not any("两种路线算账" in e.window_text() and len(e.window_text())<110 for e in available):raise RuntimeError("第24号岗位未显示")
        child.capture_as_image().save(OUT/"DSH账号24号回件.png")
        original=find(window.descendants(control_type="TreeItem"),lambda e:TITLE in e.window_text())
        if original:original.click_input();time.sleep(.6)
        roster=find(document(window).descendants(control_type="Button"),lambda e:e.window_text().lower() in {"50 个子智能体","50 subagents"})
        if roster and not find(document(window).descendants(),lambda e:e.window_text().startswith("01 ")):roster.click_input()

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--verify",action="store_true")
    args=p.parse_args()
    try:show(args.verify)
    except Exception as error:
        if args.verify:raise
        import ctypes
        ctypes.windll.user32.MessageBoxW(None,str(error),"海南工贸 · 本人账号",16)
