"""Hainan Trade Workbench. Serve from loopback behind a prefix-stripping proxy."""
from __future__ import annotations

import argparse
from concurrent.futures import Future, TimeoutError as FutureTimeout
from contextvars import copy_context
from dataclasses import dataclass, field
import hashlib
import hmac
import ipaddress
import json
import mimetypes
import os
import re
import sys
import threading
from time import monotonic
from email.utils import formatdate
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import baseline_server as legacy
import assistant_service
import hainan_agent
import harness_runtime
import model_budget
import evolution_service
import classroom_service
import coach_service
import trade_store
import medical_store
import quality_store
import trade_assistant
import draft_service
import official_catalog
import research
import policy_sync
import policy_library_query
import policy_rag_assistant
import lead_service
import supplier_registry
from policy_store import EvidenceStore

HERE=Path(__file__).resolve().parent
STATIC={
        "shipping-bridge.js","shipping-export.css","shipping-export.js","shipping-facts.js",
        "shipping-coast.json","shipping-globe.js","shipping-inquiry.css","shipping-inquiry.js","shipping-load.css",
        "shipping-load.js","shipping-log.css","shipping-log.js","shipping-market.js",
        "shipping-offers.css","shipping-offers.js","shipping-ports.css","shipping-ports.js",
        "shipping-position.js","shipping-publication.js","shipping-routes.js","shipping-search.css",
        "shipping-search.js","shipping-calls.css","shipping-calls.js","shipping-fit.css","shipping-fit.js",
        "shipping-practice.css","shipping-practice-data.js","shipping-practice.js",
        "shipping-story.css","shipping-story.js","shipping-window.css",
        "tariff-list.js","opportunity-link.js","opportunity-discovery.js","opportunity-priority.js",
        "opportunities.js","opportunities.css","opportunities.html","opportunity-products.js",
        "opportunity-math.js","opportunity-market.js","opportunity-rates.js","shipping-opportunity.js",
        "freight-ports-data.js","freight-ports.js","freight-rates.js","freight-rates-data.js",
        "freight-quotes.js","freight-quotes.css","freight-pick.js",
        "tokens.css","shipping-refine.css","desk-refine.css","route-refine.css","shipping-globe-path.js","shipping-globe-ports.js","shipping-globe-links.js","shipping-globe-ways.js","shipping-globe-picker.js","shipping-links.js","shipping-links.css","shipping-globe-surface.js",
        "globe-world.webp","globe-world-sea.webp","globe-asia.webp","globe-asia-sea.webp","globe-south.webp","globe-south-sea.webp","globe-near.webp","globe-near-sea.webp",
        "shipping-window.js","shipping.css","shipping.html","shipping.js",
        "assistant-site-index.json","companion-actions.js","compare.html","compare.js","compare.css","order-storage.js","batch-money.js","filing-record.js","story-intake.js","question-help.js","question-help.css","question-help-branches.js","trade-transit.js","order-navigation.js","order-navigation.css","companion-window.js","companion-interaction.js","owner-studio.js","owner-studio.css","companion-context.js","typography.css","tariff-companion.js","tariff-companion.css","evolution.css","evolution.js","portal.js","portal.css","industry-cases.js","industry-cases.css","industry-cases.json","classroom.js","classroom.css","classroom-curriculum.json","desk.html","voyage.js","voyage-data.js","order-context.js","trade-lookup.js","trade-lookup.css","film.js","scene-motion.js","film.css","spatial.css","journey-coach.js","journey-coach.css",
        "opening-film.mp4","opening-film-poster.webp","opening-film.js","opening-film.css","opening-adaptive.js","opening-adaptive.css","opening-score.m4a","opening-film-score.mp3","opening-handoff.webp","opening-cargo-atlas.webp","opening-order-proof.webp",
        "document-steps.js","document-steps.css","desk-merge.js",
        "trade-reply-check.js",
        "processing-consult.js",
        "cumulative-journey.js","cumulative-journey.css",
        "home-focus.css",
        "policy-cases.js","policy-guide.js","policy-guide.css","policy-companion.js",
        "policy-search.js","policy-match.js","policy-match.css","policy-industry.json","policy-levy.json","policy-index.json",
        "route-steps.js","route-steps.css",
        "import-offers.js","import-offers-store.js","import-offers-brief.js","import-offers-trial.js","import-inquiry.js","import-offers-view.js","import-offers.css",
        "export-steps.js","export-steps.css","trade-fact-hints.js","trade-step-fill.js","trade-step-fill.css","studio-export-help.js",
        "export-exchange.js","export-exchange-view.js","export-exchange-assistant.js",
        "trade-note.js","trade-note-view.js","trade-note.css",
        "trade-correspondence.js","export-correspondence.js",
        "export-quote.js","export-quote-store.js","export-quote-context.js","export-quote-assistant.js","export-quote-view.js","export-quote.css",
        "export-schedule.js","export-schedule-view.js","export-schedule-questions.js","export-schedule.css",
        "export-receivable.js","export-receivable-store.js","export-receivable-view.js","export-receivable.css",
        'cargo.webp','launch.webp','cargo-motion.js','launch-motion.js','port.webp','shore.webp','city.webp','arcade.webp','ascent.webp','earth.webp','voyage-report.js','voyage-routes.js','procurement-route.js',
        'public-company-notices.js','public-company-notices.json','enterprise-registry.js','filing-20251117.pdf',
        "index.html","routes.html","route-calc.js","route-handoff.js","leads.js","leads.css","leads-snapshot.json","opportunity-cases.json","opportunity-water.json","opportunity.js","procurement-assistant.js","document-quote.js","app.js","style.css","engine.js","guide.js","guide-ui.js","order-draft.js","draft-ui.js","harbor.webp","coast-reference.jpg","import.js","advice.js","company.js","favicon.svg","voyage-insight.js"}
