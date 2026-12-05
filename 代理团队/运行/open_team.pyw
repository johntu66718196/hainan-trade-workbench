"""Open the private local DSH team session. Bootstrap credentials stay in DPAPI."""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import webbrowser
import urllib.parse
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEAM = HERE.parent
TRADE = TEAM.parent
HOME_DIR = Path(os.environ['LOCALAPPDATA']) / 'HainanTrade/dsh-team50-profile'
PORT = 19478
PACKAGE=Path(os.environ.get('HAINAN_DSH_PACKAGE', str(HOME_DIR.parent/'dsh-workbench-0.2.2-rc.5')))
ENTRY=(PACKAGE/'node_modules/@deepseek-ai/dsh/lib/bin.js').resolve()


def is_local_url(value):
    u=urllib.parse.urlsplit(value)
    return u.scheme=='http' and u.netloc=='127.0.0.1:'+str(PORT) and u.path in ('','/') and bool(u.query or u.fragment)


def previous_url():
    import psutil
    import win32crypt
    try:
        saved=json.loads(win32crypt.CryptUnprotectData((HOME_DIR/'launcher.dpapi').read_bytes(),None,None,None,1)[1])
        proc=psutil.Process(saved['pid'])
        if proc.create_time()!=saved['start'] or not is_local_url(saved['url']):return None
        if not any(Path(arg)==ENTRY for arg in proc.cmdline()[1:]):return None
        if not any(c.status==psutil.CONN_LISTEN and tuple(c.laddr)==('127.0.0.1',PORT) for c in proc.net_connections('tcp')):return None
        return saved['url']
    except Exception:return None


def remember(proc,url):
    import psutil
    import win32crypt
    data=json.dumps({'pid':proc.pid,'start':psutil.Process(proc.pid).create_time(),'url':url}).encode()
    protected=win32crypt.CryptProtectData(data,'DeepSeek Harness team viewer',None,None,None,1)
    pending=HOME_DIR/'launcher.pending'
    pending.write_bytes(protected)
    pending.replace(HOME_DIR/'launcher.dpapi')


def show_roster(handoff):
    """Open a private, visible browser on the genuine team roster, with no model requests."""
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browser=pw.chromium.launch_persistent_context(str(HOME_DIR/'viewer-browser'),channel='msedge',headless=False,no_viewport=True,locale='zh-CN',args=['--start-maximized'])
            page=browser.pages[0] if browser.pages else browser.new_page()
            page.goto(handoff,wait_until='domcontentloaded')
            welcome=page.get_by_role('button',name='继续',exact=True)
            try: welcome.click(timeout=2500)
            except Exception: pass
            root=page.get_by_text('海南工贸 · 50 人评审现场',exact=True)
            root.first.click(timeout=45000)
            roster=page.get_by_role('button',name=re.compile(r'\d+\s*(?:个子智能体|subagents?)',re.I))
            roster.first.click(timeout=22000)
            page.bring_to_front()
            (HOME_DIR/'viewer-ready.json').write_text(json.dumps({'title':page.title(),'roster':roster.first.get_attribute('aria-label')},ensure_ascii=False),encoding='utf-8')
            page.wait_for_event('close',timeout=0)
    except Exception as error:
        if 'page' in locals() and not page.is_closed():
            (HOME_DIR/'viewer-stage.txt').write_text(type(error).__name__,encoding='utf-8')
        # The same authenticated handoff also works in the default browser.
        # A normal window close should not open a fresh window.
        if 'page' not in locals():
            webbrowser.open(handoff)


def launch_viewer():
    args=[str(Path(sys.executable).with_name('pythonw.exe')),str(Path(__file__).resolve()),'--watch']
    subprocess.Popen(args,creationflags=subprocess.CREATE_NO_WINDOW)


