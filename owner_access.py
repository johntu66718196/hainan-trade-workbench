"""Site owner authentication and the optional local mirror of the public authoring service."""
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing
from http import cookies
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

COOKIE = 'hainan_studio'
TTL = 7 * 24 * 3600
TICKET_TTL = 60
PUBLIC = '/api/classroom/published'
SESSION = '/api/studio/login'
LOGOUT = '/api/studio/logout'
STATE = '/api/owner/studio'
STATUS = '/api/studio/status'
TICKET = '/api/studio/ticket'
REDEEM = '/api/studio/redeem'
REFRESH = '/api/owner/policy-refresh'
INTENT = '/api/owner/intent'
MUTATIONS = {'/api/owner/propose', '/api/owner/improve', '/api/owner/publish', '/api/owner/withdraw'}
READ = {PUBLIC, STATE, STATUS, REFRESH}
WRITE = {SESSION, LOGOUT, TICKET, REDEEM, REFRESH, INTENT} | MUTATIONS
CLOUD = 'https://indusmind.ai/hainan-trade'
lock = threading.Lock()


def secret(folder):
    path = Path(folder) / 'owner-login.txt'
    with lock:
        if not path.exists():
            try:
                with open(path, 'x', encoding='ascii', opener=lambda name, flags: os.open(name, flags, 0o600)) as handle:
                    handle.write(secrets.token_urlsafe(32))
            except FileExistsError:
                pass
        value = path.read_text(encoding='ascii').strip()
        if len(value) < 32:
            raise RuntimeError('站长身份配置不完整')
        return value


def token(key):
    message = f'{int(time.time()) + TTL}.{secrets.token_hex(16)}'
    return message + '.' + hmac.new(key.encode(), message.encode(), 'sha256').hexdigest()


def valid(key, value):
    try:
        deadline, nonce, sig = value.split('.')
        at = int(deadline)
        if not int(time.time()) < at <= int(time.time()) + TTL or len(nonce) != 32:
            return False
        check = hmac.new(key.encode(), (deadline + '.' + nonce).encode(), 'sha256').hexdigest()
        return hmac.compare_digest(sig, check)
    except (AttributeError, TypeError, ValueError):
        return False


def cookie_value(handler):
    try:
        c = cookies.SimpleCookie()
        c.load(handler.headers.get('Cookie', ''))
        return c[COOKIE].value if COOKIE in c else ''
    except cookies.CookieError:
        return ''