OPENING_MEDIA = {"opening-film.mp4": "video/mp4", "opening-score.m4a": "audio/mp4", "opening-film-score.mp3": "audio/mpeg"}
COOKIE="hainan_trade_v11"
VERSION="1.18.49"


class WorkbenchHTTPServer(ThreadingHTTPServer):
    # Several browsers can request all of the workbench scripts at once.
    request_queue_size = 128


def video_byte_range(value, size):
    """Inclusive bounds for a single bytes range; unknown range units are ignored."""
    unit, sep, spec = value.strip().partition("=")
    if unit.strip().lower() != "bytes":
        return None
    match = re.fullmatch(r"([0-9]*)-([0-9]*)", spec.strip())
    if not sep or not match or not any(match.groups()) or not size:
        raise ValueError("Invalid byte range")
    # A decimal larger than any file offset still has a well-defined meaning for a suffix or end.
    def offset(digits):
        return int((digits.lstrip("0") or "0")[:20])
    first, last = match.groups()
    if not first:
        count = offset(last)
        if not count:
            raise ValueError("Empty suffix")
        return max(0, size-count), size-1
    start = offset(first)
    end = min(offset(last), size-1) if last else size-1
    if start > end:
        raise ValueError("Unsatisfiable byte range")
    return start, end


def draft_for_view(result, view):
    """Old tabs render summary but discard each field's guidance."""
    if view == "guidance-v1":
        return result
    parts = ["若左下角显示 V1.4 或 V1.5，请在原标签页刷新，再打开同一笔测算，助手会自动回查，也可手动点“更新这笔分析”，之前的测算和选项都还在"]
    if result.get("mode") == "offline":
        parts.append(result.get("notice") or "本次未完成联网核实，仅供草稿试算")
    for row in result.get("assessments", []):
        path = row.get("path", "")
        if not path.startswith("measures."):
            continue
        evidence = row.get("scopeEvidence") or {}
        if evidence.get("scopeMatch") is True:
            parts.append(f"{evidence.get('goods') or '本票货物'}匹配到{row.get('label') or '贸易措施'}，暂停按零关税报价")
    for row in result.get("assessments", []):
        path = row.get("path", "")
        guidance = row.get("guidance") or {}
        if path in ("checks.enterprise", "checks.importRegime", "checks.filing", "measures.quota", "measures.remedy") or guidance.get("kind") == "public_hit":
            if guidance.get("headline"):
                parts.append("【" + (row.get("label") or "本票建议") + "】" + guidance["headline"])
    if result.get("summary"):
        parts.append(result["summary"])
    return {**result, "summary": "。".join(part.rstrip("。") for part in parts) + "。"}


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


def _turn_error(status, message):
    return status, {"ok":False, "error":message}


def _expired_reply():
    return _turn_error(504, "本次在线答复未能及时完成，请稍后手动重试。")


@dataclass
class _PendingTurn:
    digest: bytes
    reply: Future = field(default_factory=Future)
    expires: float = float("inf")
    trace: str = ""


