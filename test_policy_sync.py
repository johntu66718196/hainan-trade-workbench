import tempfile
import unittest

import policy_sync as sync
from policy_store import EvidenceStore, stamp


class PolicyFreshnessTest(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store=EvidenceStore(temp.name)
        self.url=sync.QUOTA_SOURCE
        self.seed=[{"id":"S49","url":self.url,"title":"配额表"}]
        self.discovered="https://www.mof.gov.cn/test-public-notice.htm"

    def discover(self,q,k):
        return [{"url":self.discovered,"title":"官方公告"}]

    def test_freshness_is_not_latest_body_creation_time(self):
        self.assertEqual(sync.next_delay(self.store,24),0)
        seen=[]
        def fetch(url,portal):
            seen.append(url)
            return b"official v1"
        sync.run(self.store,self.seed,self.discover,fetch)
        sync.run(self.store,self.seed,self.discover,fetch)
        self.assertEqual(seen.count(self.url),2)
        catalog=self.store.catalog()
        self.assertEqual(catalog["monitor"]["latestRun"]["status"],"ok")
        self.assertGreater(sync.next_delay(self.store,24),23*3600)
        self.assertEqual(len(catalog["updates"]),2)
        with self.store.db() as db:
            db.execute("UPDATE sync_events SET at='2001-01-01T00:00:00+00:00' WHERE url=?",(self.url,))
        source=lambda:next(s for s in self.store.catalog()["sources"] if s["url"]==self.url)
        self.assertEqual(source()["monitor"]["status"],"stale")
        def broken(url,portal):
            if url==self.url: raise OSError()
            return b"official v2"
        sync.run(self.store,self.seed,self.discover,broken)
        self.assertEqual(source()["monitor"]["status"],"failed")
        self.assertTrue(source()["monitor"]["lastSuccessAt"].startswith("2001"))
        self.assertEqual(source()["monitor"]["lastAttemptAt"][:4],stamp()[:4])
        self.assertEqual(self.store.catalog()["monitor"]["latestRun"]["status"],"partial")
        self.assertLessEqual(sync.next_delay(self.store,24),4*3600)
        self.assertEqual(len(self.store.catalog()["updates"]),3)
        self.assertEqual(self.store.catalog()["ruleVersion"],catalog["ruleVersion"])

    def test_lease_survives_restart_and_is_recovered(self):
        with self.store.db() as db:
            db.execute("INSERT INTO sync_runs(started,status) VALUES(?,'running')",(stamp(),))
        self.assertFalse(sync.run(self.store,self.seed,None,lambda *_:b"x"))
        with self.store.db() as db: db.execute("UPDATE sync_runs SET started='2000-01-01T00:00:00+00:00'")
        self.assertTrue(sync.run(self.store,self.seed,None,lambda *_:b"x"))
        self.assertEqual([r["status"] for r in self.store.catalog()["monitor"]["runs"]],["partial","interrupted"])

    def test_quota_requires_current_matching_source_and_edition(self):
        def lookup(code="1701140000",when="2026-06-01"):
            return sync.quota_lookup(self.store,code,when)["status"]
        self.assertEqual(lookup(),"unverified")
        self.assertEqual(lookup("abc"),"invalid")
        self.assertEqual(lookup(when="2027-01-01"),"out_of_period")
        with self.store.db() as db:
            db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message,digest) VALUES(1,'tariff',?,?,'ok','',?)",
                       (self.url,stamp(),sync.QUOTA_HASH))
        self.assertEqual(lookup(),"listed")
        self.assertEqual(lookup("08011200"),"unlisted")
        with self.store.db() as db: db.execute("UPDATE sync_events SET digest='new'")
        self.assertEqual(lookup(),"unverified")
        with self.store.db() as db: db.execute("UPDATE sync_events SET digest=?,at='2025-12-01T00:00:00+00:00'",(sync.QUOTA_HASH,))
        self.assertEqual(lookup(),"unverified")
        self.assertEqual(len(sync.QUOTA_CODES),47)

    def test_navigation_is_not_source_text(self):
        seed=[dict(id="S16",url="https://ftatax.mofcom.gov.cn/wmsw/tariffSearch",title="查询入口")]
        sync.run(self.store,seed,self.discover,lambda *_:b"not a rate")
        s=next(s for s in self.store.catalog()["sources"] if s["id"]=="S16")
        self.assertEqual(s["monitor"]["status"],"portal")
        self.assertFalse(any(v["url"]==s["url"] for v in self.store.catalog()["updates"]))


    def test_rule_alert_survives_unchanged_parent_and_unread_amendment(self):
        from policy_store import SEED
        with self.store.db() as db:
            for src in (s for s in SEED["sources"] if s["id"] in ("S01","S02","S06")):
                db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message,digest) VALUES(1,'hainan',?,?,'ok','',?)",
                           (src["url"],stamp(),src["digest"]))
            db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message) VALUES(1,'hainan','discovery:hainan',?,'ok','')",(stamp(),))
        rule=lambda: self.store.catalog()["monitor"]["ruleEvidence"]["status"]
        self.assertEqual(rule(),"verified")
        from datetime import datetime,timedelta,timezone
        earlier=(datetime.now(timezone.utc)-timedelta(hours=23)).isoformat(timespec="seconds")
        with self.store.db() as db:
            db.execute("UPDATE sync_events SET at=? WHERE url='discovery:hainan'",(earlier,))
        self.assertEqual(self.store.catalog()["monitor"]["ruleEvidence"]["checkedAt"],earlier)
        with self.store.db() as db:
            db.execute("INSERT INTO sync_targets VALUES(?,?,?)",(self.discovered,"关于调整海南自由贸易港加工增值免关税政策适用范围的公告","hainan"))
        self.assertEqual(rule(),"changed")

    def test_official_directory_adds_recent_full_text_without_search_service(self):
        import json
        feed="https://gss.mof.gov.cn/gzdt/zhengcefabu/"
        article=feed+"202611/t20261109_4004260.htm"
        parser=sync.TextBody(feed)
        parser.feed('<a href="202611/t20261109_4004260.htm">调整公告</a>')
        self.assertEqual(parser.notices,{article:"调整公告"})
        def fetch(url,portal):
            return json.dumps({"notices":list(parser.notices.items())}).encode() if url==feed else b"actual document"
        sync.run(self.store,[dict(id="S53",title="目录",url=feed)],None,fetch)
        with self.store.db() as db:
            self.assertTrue(db.execute("SELECT id FROM versions WHERE url=?",(article,)).fetchone())

    def test_revision_in_body_and_audited_digest(self):
        from policy_store import SEED
        import json
        body=json.dumps({"text":"现就海南自由贸易港加工增值免关税有关事项通知如下。\n一、对原办法的适用条件予以调整。"},ensure_ascii=False).encode()
        sync.observe_signal(self.store,self.discovered,"关于进一步明确政策若干事项的通知",body,"one")
        get=lambda:self.store.catalog()["monitor"]["ruleEvidence"]
        self.assertEqual(get()["status"],"changed")
        with self.assertRaises(ValueError):
            sync.review_signal(self.store,self.discovered,SEED["version"],"older","已核原文与当前场景")
        sync.review_signal(self.store,self.discovered,SEED["version"],"one","已核原文与当前场景")
        self.assertNotIn("关于进一步明确政策若干事项的通知",get()["changes"])
        sync.observe_signal(self.store,self.discovered,"关于进一步明确政策若干事项的通知",body,"two")
        self.assertEqual(get()["status"],"changed")

    def test_new_monitored_source_after_upgrade_is_due_immediately(self):
        sync.run(self.store,self.seed,self.discover,lambda *_:b"test")
        self.assertGreater(sync.next_delay(self.store,24),0)
        with self.store.db() as db:db.execute("UPDATE monitor_layout SET fingerprint='older-release'")
        self.assertEqual(sync.next_delay(self.store,24),0)