def cookie_header(value):
    path = os.getenv('APP_BASE_PATH') or '/'
    secure = '; Secure' if os.getenv('COOKIE_SECURE') == '1' else ''
    return {'Set-Cookie': f'{COOKIE}={value}; HttpOnly; SameSite=Strict; Path={path}; Max-Age={TTL if value else 0}{secure}'}


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def ticket_operation(folder, ip, key, *, issue=False, ticket=None):
    """Serialize rate limiting, ticket consumption and session creation in one transaction."""
    now = int(time.time())
    operation = 'issue' if issue else 'redeem'
    client = digest(ip)
    with closing(sqlite3.connect(Path(folder) / 'owner-access.sqlite3', timeout=5)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS tickets(digest TEXT PRIMARY KEY,expires INTEGER NOT NULL)')
        db.execute('CREATE TABLE IF NOT EXISTS ticket_requests(client TEXT,operation TEXT,at INTEGER)')
        db.execute('CREATE INDEX IF NOT EXISTS ticket_window ON ticket_requests(client,operation,at)')
        db.execute('DELETE FROM ticket_requests WHERE at <= ?', (now-60,))
        db.execute('DELETE FROM tickets WHERE expires <= ?', (now,))
        used = db.execute('SELECT COUNT(*) FROM ticket_requests WHERE client=? AND operation=?', (client,operation)).fetchone()[0]
        if used >= (12 if issue else 30):
            return 429, None
        db.execute('INSERT INTO ticket_requests VALUES (?,?,?)', (client,operation,now))
        if issue:
            value = secrets.token_urlsafe(32)
            db.execute('INSERT INTO tickets VALUES (?,?)', (digest(value),now+TICKET_TTL))
            return 200, value
        if not isinstance(ticket,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',ticket):
            return 401, None
        consumed = db.execute('DELETE FROM tickets WHERE digest=? AND expires>?', (digest(ticket),now))
        if consumed.rowcount != 1:
            return 401, None
        value = token(key)
        db.execute('CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,expires INTEGER NOT NULL)')
        db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
        db.execute('INSERT INTO sessions VALUES (?,?)', (digest(value),now+TTL))
        return 200, value


def session_live(folder, value, action='check'):
    if not value:
        return False
    with closing(sqlite3.connect(Path(folder) / 'owner-access.sqlite3')) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)')
        digest=hashlib.sha256(value.encode()).hexdigest()
        now=int(time.time())
        if action=='create':
            db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
            db.execute('INSERT INTO sessions VALUES (?, ?)',(digest,now+TTL))
        elif action=='revoke':
            db.execute('DELETE FROM sessions WHERE digest=?',(digest,))
        else:
            return db.execute('SELECT 1 FROM sessions WHERE digest=? AND expires>?',(digest,now)).fetchone() is not None
    return True


def login_attempt(folder, ip, code, key):
    now = int(time.time())
    with closing(sqlite3.connect(Path(folder) / 'owner-access.sqlite3', isolation_level='IMMEDIATE')) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS attempts(ip TEXT,at INTEGER)')
        db.execute('DELETE FROM attempts WHERE at < ?', (now-300,))
        client = hashlib.sha256(ip.encode()).hexdigest()
        if db.execute('SELECT COUNT(*) FROM attempts WHERE ip=?', (client,)).fetchone()[0] >= 8:
            return 429
        if isinstance(code,str) and len(code)<=128 and hmac.compare_digest(code.encode(),key.encode()):
            db.execute('DELETE FROM attempts WHERE ip=?', (client,))
            return 200
        db.execute('INSERT INTO attempts VALUES (?,?)', (client,now))
        return 401


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def open_owner_demo(handler):
    configured = os.getenv('HAINAN_DEMO_OWNER_FILE', '')
    if not configured or not handler.app.local or handler.client_address[0] != '127.0.0.1' or handler.server.server_address[0] != '127.0.0.1':
        handler.fail(404,'此入口仅在指定演示电脑上可用。');return
    port = handler.server.server_port
    hosts = {f'127.0.0.1:{port}', f'localhost:{port}'}
    if port == 80:hosts.update({'127.0.0.1','localhost'})
    host = handler.headers.get('Host','').lower()
    origin = 'http://' + host
    h = handler.headers
    if (handler.command != 'GET' or handler.path != '/owner-demo' or host not in hosts
            or any(name.lower().startswith('x-forwarded-') or name.lower() in {'via','forwarded','x-real-ip'} for name in h)
            or h.get('Sec-Fetch-Dest') != 'document' or h.get('Sec-Fetch-Mode') != 'navigate'
            or h.get('Sec-Fetch-Site') not in ('none','same-origin') or h.get('Sec-Fetch-User') != '?1'
            or h.get('Origin',origin) != origin or (h.get('Referer') and not h['Referer'].startswith(origin+'/'))
            or 'prefetch' in (h.get('Sec-Purpose','')+' '+h.get('Purpose','')).lower()):
        handler.fail(403,'请从这台电脑的演示快捷方式直接打开。');return
    try:
        path=Path(configured)
        if not path.is_absolute():
            raise ValueError()
        with path.open('r',encoding='ascii') as source:
            code=source.read(130).strip()
        if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}',code):
            raise ValueError()
        req=Request(CLOUD+TICKET,data=json.dumps({'code':code}).encode(),headers={
            'Content-Type':'application/json','Accept':'application/json','Origin':'https://indusmind.ai','Cache-Control':'no-store'})
        with build_opener(ProxyHandler({}),NoRedirect()).open(req,timeout=12) as response:
            packet=json.loads(response.read(2048))
        if not isinstance(packet,dict) or not isinstance(packet.get('ticket'),str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',packet['ticket']):
            raise ValueError()
    except HTTPError as exc:
        with exc:
            if exc.code in (401,403):
                handler.fail(403,'这台演示电脑的授权已变更，请重新配置本机演示入口。');return
            if exc.code==429:
                handler.fail(429,'演示入口打开过于频繁，请稍后重试。');return
        handler.fail(503,'演示站点暂时无法签发通行票，请稍后重试。');return
    except (ValueError,OSError,URLError):
        handler.fail(503,'暂时未能连接演示站点，请稍后从本机快捷方式重试。');return
    handler.send_response(303)
    handler.send_header('Location',CLOUD+'/#owner-ticket='+packet['ticket'])
    handler.send_header('Cache-Control','no-store')
    handler.send_header('Referrer-Policy','no-referrer')
    handler.send_header('Content-Length','0')
    handler.end_headers()


def mirror(handler, route, body):
    # Only these exact app routes and the owner cookie may cross to the first-party site.
    headers={'Accept':'application/json','Cache-Control':'no-store'}
    session = cookie_value(handler)
    if session and len(session) < 200 and all(c in '0123456789abcdef.' for c in session):
        headers['Cookie']=COOKIE+'='+session
    payload=None
    if body is not None:
        headers.update({'Content-Type':'application/json','Origin':'https://indusmind.ai'})
        payload=json.dumps(body).encode()
    req=Request(CLOUD + route, data=payload, headers=headers)
    try:
        try:
            res=build_opener(NoRedirect()).open(req,timeout=88)
        except HTTPError as e:
            res=e
        with res:
            code=res.status
            data=json.loads(res.read(1024*1024))
            extra={}
            if route in {SESSION,REDEEM,LOGOUT} and code==200:
                c=cookies.SimpleCookie();c.load(res.headers.get('Set-Cookie',''))
                if COOKIE in c:
                    extra=cookie_header(c[COOKIE].value)
            handler.json(code,data,extra)
    except (OSError, ValueError, URLError, cookies.CookieError):
        handler.fail(503,'站长演示服务暂时无法连接，请稍后重试。')


def handle(handler, route, body=None):
    from owner_studio import Conflict, public_list, state, propose, improve, publish, withdraw
    if body is not None:
        origin=handler.headers.get('Origin')
        if (origin and urlsplit(origin).netloc != handler.headers.get('Host')
                or handler.headers.get('Sec-Fetch-Site') == 'cross-site'
                or handler.headers.get_content_type() != 'application/json'):
            handler.fail(403,'请在本站的站长演示窗口操作。');return
    if route==STATUS and not cookie_value(handler):
        handler.json(200,{'ok':True,'owner':False});return
    if os.getenv('HAINAN_STUDIO_CLOUD_MIRROR') == '1' and handler.app.local:
        mirror(handler,route,body);return
    folder=handler.app.store.path.parent
    db=folder/'owner-studio.sqlite3'
    try:
        if route==PUBLIC:
            handler.json(200,public_list(db));return
        value=cookie_value(handler)
        key=secret(folder)
        if route in (SESSION,TICKET):
            code=login_attempt(folder,handler.ip(),body.get('code'),key)
            if code!=200:
                handler.fail(code,'登录码有误。' if code==401 else '尝试次数较多，请五分钟后再试。');return
            if route==TICKET:
                status,one_time=ticket_operation(folder,handler.ip(),key,issue=True)
                if status!=200:
                    handler.fail(status,'演示入口打开过于频繁，请稍后重试。');return
                handler.json(200,{'ok':True,'ticket':one_time,'expiresIn':TICKET_TTL});return
            value=token(key);session_live(folder,value,'create')
            handler.json(200,{'ok':True},cookie_header(value));return
        if route==REDEEM:
            status,value=ticket_operation(folder,handler.ip(),key,ticket=body.get('ticket'))
            if status!=200:
                handler.fail(status,'演示链接已使用或过期，请从本机快捷方式重新打开。' if status==401 else '尝试次数较多，请稍后再试。');return
            handler.json(200,{'ok':True,'owner':True},cookie_header(value));return
        is_owner=valid(key,value) and session_live(folder,value)
        if route==STATUS:
            handler.json(200,{'ok':True,'owner':bool(is_owner)});return
        if not is_owner:
            handler.fail(401,'请先验证站长身份。');return
        if route==LOGOUT:
            session_live(folder,value,'revoke')
            handler.json(200,{'ok':True},cookie_header(''));return
        if route==REFRESH:
            response={'ok':True}
            if body is not None:
                if body!={}:
                    handler.fail(400,'政策核查无需填写参数。');return
                response['started']=bool(handler.app.sync(background=True))
            response['running']=handler.app.refresh_lock.locked()
            response['lastChecked']=handler.app.store.catalog().get('lastChecked')
            handler.json(200,response);return
        if route==INTENT:
            from owner_intent import classify
            handler.json(200,classify(handler.model_key(),body));return
        if route==STATE:
            response=state(db)
        elif route=='/api/owner/propose':
            response=propose(db,handler.model_key(),body)
        elif route=='/api/owner/improve':
            response=improve(db,handler.model_key(),body)
        elif route=='/api/owner/publish':
            response=publish(db,body)
        else:
            response=withdraw(db,body)
        handler.json(200,response)
    except Conflict as exc:
        handler.fail(409,str(exc))
    except KeyError:
        handler.fail(404,'这项改动不存在。')
    except ValueError as exc:
        handler.fail(400,str(exc))
    except (RuntimeError, OSError, sqlite3.Error):
        handler.fail(503,'暂时未能读取或保存这次改动，请稍后再试。')