class PublicTurns:
    """Single-process, short-lived replay protection for public consultations only."""
    ttl = 120
    limit = 128

    def __init__(self):
        self.lock = threading.Lock()
        self.entries = {}
        self.failed_traces = {}
        self.outcomes = {}
        self.salt = os.urandom(16)
        self.timer = None

    def observe(self, status, delivered):
        # Process-local totals only. Never keep a request, identity or exception.
        code = str(status) if delivered else "disconnected"
        with self.lock:
            self.outcomes[code] = self.outcomes.get(code, 0) + 1

    def _digest(self, data):
        raw = json.dumps(data, separators=(",", ":"), sort_keys=True).encode()
        return hashlib.blake2s(raw, key=self.salt).digest()

    def _reap(self):
        with self.lock:
            self.timer = None
            self._trim()
            self._schedule()

    def _trim(self):
        now = monotonic()
        for ref in [ref for ref,item in self.entries.items() if item.expires <= now]:
            self.entries.pop(ref)
        for ref in [ref for ref,item in self.failed_traces.items() if item[2] <= now]:
            self.failed_traces.pop(ref)

    def _schedule(self):
        if self.timer is None:
            due = min((item.expires for item in self.entries.values()), default=float("inf"))
            due = min(due, min((item[2] for item in self.failed_traces.values()),default=due))
            if due < float("inf"):
                self.timer = threading.Timer(max(0, due - monotonic()), self._reap)
                self.timer.daemon = True
                self.timer.start()

    def resolve(self, scope, packet, work, *, metrics=None):
        ref, digest = self._digest(scope), self._digest(packet)
        with self.lock:
            self._trim()
            item = self.entries.get(ref)
            if item:
                if item.digest != digest:
                    if metrics:
                        metrics.execution = "conflict"
                    return _turn_error(409, "提问内容已变，请重新发送。")
                if metrics:
                    metrics.execution = "replay" if item.reply.done() else "join"
                    metrics.related = item.trace
                owner = False
            else:
                if len(self.entries) >= self.limit:
                    # Never evict a running task to admit a new one.
                    oldest = min(self.entries, key=lambda k:self.entries[k].expires)
                    if not self.entries[oldest].reply.done():
                        if metrics:
                            metrics.execution = "busy"
                            research.note_failure("worker_busy")
                        return _turn_error(503, "正在处理的提问较多，请稍后再试。")
                    self.entries.pop(oldest)
                item = self.entries[ref] = _PendingTurn(digest)
                prior = self.failed_traces.pop(ref,None)
                if metrics:
                    metrics.execution = "new"
                    item.trace = metrics.trace_id
                    if prior and prior[0] == digest:
                        metrics.execution, metrics.related = "retry", prior[1]
                owner = True
        if not owner:
            with research.stage("reuse"):
                try:
                    return item.reply.result(timeout=research.remaining(extract=True))
                except FutureTimeout:
                    return _expired_reply()
        result = _turn_error(503, "本次答复未完成，请稍后手动重试。")
        try:
            result = work()
            return result
        finally:
            with self.lock:
                item.reply.set_result(result)
                status, body = result
                if status == 200 and body.get("ok") and not body.get("fallbackReason"):
                    item.expires = monotonic() + self.ttl
                    self._schedule()
                else:
                    self.entries.pop(ref)
                    # Correlation only: never retain failed replies or change the
                    # admission / charging decision for the next delivery.
                    if item.trace:
                        if len(self.failed_traces) >= self.limit:
                            self.failed_traces.pop(next(iter(self.failed_traces)))
                        self.failed_traces[ref] = (digest,item.trace,monotonic()+self.ttl)
                        try:
                            self._schedule()
                        except RuntimeError:
                            # The failure itself may be exhaustion of worker threads.
                            self.timer = None
                            self.failed_traces.clear()


_PUBLIC_WORKERS = threading.BoundedSemaphore(16)


def _public_result(reserve, packet, catalog):
    # Limit the HTTP wait even if a local index read or a child process stalls.
    # The worker never writes to the socket or retains the request handler.
    research.remaining()
    if not _PUBLIC_WORKERS.acquire(blocking=False):
        research.note_failure("worker_busy")
        return _turn_error(503, "正在处理的提问较多，请稍后再试。")
    ready, done = Future(), Future()
    def run():
        try:
            key = ready.result()
            if key is None:
                return
            research.remaining()
            done.set_result(hainan_agent.turn(key, packet, catalog))
        except Exception as exc:
            done.set_exception(exc)
        finally:
            _PUBLIC_WORKERS.release()
    try:
        threading.Thread(target=copy_context().run, args=(run,), daemon=True).start()
    except RuntimeError:
        _PUBLIC_WORKERS.release()
        research.note_failure("worker_busy")
        return _turn_error(503, "助手暂时忙，请稍后再试。")
    # Reserve the existing task quota only once a worker actually accepted it.
    # The request thread owns the quota state. An empty key still allows archives.
    key = None
    try:
        with research.stage("reserve"):
            research.remaining()
            key = reserve(allow_catalog=True)
    finally:
        ready.set_result(key)
    try:
        result = done.result(timeout=research.remaining(extract=True))
    except FutureTimeout:
        return _expired_reply()
    research.remaining(extract=True)
    return 200, result


def _emit_turn(metrics, status, body, delivered):
    # Never serialize a provider response, error text, URL, request or headers.
    fallback = body.get("fallbackReason")
    outcome = "error" if status != 200 else "ok"
    if status == 200 and fallback:
        outcome = "partial" if body.get("evidenceMode") == "partial" else "fallback"
    if status == 504 or fallback == "deadline":
        cause = "deadline"
    elif outcome == "ok":
        cause = "none"
    else:
        cause = metrics["cause"] or {400:"invalid",409:"conflict",429:"quota"}.get(status,"unavailable")
    metrics.update(http=status,outcome=outcome,cause=cause,delivered=bool(delivered))
    try:
        sys.stderr.write(json.dumps(metrics,separators=(",",":"))+"\n")
    except (OSError,ValueError,RuntimeError,AttributeError):
        # Diagnostics are optional and run only after the HTTP write attempt.
        return


