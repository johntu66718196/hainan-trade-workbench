"""Hainan Trade Workbench. Serve from loopback behind a prefix-stripping proxy."""
from __future__ import annotations

import argparse
import hashlib
import hmac
import ipaddress
import json
import mimetypes
import os
import threading
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import baseline_server as legacy
import assistant_service
import research
from policy_store import EvidenceStore

HERE=Path(__file__).resolve().parent
STATIC={"index.html","app.js","style.css","engine.js","guide.js","guide-ui.js","harbor.webp","port-scene.webp","palm.webp","legacy.html","import.js","advice.js","company.js","rules.json","apps-extra.js","favicon.svg","seed-orders.js"}
COOKIE="hainan_trade_v11"
VERSION="1.2"


def secret(name,filename):
    val=os.getenv(name,"").strip()
    if val:
        return val
    for path in [HERE/filename,HERE.parent/filename]:
        if path.is_file():
            return path.read_text("utf-8-sig").strip()
    return ""


def as_flag(name):
    return os.getenv(name,"").lower() in ("true","yes","1")


class Service:
    def __init__(self):
        self.store=EvidenceStore(os.getenv("APP_DATA_DIR") or HERE/".data")
        self.key=secret("DEEPSEEK_API_KEY","deepseek_key.txt")
        self.code=secret("ACCESS_CODE","access_code.txt")
        self.token=hmac.new(self.code.encode(),b"hainan-trade/site-session/v1.1",hashlib.sha256).hexdigest() if self.code else ""
        self.local=os.getenv("HOST","127.0.0.1") in ("127.0.0.1","localhost","::1") and not as_flag("TRUST_PROXY")
        # The legacy public flag affects only the no-code local administrator shortcut.
        self.loopback_admin=self.local and not as_flag("PUBLIC_AI_TRIAL")
        self.refresh_lock=threading.Lock()
        self.quit=threading.Event()

    def sync(self, *, background=False):
        if not self.refresh_lock.acquire(blocking=False):
            return False
        def refresh():
            try:
                search=(lambda term,count:research.search(self.key,term,count)) if self.key else None
                self.store.refresh(search)
            finally:self.refresh_lock.release()
        if background:
            try:threading.Thread(target=refresh,name="policy-refresh",daemon=True).start()
            except RuntimeError:
                self.refresh_lock.release()
                raise
        else:refresh()
        return True

    def background(self):
        hours=float(os.getenv("POLICY_REFRESH_HOURS","24"))
        if hours<=0:
            return
        def loop():
            # On application restart respect a recent pass instead of charging for discovery again.
            from datetime import datetime,timezone
            try:
                last=self.store.catalog()["checks"]
                if last:
                    delta=(datetime.now(timezone.utc)-datetime.fromisoformat(last[0]["checked"])).total_seconds()
                    if self.quit.wait(max(0,hours*3600-delta)):return
            except (ValueError,IndexError):pass
            while not self.quit.is_set():
                try:self.sync()
                except (ValueError,OSError,RuntimeError):pass
                if self.quit.wait(max(900,hours*3600)):return
        threading.Thread(target=loop,name="policy-monitor",daemon=True).start()


