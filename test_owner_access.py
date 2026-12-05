import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from io import BytesIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock, Thread
import time
from types import SimpleNamespace
from unittest.mock import Mock, patch
import owner_access as access
from owner_access import secret, login_attempt, session_live, token, valid


class OwnerAccessTest(unittest.TestCase):
    def test_login_expiry_and_revocation(self):
        with TemporaryDirectory() as folder:
            key=secret(folder)
            self.assertEqual(key, secret(folder))
            self.assertGreaterEqual(len(key),32)
            self.assertEqual(login_attempt(folder,'::1',key,key),200)
            sid=token(key)
            self.assertTrue(valid(key,sid))
            self.assertFalse(valid(key,sid[:-1]+'z'))
            self.assertFalse(session_live(folder,sid))
            session_live(folder,sid,'create')
            self.assertTrue(session_live(folder,sid))
            session_live(folder,sid,'revoke')
            self.assertFalse(session_live(folder,sid))
            for _ in range(8):
                self.assertEqual(login_attempt(folder,'test-client','wrong',key),401)
            self.assertEqual(login_attempt(folder,'test-client',key,key),429)
            self.assertNotIn(key,Path(folder,'owner-access.sqlite3').read_bytes().decode('ascii','ignore'))

    def test_ticket_only_hash_atomic_lookup_expiry_and_issuance_limits(self):
        with TemporaryDirectory() as folder:
            key=secret(folder)
            status,ticket=access.ticket_operation(folder,"issuer",key,issue=True)
            self.assertEqual(status,200)
            self.assertNotIn(ticket.encode(),Path(folder,"owner-access.sqlite3").read_bytes())
            with ThreadPoolExecutor(max_workers=6) as pool:
                result=list(pool.map(lambda _:access.ticket_operation(folder,"guest",key,ticket=ticket),range(6)))
            self.assertEqual([code for code,_ in result].count(200),1)
            self.assertEqual([code for code,_ in result].count(401),5)
            cookie=next(value for code,value in result if code==200)
            self.assertTrue(valid(key,cookie));self.assertTrue(session_live(folder,cookie))
            self.assertNotIn(cookie.encode(),Path(folder,"owner-access.sqlite3").read_bytes())
            self.assertLessEqual(int(cookie.split('.')[0])-int(time.time()),7*86400)
            session_live(folder,cookie,"revoke")
            self.assertFalse(session_live(folder,cookie))
            with patch("owner_access.time.time",return_value=2000000000):
                _,expired=access.ticket_operation(folder,"issuer",key,issue=True)
            with patch("owner_access.time.time",return_value=2000000060):
                self.assertEqual(access.ticket_operation(folder,"guest",key,ticket=expired),(401,None))
            for _ in range(12):
                self.assertEqual(access.ticket_operation(folder,"issuer-two",key,issue=True)[0],200)
            self.assertEqual(access.ticket_operation(folder,"issuer-two",key,issue=True),(429,None))

    def test_status_issue_redeem_logout_http(self):
        import server
        with TemporaryDirectory() as folder, patch.dict(os.environ,{"HAINAN_STUDIO_CLOUD_MIRROR":"0","APP_BASE_PATH":"/","COOKIE_SECURE":"0"}):
            key=secret(folder)
            http=server.WorkbenchHTTPServer(("127.0.0.1",0),server.Handler)
            refresh_lock=Lock()
            def sync(*, background):
                self.assertTrue(background)
                return refresh_lock.acquire(blocking=False)
            http.app=SimpleNamespace(local=True,store=SimpleNamespace(path=Path(folder)/"evidence.db",
                catalog=lambda:{"lastChecked":"recorded-ts"}),sync=sync,refresh_lock=refresh_lock)
            thread=Thread(target=http.serve_forever,daemon=True)
            thread.start()
            try:
                client=HTTPConnection("127.0.0.1",http.server_port,timeout=5)
                def fetch(path,packet=None,cookie=None):
                    headers={"Content-Type":"application/json"}
                    if cookie:headers["Cookie"]=cookie
                    client.request("POST" if packet is not None else "GET",path,json.dumps(packet) if packet is not None else None,headers)
                    response=client.getresponse()
                    return response.status,json.loads(response.read()),response.getheader("Set-Cookie")
                self.assertEqual(fetch(access.STATUS)[:2],(200,{"ok":True,"owner":False}))
                self.assertEqual(fetch(access.REFRESH)[0],401)
                self.assertEqual(fetch(access.REFRESH,{})[0],401)
                self.assertEqual(fetch(access.TICKET,{"code":"wrong"})[0],401)
                status,issued,cookie=fetch(access.TICKET,{"code":key})
                self.assertEqual(status,200);self.assertEqual(issued["expiresIn"],60);self.assertIsNone(cookie)
                status,result,cookie=fetch(access.REDEEM,{"ticket":issued["ticket"]})
                self.assertEqual((status,result),(200,{"ok":True,"owner":True}))
                self.assertIn("HttpOnly",cookie);self.assertIn("SameSite=Strict",cookie);self.assertIn("Max-Age=604800",cookie)
                sid=cookie.split(";")[0]
                self.assertEqual(fetch(access.REDEEM,{"ticket":issued["ticket"]})[0],401)
                self.assertEqual(fetch(access.STATUS,cookie=sid)[:2],(200,{"ok":True,"owner":True}))
                self.assertEqual(fetch(access.REFRESH,cookie=sid)[:2],(200,{"ok":True,"running":False,"lastChecked":"recorded-ts"}))
                self.assertEqual(fetch(access.REFRESH,{"other":1},sid)[0],400)
                self.assertEqual(fetch(access.REFRESH,{},sid)[:2],(200,{"ok":True,"running":True,"lastChecked":"recorded-ts","started":True}))
                self.assertFalse(fetch(access.REFRESH,{},sid)[1]["started"])
                refresh_lock.release()
                self.assertFalse(fetch(access.REFRESH,cookie=sid)[1]["running"])
                self.assertEqual(fetch(access.STATUS)[:2],(200,{"ok":True,"owner":False}))
                self.assertEqual(fetch(access.LOGOUT,{},sid)[0],200)
                self.assertEqual(fetch(access.STATUS,cookie=sid)[:2],(200,{"ok":True,"owner":False}))
                client.close()
            finally:
                http.shutdown();http.server_close();thread.join(timeout=5)

    def test_desktop_launch_requires_local_user_navigation(self):
        ticket="A"*43
        with TemporaryDirectory() as folder, patch.dict(os.environ,{"HAINAN_DEMO_OWNER_FILE":str(Path(folder)/"owner-login.txt")}):
            key=secret(folder)
            headers={"Host":"127.0.0.1:8765","Sec-Fetch-Mode":"navigate","Sec-Fetch-Dest":"document","Sec-Fetch-Site":"none","Sec-Fetch-User":"?1"}
            def handler(**changes):
                h=Mock()
                h.command="GET";h.path="/owner-demo";h.app.local=True
                h.client_address=("127.0.0.1",33200);h.server.server_address=("127.0.0.1",8765);h.server.server_port=8765
                h.headers=headers|changes
                return h
            with patch.object(access,"build_opener") as factory:
                remote=BytesIO(json.dumps({"ok":True,"ticket":ticket}).encode())
                factory.return_value.open.return_value=remote
                h=handler();access.open_owner_demo(h)
                req=factory.return_value.open.call_args.args[0]
                self.assertEqual(req.full_url,access.CLOUD+access.TICKET)
                self.assertEqual(json.loads(req.data),{"code":key})
                h.send_response.assert_called_once_with(303)
                h.send_header.assert_any_call("Location",access.CLOUD+"/#owner-ticket="+ticket)
                h.send_header.assert_any_call("Referrer-Policy","no-referrer")
                h.send_header.assert_any_call("Cache-Control","no-store")
                for changed in ({"Host":"example.invalid"},{"Origin":"https://example.invalid"},{"Sec-Fetch-Site":"cross-site"},
                                {"Sec-Fetch-Dest":"iframe"},{"Sec-Fetch-User":""},{"X-Forwarded-For":"127.0.0.1"},
                                {"Sec-Purpose":"prefetch"},{"Referer":"https://example.invalid/"}):
                    rejected=handler(**changed);access.open_owner_demo(rejected)
                    self.assertEqual(rejected.fail.call_args.args[0],403)
                    rejected.send_response.assert_not_called()
                h=handler();h.method="GET";h.path="/owner-demo?demo=1";access.open_owner_demo(h)
                self.assertEqual(h.fail.call_args.args[0],403)
                h=handler();h.command="HEAD";access.open_owner_demo(h);self.assertEqual(h.fail.call_args.args[0],403)
                h=handler();h.server.server_address=("0.0.0.0",8765);access.open_owner_demo(h);self.assertEqual(h.fail.call_args.args[0],404)
                h=handler();h.client_address=("192.0.2.7",4310);access.open_owner_demo(h);self.assertEqual(h.fail.call_args.args[0],404)
                self.assertEqual(factory.return_value.open.call_count,1)

    def test_local_mirror_copies_only_owner_cookie_after_cloud_redeem(self):
        handler=Mock()
        handler.headers={}
        res=BytesIO(b'{"ok":true,"owner":true}')
        res.status=200
        res.headers={"Set-Cookie":access.COOKIE+"=123.456.abc; HttpOnly; Secure"}
        with patch.object(access,"build_opener") as factory:
            factory.return_value.open.return_value=res
            access.mirror(handler,access.REDEEM,{"ticket":"A"*43})
            req=factory.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url,access.CLOUD+access.REDEEM)
            self.assertIn(access.COOKIE+"=123.456.abc",handler.json.call_args.args[2]["Set-Cookie"])