class Service:
    def __init__(self):
        self.public_turns = PublicTurns()
        self.store=EvidenceStore(os.getenv("APP_DATA_DIR") or HERE/".data")
        self.key=secret("DEEPSEEK_API_KEY","deepseek_key.txt")
        self.code=secret("ACCESS_CODE","access_code.txt")
        self.token=hmac.new(self.code.encode(),b"hainan-trade/site-session/v1.1",hashlib.sha256).hexdigest() if self.code else ""
        self.local=os.getenv("HOST","127.0.0.1") in ("127.0.0.1","localhost","::1") and not as_flag("TRUST_PROXY")
        # The legacy public flag affects only the no-code local administrator shortcut.
        self.loopback_admin=self.local and not as_flag("PUBLIC_AI_TRIAL")
        self.model_limits=model_budget.limits()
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
        import policy_match_sync
        # The service's configured StateDirectory can itself be a systemd link.
        policy_match_sync.start(self.store.path.parent.resolve(),self.quit)
        def loop():
            while not self.quit.is_set():
                try:
                    delay=policy_sync.next_delay(self.store,hours)
                    if delay>0:
                        self.quit.wait(min(delay,300))
                        continue
                    self.sync()
                except Exception:
                    # Interrupted runs are recoverable from the database lease.
                    if self.quit.wait(60):return
                if self.quit.wait(2):return
        threading.Thread(target=loop,name="policy-monitor",daemon=True).start()


def quality_originals(selected):
    """Return source-reading links when records need human comparison."""
    rows = selected.get("records") or []
    if selected.get("status") == "review_original":
        message = "这份公告另有修订或原表差异，请核对相关原件后判断。"
    elif len(rows) > 12:
        message = f"同企业和品名共匹配 {len(rows)} 行，跨多个样品。请按规格和批次在下列原表中核实。"
    else:
        return None
    refs = {}
    for obj in [*(selected.get("reviewSources") or []), *rows]:
        src = obj.get("source") or {}
        if src.get("url") and src["url"] not in refs:
            refs[src["url"]] = {k:src.get(k) for k in ("url","title","publishedAt")}
    return {"ok":True,"status":"review_original","message":message,"sources":list(refs.values()),"edition":selected["activeDigest"]}


import owner_access