class Handler(BaseHTTPRequestHandler):
    server_version="HainanTrade/"+VERSION
    def log_message(self,*args):pass

    @property
    def app(self):return self.server.app

    def send_body(self,status,body,kind,extra=None):
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store" if kind.startswith(("application/json","text/html")) else "no-cache")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","strict-origin-when-cross-origin")
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers()
        if self.command!="HEAD":
            try:self.wfile.write(body)
            except (BrokenPipeError,ConnectionResetError):pass

    def json(self,status,data,extra=None):
        self.send_body(status,json.dumps(data,ensure_ascii=False).encode(),"application/json; charset=utf-8",extra)

    def fail(self,status,message):
        self.json(status,{"ok":False,"error":message})

    def authorized(self):
        if not self.app.code:
            return self.app.loopback_admin and ipaddress.ip_address(self.client_address[0]).is_loopback
        jar=cookies.SimpleCookie()
        try:jar.load(self.headers.get("Cookie",""))
        except cookies.CookieError:return False
        return COOKIE in jar and hmac.compare_digest(jar[COOKIE].value.encode(),self.app.token.encode())

    def ip(self):
        peer=self.client_address[0]
        if as_flag("TRUST_PROXY") and peer in ("127.0.0.1","::1"):
            try:return str(ipaddress.ip_address(self.headers.get("X-Real-IP","")))
            except ValueError:pass
        return peer

    def do_HEAD(self):self.do_GET()

    def do_GET(self):
        route=urlsplit(self.path).path
        if route in ("/api/status","/api/ping","/api/health"):
            catalog=self.app.store.catalog()
            self.json(200,{"ok":True,"version":VERSION,"hasKey":bool(self.app.key),"mode":"local" if self.app.local else "cloud",
                "authRequired":False,"authorized":self.authorized(),"aiAccess":"unrestricted",
                "publicTrial":False,"trialLimit":None,"trialDaily":None,"policyVersion":catalog["version"],"lastChecked":catalog["lastChecked"]})
        elif route=="/api/policies":
            self.json(200,{"ok":True,**self.app.store.catalog()})
        elif route.startswith("/api/policies/evidence/") and route.rsplit("/",1)[1].isdigit():
            digits=route.rsplit("/",1)[1]
            row=self.app.store.archived(int(digits)) if len(digits)<16 else None
            if not row:self.fail(404,"找不到该证据版本");return
            is_pdf=row["body"].startswith(b"%PDF-")
            suffix="pdf" if is_pdf else "json"
            self.send_body(200,row["body"],"application/"+suffix,
                           {"Content-Disposition":f'attachment; filename="source-{digits}.{suffix}"'})
        else:
            name="index.html" if route=="/" else route[1:]
            if name not in STATIC or not (HERE/name).is_file():
                self.fail(404,"没有这项资源");return
            kind=mimetypes.guess_type(name)[0] or "application/octet-stream"
            if name.endswith(".js"):kind="application/javascript"
            if kind.startswith("text/") or kind=="application/javascript":kind+="; charset=utf-8"
            self.send_body(200,(HERE/name).read_bytes(),kind)

    def read_body(self):
        origin=self.headers.get("Origin")
        if origin and (urlsplit(origin).netloc.lower()!=self.headers.get("Host","").lower() or origin=="null"):
            self.fail(403,"请在本工作台中操作");return
        if self.headers.get_content_type()!="application/json":
            self.fail(415,"请使用 JSON");return
        try:
            length=int(self.headers.get("Content-Length","0"))
            if length<=0 or length>32000:
                self.fail(413,"内容为空或过长");return
            data=json.loads(self.rfile.read(length))
            if not isinstance(data,dict):raise ValueError
            return data
        except (ValueError,OSError):
            self.fail(400,"请求格式有误")

    def do_POST(self):
        route=urlsplit(self.path).path
        if route not in ("/api/session","/api/inquire","/api/lookup","/api/assist","/api/policies/refresh"):
            self.fail(404,"没有这项服务");return
        body=self.read_body()
        if body is None:return
        if route=="/api/session":
            if not self.app.store.admit("login",self.ip(),600,12,3000):
                self.fail(429,"尝试较多，请稍后再试");return
            code=body.get("code","")
            if not self.app.code or not isinstance(code,str) or not hmac.compare_digest(code.encode(),self.app.code.encode()):
                self.fail(401,"访问码无效");return
            path=os.getenv("APP_BASE_PATH","/").strip()
            if not path.startswith("/") or any(c in path for c in ";\r\n"):path="/"
            cookie=f"{COOKIE}={self.app.token}; Path={path}; HttpOnly; SameSite=Strict; Max-Age=604800"
            if as_flag("COOKIE_SECURE"):cookie+="; Secure"
            self.json(200,{"ok":True},{"Set-Cookie":cookie});return
        if route=="/api/policies/refresh":
            if not self.authorized():
                self.fail(401,"立即核查需要访问码");return
            started=self.app.sync(background=True)
            self.json(202,{"ok":True,"started":started,"message":"已安排官网巡检，请稍后刷新来源列表" if started else "官网巡检正在进行，请稍后刷新来源列表"});return
        if route=="/api/inquire":
            try:fields=research.public_input(body)
            except ValueError as exc:self.fail(400,str(exc));return
            if not self.app.key:
                self.json(200,research.offline(fields,self.app.store.catalog()["sources"]));return
        if route=="/api/assist":
            try:fields=assistant_service.context(body)
            except ValueError as exc:self.fail(400,str(exc));return
            if not self.app.key:
                self.json(200,assistant_service.offline(fields));return
        if route=="/api/lookup" and body.get("type")=="report":
            self.json(200,{"ok":True,"data":self.local_report(body)});return
        if not self.app.key:
            self.json(503,{"ok":False,"error":"当前未配置在线调查，本地测算可用","started":False});return
        try:
            if route=="/api/inquire":
                self.json(200,research.investigate(self.app.key,fields,self.app.store.catalog()))
            elif route=="/api/assist":
                self.json(200,assistant_service.assist(self.app.key,fields,self.app.store.catalog()))
            else:self.old_lookup(body)
        except research.ResearchUnavailable as exc:
            self.fail(503,str(exc))
        except Exception:
            self.fail(503,"在线调查暂未完成，请稍后重试；本地测算仍可用")

    def old_lookup(self,body):
        kind=body.get("type")
        q=str(body.get("q","")).strip()[:60]
        if q and kind in ("company","product"):
            data=(legacy.lookup_company if kind=="company" else legacy.lookup_product)(self.app.key,q)
        else:
            self.fail(400,"缺少查询类型或关键词");return
        self.json(200,{"ok":True,"data":data})

    def local_report(self,body):
        from decimal import Decimal,InvalidOperation
        # Report fields belong to this request only. No model, web search or storage.
        try:
            import re
            def amount(value):
                value=str(value).strip()
                if not re.fullmatch(r"\d{1,12}(?:\.\d{1,12})?",value):raise ValueError
                return Decimal(value)
            sale=amount(body.get("sales"))
            base=Decimal(0)
            rows=body.get("materials")
            if not isinstance(rows,list) or not rows:raise ValueError
            for row in rows:
                if not isinstance(row,dict):raise ValueError
                if row.get("amount") in (None,"") and not str(row.get("name") or "").strip():continue
                base+=amount(row.get("amount"))
            if not sale.is_finite() or not base.is_finite() or base<=0 or sale<0:
                raise ValueError
            ratio=(sale-base)*100/base
            threshold="达到" if sale*10>=base*13 else "尚未达到"
            calc=f"按旧工单提交的料件合计 {base:f} 万元与内销价 {sale:f} 万元估算，加工增值率 {ratio:.2f}%，{threshold} 30% 比例门槛。"
        except (InvalidOperation,KeyError,ValueError,TypeError,ArithmeticError):
            calc="请核对内销价及每一行料件金额；数据缺失或格式有误，暂不能核算比例。"
        text="\n\n".join([
            "## 1. 工单底稿\n本页根据旧工单的输入在工作台服务内部生成，未向模型发送企业报价或料件清单。",
            "## 2. 比例测算\n"+calc,
            "## 3. 资格与单证\n旧工单的勾选项属于企业自述。请核对鼓励类项目、备案料件与产品、实际工序、例外和单票回执。",
            "## 4. 成本核对\n进口料件逐行核对成交价格及应计运保费；境内料件核对不含国内增值税的到厂价格与自产认定凭证。",
            "## 5. 报价比较\n使用新版工作台逐行核对原产地、税率和客户既有路线，计入额外加工与履约费用后再判断整单利润。",
            "## 6. 办理准备\n核对实际成交、料件耗用及业务日期；保留本次试算，按海关办理结果更新。"])
        sources=[{k:s[k] for k in ("title","url")} for s in research.SEED["sources"] if s["id"] in ("S01","S02")]
        return {"report":text,"sources":sources,"mode":"local"}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--refresh",action="store_true",help="立即更新官方资料")
    parser.add_argument("--restore-evidence",type=int,help="按档案编号恢复该来源的展示版本")
    parser.add_argument("--resume-evidence",type=int,help="按档案编号恢复该来源的自动更新展示")
    parser.add_argument("--catalog",action="store_true",help="输出公开证据名录")
    args=parser.parse_args()
    app=Service()
    legacy.MODEL=research.MODEL
    if args.refresh:app.sync();return
    if args.restore_evidence is not None:app.store.restore(args.restore_evidence);return
    if args.resume_evidence is not None:app.store.resume(args.resume_evidence);return
    if args.catalog:print(json.dumps(app.store.catalog(),ensure_ascii=False));return
    server=ThreadingHTTPServer((os.getenv("HOST","127.0.0.1"),int(os.getenv("PORT","8765"))),Handler)
    server.app=app
    app.background()
    print(f"Hainan Trade Workbench {VERSION} listening on %s:%s"%server.server_address,flush=True)
    try:server.serve_forever()
    finally:app.quit.set();server.server_close()


if __name__=="__main__":main()