def open_team(show=True, daemon=False):
    HOME_DIR.mkdir(parents=True, exist_ok=True)
    previous = previous_url()
    if previous:
        if show:
            launch_viewer()
        return
    if not (HERE / 'seal.json').is_file():
        if show:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, '本机没有这个历史批次的封存记录。请从已登录工作台打开 20 岗团队。', '查看历史团队', 64)
        return
    if not daemon:
        args = [str(Path(sys.executable).with_name('pythonw.exe')),str(Path(__file__).resolve()),'--host']
        if not show: args.append('--quiet')
        subprocess.Popen(args,creationflags=subprocess.CREATE_NO_WINDOW)
        return
    # The new web host and its credentials are independent from the existing 19471 workbench.
    package = PACKAGE
    plugin_dir = HOME_DIR/'profiles/web/node_modules'
    plugin_dir.mkdir(parents=True, exist_ok=True)
    dest = plugin_dir/'hainan-team50-engine'
    dest.mkdir(exist_ok=True)
    for item in ('engine.mjs','rework.mjs','package.json'):
        shutil.copyfile(HERE/'adapter'/item,dest/item)
    evidence={}
    hackathon=TRADE.parents[1]
    for title,name in [('比赛题卡摘录','题卡.md'),('比赛数据包规则摘录','数据包/规则摘录.md')]:
        file=hackathon/'比赛选题/T001'/name
        if file.exists():evidence[title]=file.read_text(encoding='utf-8-sig')[:2000]
    efile=HOME_DIR/'demo-evidence.json'
    efile.write_text(json.dumps(evidence,ensure_ascii=False),encoding='utf-8')
    patch=HOME_DIR/'team50.patch.yml'
    patch.write_text("- id: agent-team\n  config:\n    maxTasks: 256\n    defaultEnabled: true\n- id: subagent\n  config:\n    maxActiveSubagents: 50\n- insert:\n    - id: hainan-team50-engine\n      name: hainan-team50-engine\n",encoding='utf-8')
    allow={'ALLUSERSPROFILE','APPDATA','COMMONPROGRAMFILES','COMMONPROGRAMFILES(X86)','COMMONPROGRAMW6432','COMPUTERNAME','COMSPEC','DEEPSEEK_API_KEY','HOMEDRIVE','HOMEPATH','LANG','LOCALAPPDATA','NUMBER_OF_PROCESSORS','OS','PATH','PATHEXT','PROCESSOR_ARCHITECTURE','PROGRAMDATA','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','PSMODULEPATH','PUBLIC','SYSTEMDRIVE','SYSTEMROOT','TEMP','TMP','USERDOMAIN','USERNAME','USERPROFILE','WINDIR','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS','HTTP_PROXY','HTTPS_PROXY','NO_PROXY'}
    env={key:value for key,value in os.environ.items() if key.upper() in allow}
    if not env.get('DEEPSEEK_API_KEY'):
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,'Environment') as key:
            env['DEEPSEEK_API_KEY']=winreg.QueryValueEx(key,'DEEPSEEK_API_KEY')[0]
    env.update(DSH_HOME=str(HOME_DIR),HAINAN_TEAM_RUN=str(HERE),HAINAN_TEAM_WORKSPACE=str(TEAM),HAINAN_EVIDENCE=str(efile),HAINAN_DSH_SCOPE=str(package/'node_modules/@deepseek-ai'))
    node=shutil.which('node')
    args=[node,'--import',(HERE/'model-guard.mjs').as_uri(),str(ENTRY),'web','--patch',str(patch)]
    optional=HERE/'dashboard.patch.yml'
    if optional.is_file():args.extend(['--patch',str(optional)])
    args.extend(['--host','127.0.0.1','--port',str(PORT),'--no-open'])
    proc=subprocess.Popen(args,cwd=TEAM,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace',creationflags=subprocess.CREATE_NO_WINDOW)
    opened=False
    with (HOME_DIR/'boot-sanitized.txt').open('a',encoding='utf-8') as log:
        for line in proc.stdout:
            match=re.search(r'dsh web:\s*(http://[^\s\x1b]+)',line)
            if match and is_local_url(match[1]):
                remember(proc,match[1])
                if show and not opened: launch_viewer()
                opened=True
            elif re.search(r'error|failed|missing|resolve|plugin.*warn',line,re.I):
                safe=re.sub(r'https?://\S+|(?:sk-|Bearer )[A-Za-z0-9_.-]+','[redacted]',line)
                log.write(safe[:600]);log.flush()
    proc.wait()


if __name__=='__main__':
    opts=argparse.ArgumentParser()
    opts.add_argument('--host',action='store_true')
    opts.add_argument('--quiet',action='store_true')
    opts.add_argument('--watch',action='store_true')
    args=opts.parse_args()
    try:
        if args.watch:
            handoff=previous_url()
            if handoff:
                show_roster(handoff)
        else:
            open_team(not args.quiet,args.host)
    except Exception as err:
        HOME_DIR.mkdir(parents=True,exist_ok=True)
        (HOME_DIR/'startup-error.txt').write_text(type(err).__name__+': '+re.sub(r'https?://\S+|sk-[A-Za-z0-9_-]+','[redacted]',str(err))[:400],encoding='utf-8')
        raise