class Handler(BaseHTTPRequestHandler):
    timeout=20
    server_version="HainanTrade/"+VERSION
    def log_message(self,*args):pass

    @property
    def app(self):return self.server.app

    def body_headers(self,status,length,kind,extra=None):
        self.send_response(status)
        self.send_header("Content-Type",kind)
        if status != 304:
            self.send_header("Content-Length",str(length))
        extra=dict(extra or {})
        self.send_header("Cache-Control",extra.pop("Cache-Control","no-store" if kind.startswith(("application/json","text/html")) else "no-cache"))
        if kind.startswith("application/json"):
            self.send_header("X-Hainan-Workbench-Version",VERSION)
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","strict-origin-when-cross-origin")
        for k,v in extra.items():self.send_header(k,v)
        self.end_headers()

    def send_body(self,status,body,kind,extra=None):
        self.body_headers(status,len(body),kind,extra)
        if self.command!="HEAD":
            try:self.wfile.write(body)
            except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):return False
        return True

    def missing_page(self,route):
        # People who mistype an address get a page they can read; scripts and API clients still get JSON.
        wants_page="text/html" in self.headers.get("Accept","") and not route.startswith("/api/")
        if not wants_page:
            self.fail(404,"没有这项资源");return
        home="../"*(route.count("/")-1) or "./"
        body=("<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
              "<title>没有找到这个页面 · 海南税贸</title><body style=\"font:16px/1.7 system-ui,sans-serif;max-width:32em;margin:18vh auto;padding:0 24px;color:#18343b\">"
              "<h1 style=\"font-size:24px\">没有找到这个页面</h1><p>地址可能输错了，或者页面已经调整。</p>"
              f"<p><a href=\"{home}\">回到海南税贸首页</a></p></body></html>").encode()
        self.send_body(404,body,"text/html; charset=utf-8")

    def static_file(self,name,kind):
        body=(HERE/name).read_bytes()
        # Browsers still ask every time, but an unchanged file costs a 304 with no body.
        # shortcut: no long-lived caching, because ?v= is not bumped on every change. Add max-age once it is.
        tag='"'+hashlib.sha256(body).hexdigest()[:32]+'"'
        cache={"ETag":tag}
        # A compressing proxy sends the tag back marked weak (W/); it still names the same file.
        known=[item.strip().removeprefix("W/") for item in self.headers.get("If-None-Match","").split(",")]
        if tag in known or "*" in known:
            self.send_body(304,b"",kind,cache);return
        self.send_body(200,body,kind,cache)

    def opening_media(self, name):
        kind = OPENING_MEDIA[name]
        with (HERE/name).open("rb") as media:
            stat = os.fstat(media.fileno())
            size = stat.st_size
            tag = f'W/"{stat.st_mtime_ns:x}-{size:x}"'
            modified = formatdate(stat.st_mtime, usegmt=True)
            headers = {"Accept-Ranges":"bytes", "ETag":tag, "Last-Modified":modified}
            known = [item.strip().removeprefix("W/") for item in self.headers.get("If-None-Match","").split(",")]
            if tag[2:] in known or "*" in known:
                self.send_body(304,b"",kind,headers)
                return
            ranges = ",".join(self.headers.get_all("Range", []))
            bounds = None
            if ranges and self.headers.get("If-Range", modified) == modified:
                try:
                    bounds = video_byte_range(ranges,size)
                except ValueError:
                    self.send_body(416,b"",kind,{**headers,"Content-Range":f"bytes */{size}"})
                    return
            start, end = bounds if bounds is not None else (0,size-1)
            remaining = end-start+1
            if bounds is not None:
                headers["Content-Range"] = f"bytes {start}-{end}/{size}"
            self.body_headers(206 if bounds is not None else 200,remaining,kind,headers)
            if self.command == "HEAD":
                return
            media.seek(start)
            try:
                while remaining:
                    chunk = media.read(min(remaining, 128*1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
                pass

    def quota_reply(self,status,data):
        denied = getattr(getattr(self, "_request_key", None), "denied", False)
        if denied:
            archive_answer = status == 200 and isinstance(data, dict) and data.get("evidenceMode") in ("local-extract", "business-tools")
            if not archive_answer:
                status, data = 429, {"ok": False, "error": model_budget.QuotaReached.message}
        return status, data

    def json(self,status,data,extra=None):
        status, data = self.quota_reply(status, data)
        return self.send_body(status,json.dumps(data,ensure_ascii=False).encode(),"application/json; charset=utf-8",extra)

    def fail(self,status,message):
        self.json(status,{"ok":False,"error":message})

    def model_key(self):
        if not self.app.key:
            return ""
        if self._request_key is None:
            self._request_key = model_budget.for_request(self.app.key, self.app.store.path, self.ip(), self.app.model_limits)
            self._request_key.reserve(task=True)
        return self._request_key

    def assistant_key(self, *, allow_catalog=False):
        try:
            return self.model_key()
        except model_budget.QuotaReached:
            # 商品目录工具独立于法规原文库。保留 denied 标记，由 json() 核对本地答复类型。
            if allow_catalog or policy_rag_assistant.active():
                return ""
            raise

    def authorized(self):
        if not self.app.code:
            if not self.app.loopback_admin or not ipaddress.ip_address(self.client_address[0]).is_loopback:
                return False
            try:
                host = urlsplit("//" + self.headers.get("Host", "")).hostname
            except ValueError:
                return False
            forwarded = any(k.lower() == "forwarded" or k.lower() == "x-real-ip" or k.lower().startswith("x-forwarded-")
                            for k in self.headers.keys())
            return not forwarded and host in ("localhost", "127.0.0.1", "::1")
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
        if route == "/api/policies/match-feed":
            import policy_match_sync
            self.json(200,policy_match_sync.read(self.app.store.path.parent.resolve()))
            return
        if route=='/owner-demo':
            owner_access.open_owner_demo(self);return
        if route in owner_access.READ:
            owner_access.handle(self,route);return
        if route == "/api/quote-rates":
            from quote_rates import latest_rates
            self.json(200, latest_rates());return
        if route in ("/api/leads","/api/leads/read"):
            lead_service.serve(self,route);return
        if route == "/api/policies/supplier-match":
            supplier_registry.serve(self);return
        if route == "/api/policies/filing-match":
            supplier_registry.serve_filing(self);return
        if route == policy_library_query.PATH or route.startswith(policy_library_query.PATH + "/"):
            policy_library_query.serve(self, route);return
        if route=="/legacy.html":
            # A relative redirect keeps both the public proxy prefix and the local root valid.
            self.send_body(302,b"","text/html; charset=utf-8",{"Location":"./#home"})
        elif route in ("/api/status","/api/ping","/api/health"):
            catalog=self.app.store.catalog()
            self.json(200,{"ok":True,"version":VERSION,"hasKey":bool(self.app.key),"mode":"local" if self.app.local else "cloud",
                "authRequired":False,"authorized":self.authorized(),"aiAccess":"public_metered",
                "modelLimits":dict(zip(("tasksPerVisitor5m","tasksPerDay","callsPerVisitor5m","callsPerDay"),self.app.model_limits)),
                "publicTrial":False,"trialLimit":None,"trialDaily":None,"policyVersion":catalog["version"],"lastChecked":catalog["lastChecked"]})
        elif route=="/api/evolution":
            try:
                data=evolution_service.status()
                try:
                    with trade_store.database() as db, db.cursor() as cur:
                        data['medicalRegistry']=medical_store.status(cur)
                except trade_store.CatalogUnavailable:
                    data['medicalRegistry']={**medical_store.empty_status(),'status':'unavailable'}
                try:
                    with trade_store.database() as db, db.cursor() as cur:
                        data['qualityInspection']=quality_store.status(cur)
                except trade_store.CatalogUnavailable:
                    data['qualityInspection']={'status':'unavailable'}

            except trade_store.CatalogUnavailable as exc:
                self.fail(503,str(exc));return
            self.json(200,data)
        elif route=="/api/trade/search":
            try:
                params=parse_qs(urlsplit(self.path).query,keep_blank_values=True,max_num_fields=2)
                if set(params)-{"q","direction"} or any(len(values)!=1 for values in params.values()):
                    raise ValueError("查询参数应为公开品名或编码及进出口方向。")
                result=trade_store.search(params.get("q",[""])[0],params.get("direction",["all"])[0])
            except ValueError:
                self.fail(400,"请输入至少两个字的公开品名或 4、6、8、10 位商品编码，并选择有效的查询方向。");return
            except trade_store.CatalogUnavailable as exc:
                self.fail(503,str(exc));return
            self.json(200,result)
        elif route=="/api/policies/project-screen":
            params=parse_qs(urlsplit(self.path).query)
            product=params.get("product",[""])[0]
            day=params.get("date",[""])[0]
            if len(product)>100 or len(day)>10:
                self.fail(400,"请提供公开产品名和业务日期");return
            self.json(200,{"ok":True,"projectScreens":official_catalog.project_screens(product,self.app.store.path,day)})
        elif route=="/api/policies/quota":
            params=parse_qs(urlsplit(self.path).query)
            self.json(200,policy_sync.quota_lookup(self.app.store,params.get("hs",[""])[0],params.get("date",[""])[0]))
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
                self.missing_page(route);return
            if name in OPENING_MEDIA:
                self.opening_media(name);return
            kind=mimetypes.guess_type(name)[0] or "application/octet-stream"
            if name.endswith(".js"):kind="application/javascript"
            elif name.endswith(".webp"):kind="image/webp"
            if kind.startswith("text/") or kind=="application/javascript":kind+="; charset=utf-8"
            self.static_file(name,kind)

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
        self._request_key = None
        try:
            self.handle_post()
        except model_budget.QuotaReached:
            self.fail(429, model_budget.QuotaReached.message)

    def public_reply(self, packet):
        try:
            with research.stage("admission"):
                if not self.app.store.admit("consult", self.ip(), 300, 30, 3000):
                    research.note_failure("admission")
                    return _turn_error(429, "提问较多，请稍后再试。")
            result = _public_result(self.assistant_key, packet, self.app.store.catalog)
        except ValueError as exc:
            result = _turn_error(400, str(exc))
        except harness_runtime.HarnessUnavailable as exc:
            research.note_failure("",exc.status)
            result = 503, exc.public()
        except research.ResearchUnavailable as exc:
            research.note_failure("retrieval",exc.status)
            result = _turn_error(503, str(exc))
        except research.TurnExpired:
            result = _expired_reply()
        except model_budget.QuotaReached:
            research.note_failure("quota")
            result = _turn_error(429, model_budget.QuotaReached.message)
        # Apply the same quota guard before sharing a response with another handler.
        return self.quota_reply(*result)

    def public_consult(self, packet):
        ids = [self.headers.get(name, "") for name in ("X-Hainan-Session-Id","X-Hainan-Turn-Id")]
        with research.public_turn() as clock:
            local = policy_library_query.local_request(self)
            with policy_rag_assistant.local_request(local):
                # Neither the site-wide access code nor an IP identifies a session.
                # Client IDs can only narrow an already public, server-scoped result.
                if all(re.fullmatch(r"[A-Za-z0-9_-]{16,96}", token) for token in ids):
                    scope = [*ids, self.ip(), local, policy_rag_assistant.active()]
                    try:
                        result = self.app.public_turns.resolve(scope, packet, lambda:self.public_reply(packet),
                                                              metrics=clock if clock.trace_id else None)
                    except research.TurnExpired:
                        result = _expired_reply()
                else:
                    result = self.public_reply(packet)
        timing, metrics = clock.snapshot()
        extra = {"Server-Timing":timing}
        if metrics:
            extra["X-Hainan-Trace-Id"] = clock.trace_id
            sending = monotonic()
        try:
            delivered = self.json(*result, extra=extra)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # A visitor can stop waiting before even the response headers are sent.
            delivered = False
        stats = getattr(self.app, "public_turns", None)
        if stats is not None:
            stats.observe(result[0], delivered)
        if metrics:
            metrics["send_ms"] = round((monotonic()-sending)*1000,1)
            _emit_turn(metrics,*result,delivered)

    def handle_post(self):
        route=urlsplit(self.path).path
        if route not in owner_access.WRITE and route not in ("/api/session","/api/inquire","/api/lookup","/api/assist","/api/assistant/turn","/api/coach","/api/medical/tool","/api/quality/tool","/api/evolution/review","/api/classroom/guide","/api/trade/explain","/api/draft","/api/policies/production-decision","/api/policies/refresh"):
            self.fail(404,"没有这项服务");return
        body=self.read_body()
        if body is None:return
        if route in owner_access.WRITE:
            owner_access.handle(self,route,body);return
        if route=="/api/assistant/turn":
            try:
                packet=hainan_agent.turn_input(body)
                if packet["kind"]=="resolve":
                    self.public_consult(packet);return
                if not self.app.store.admit("assistant-action",self.ip(),300,120,12000):
                    self.fail(429,"提问较多，请稍后再试。");return
                with policy_rag_assistant.local_request(policy_library_query.local_request(self)):
                    response=hainan_agent.turn("",packet,self.app.store.catalog)
            except ValueError as exc:
                self.fail(400,str(exc));return
            except harness_runtime.HarnessUnavailable as exc:
                self.json(503,exc.public());return
            except research.ResearchUnavailable as exc:
                self.fail(503,str(exc));return
            self.json(200,response);return
        if route in ("/api/medical/tool","/api/quality/tool"):
            if route=="/api/quality/tool":
                from quality_tool import run_quality_tool as verify_record
                select_record=quality_store.lookup
            else:
                from registry_tool import run_registry_tool as verify_record
                select_record=medical_store.lookup
            if (set(body)!={"company","product","edition"} or not isinstance(body.get("edition"),str)
                    or len(body["edition"])!=64 or any(c not in "0123456789abcdef" for c in body["edition"])
                    or not all(isinstance(body.get(k),str) and 1<=len(body[k].strip())<=limit
                               for k,limit in (("company",80),("product",180)))):
                self.fail(400,"请选择登记主体、产品与对应的资料库版本。");return
            selected=select_record(body["company"],body["product"])
            if selected.get("status")=="unavailable":
                self.fail(503,"这批官方资料暂时无法读取。");return
            if selected.get("activeDigest")!=body["edition"]:
                self.fail(409,"资料批次已更新，请刷新后查看新原件。");return
            if route=="/api/quality/tool":
                originals=quality_originals(selected)
                if originals:
                    self.json(200,originals);return
            if not selected.get("records"):
                self.fail(404,"已收录范围内没有找到该完整主体和产品的公开记录。");return
            try:
                result=verify_record(selected,selected["activeDigest"])
            except (ValueError, classroom_service.HarnessUnavailable):
                self.fail(503,"资料工具未完成核对，仍可查看下方原件。");return
            self.json(200,result);return
        if route=="/api/evolution/review":
            try:
                response=evolution_service.preview(self.model_key(),body)
            except ValueError as exc:
                self.fail(400,str(exc));return
            except classroom_service.HarnessUnavailable as exc:
                self.json(503,exc.public());return
            except trade_store.CatalogUnavailable as exc:
                self.fail(503,str(exc));return
            self.json(200,response);return
        if route=="/api/classroom/guide":
            try:
                if "publishedId" in body:
                    classroom_service.validate_request(body)
                    if self.app.local and os.getenv("HAINAN_STUDIO_CLOUD_MIRROR")=="1":
                        owner_access.mirror(self,route,body);return
                    from owner_studio import get_published
                    store_path=self.app.store.path.parent/"owner-studio.sqlite3"
                    response=classroom_service.guide(self.model_key(),body,lambda item,rev:get_published(store_path,item,rev))
                else:
                    response=classroom_service.guide(self.model_key(),body)
            except ValueError as exc:
                self.fail(400,str(exc));return
            except classroom_service.HarnessUnavailable as exc:
                self.json(503,exc.public());return
            self.json(200,response);return
        if route=="/api/trade/explain":
            if "ref" not in body or set(body)-{"ref","question","previousTopic","direction","candidateName"} or ("previousTopic" in body and "question" not in body):
                self.fail(400,"请提交公开资料的引用和相关问题。");return
            try:
                item=trade_store.find_ref(body["ref"],body["direction"]) if "direction" in body else trade_store.find_ref(body["ref"])
                if item is None:
                    self.fail(404,"该记录已更新或不存在，请重新查询。");return
                if "candidateName" in body:
                    item=trade_assistant.bind_candidate(item,body["candidateName"])
                response=trade_assistant.explain(self.model_key(),item,body["question"],body.get("previousTopic", "")) if "question" in body else trade_assistant.explain(self.model_key(),item)
            except ValueError as exc:
                self.fail(400,str(exc));return
            except trade_store.CatalogUnavailable as exc:
                self.fail(503,str(exc));return
            except trade_assistant.HarnessUnavailable as exc:
                self.json(503,exc.public());return
            self.json(200,response);return
        if route=="/api/coach":
            try:
                event = coach_service.public_event(body)
            except ValueError as exc:
                self.fail(400, str(exc));return
            try:
                response = coach_service.guide(self.model_key(), event)
            except coach_service.HarnessUnavailable as exc:
                self.json(503,exc.public());return
            self.json(200, response);return
        if route in ("/api/draft","/api/policies/production-decision"):
            try:fields=draft_service.public_input(body)
            except ValueError as exc:self.fail(400,str(exc));return
            if route=="/api/policies/production-decision":
                # Replay the saved public description against the local catalogue without invoking the model.
                result=draft_service.draft(None,fields,self.app.store.path)
                profile=result["productionDecision"]
                refs=set(profile.get("sourceIds",[]))
                self.json(200,{"ok":True,"productionDecision":profile,"tradeIntent":result.get("tradeIntent"),
                               "sources":[s for s in result["sources"] if s["id"] in refs]})
                return
            result=draft_service.draft(self.model_key(),fields,self.app.store.path)
            self.json(200,draft_for_view(result,self.headers.get("X-Hainan-Draft-View")));return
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
            if fields.get("question"):
                try:
                    result=hainan_agent.answer_inquiry(self.model_key(),fields,self.app.store.catalog())
                except ValueError as exc:
                    self.fail(400,str(exc));return
                except harness_runtime.HarnessUnavailable as exc:
                    self.json(503,exc.public());return
                except research.ResearchUnavailable as exc:
                    self.fail(503,str(exc));return
                self.json(200,result);return
            if not self.app.key:
                self.json(200,research.offline(fields,self.app.store.catalog()["sources"]));return
        if route=="/api/assist":
            try:fields=assistant_service.context(body)
            except ValueError as exc:self.fail(400,str(exc));return
            if not fields["product"] and fields["spec"]:
                # On the first scene there is no completed order yet. Resolve the
                # product from the same public description used by whole-order research.
                described = {"company":"","product":"","spec":"","destination":"","scenario":fields["spec"]}
                fields["product"] = draft_service.retrieval_subject(described,{})["product"]
            try:
                with policy_rag_assistant.local_request(policy_library_query.local_request(self)):
                    result=hainan_agent.answer_order(self.assistant_key(),fields,self.app.store.catalog())
            except ValueError as exc:
                self.fail(400,str(exc));return
            except harness_runtime.HarnessUnavailable as exc:
                self.json(503,exc.public());return
            except research.ResearchUnavailable as exc:
                self.fail(503,str(exc));return
            self.json(200,result);return
        if route=="/api/lookup" and body.get("type")=="report":
            self.json(200,{"ok":True,"data":self.local_report(body)});return
        if not self.app.key:
            self.json(503,{"ok":False,"error":"当前未配置在线调查，本地测算可用","started":False});return
        try:
            if route=="/api/inquire":
                if fields["subject"]=="company" and not fields.get("question"):
                    from company_tool import lookup as lookup_company
                    self.json(200,lookup_company(self.model_key(),fields["company"]))
                else:
                    self.json(200,research.investigate(self.model_key(),fields,self.app.store.catalog()))
            else:self.old_lookup(body)
        except research.ResearchUnavailable as exc:
            self.fail(503,str(exc))
        except Exception:
            self.fail(503,"在线调查暂未完成，请稍后重试；本地测算仍可用")

    def old_lookup(self,body):
        kind=body.get("type")
        q=str(body.get("q","")).strip()[:60]
        if q and kind in ("company","product"):
            data=(legacy.lookup_company if kind=="company" else legacy.lookup_product)(self.model_key(),q)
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
            calc=f"按旧版测算保存的料件合计 {base:f} 万元与内销价 {sale:f} 万元估算，加工增值率 {ratio:.2f}%，{threshold} 30% 比例门槛。"
        except (InvalidOperation,KeyError,ValueError,TypeError,ArithmeticError):
            calc="请核对内销价及每一行料件金额；数据缺失或格式有误，暂不能核算比例。"
        text="\n\n".join([
            "## 1. 这笔测算的数据\n本页根据旧版测算保存的数据在工作台服务内部生成，未向模型发送企业报价或料件清单。",
            "## 2. 比例测算\n"+calc,
            "## 3. 资格与单证\n旧版测算中勾选的条件属于企业自述。请核对鼓励类项目、备案料件与产品、实际工序、例外和单票回执。",
            "## 4. 成本核对\n进口料件逐行核对成交价格及应计运保费；境内料件核对不含国内增值税的到厂价格与自产认定凭证。",
            "## 5. 报价比较\n使用新版工作台逐行核对原产地、税率和客户既有路线，按同一客户报价、数量和交货地点核算整批成本差额与降幅。",
            "## 6. 办理准备\n核对实际成交、料件耗用及业务日期；保留本次试算，按海关办理结果更新。"])
        sources=[{k:s[k] for k in ("title","url")} for s in research.SEED["sources"] if s["id"] in ("S01","S02")]
        return {"report":text,"sources":sources,"mode":"local"}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--refresh",action="store_true",help="立即更新官方资料")
    parser.add_argument("--restore-evidence",type=int,help="按档案编号恢复该来源的展示版本")
    parser.add_argument("--resume-evidence",type=int,help="按档案编号恢复该来源的自动更新展示")
    parser.add_argument("--review-notice",nargs=3,metavar=("URL","SHA256","NOTE"),help="记录对公告当前正文版本及适用范围的人工复核")
    parser.add_argument("--catalog",action="store_true",help="输出公开证据名录")
    args=parser.parse_args()
    app=Service()
    legacy.MODEL=research.MODEL
    if args.refresh:app.sync();return
    if args.restore_evidence is not None:app.store.restore(args.restore_evidence);return
    if args.resume_evidence is not None:app.store.resume(args.resume_evidence);return
    if args.review_notice:
        policy_sync.review_signal(app.store,args.review_notice[0],research.SEED["version"],args.review_notice[1],args.review_notice[2]);return
    if args.catalog:print(json.dumps(app.store.catalog(),ensure_ascii=False));return
    server=WorkbenchHTTPServer((os.getenv("HOST","127.0.0.1"),int(os.getenv("PORT","8770"))),Handler)
    server.app=app
    app.background()
    print(f"Hainan Trade Workbench {VERSION} listening on %s:%s"%server.server_address,flush=True)
    try:server.serve_forever()
    finally:app.quit.set();server.server_close()


if __name__=="__main__":main()
