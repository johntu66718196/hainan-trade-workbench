"""Versioned public source evidence. User questions and orders never enter this DB."""
from __future__ import annotations

import contextlib
import hashlib
import json
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib import parse

SEED = json.loads(Path(__file__).with_name("policy_sources.json").read_text("utf-8"))
OFFICIAL = ("gov.cn", "gov.hk", "gov.sg", "gov.ae", "singlewindow.cn", "singlewindow.hn.cn")


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def official(url):
    try:
        u = parse.urlsplit(url)
        host = (u.hostname or "").lower()
        return (u.scheme in ("https", "http") and not u.username and not u.password
                and u.port in (None, 80, 443)
                and any(host == s or host.endswith("." + s) for s in OFFICIAL))
    except (AttributeError, TypeError, ValueError):
        return False


class EvidenceStore:
    def __init__(self, folder):
        self.path = Path(folder) / "evidence.sqlite3"
        self.path.parent.mkdir(exist_ok=True, parents=True)
        with self.db() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS versions(
                    id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL,
                    digest TEXT NOT NULL, checked TEXT NOT NULL, level TEXT NOT NULL,
                    body BLOB, UNIQUE(url, digest));
                CREATE TABLE IF NOT EXISTS checks(
                    url TEXT PRIMARY KEY, checked TEXT NOT NULL, outcome TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS visible(url TEXT PRIMARY KEY, version INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS pinned(url TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS quota(k TEXT NOT NULL, slot INTEGER NOT NULL,
                    n INTEGER NOT NULL, PRIMARY KEY(k,slot));
            """)
            import policy_sync
            db.executescript(policy_sync.SCHEMA)

    @contextlib.contextmanager
    def db(self):
        conn = sqlite3.connect(self.path, timeout=8)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def admit(self, scope, ip, period, individual, daily):
        """Apply both limits in one transaction. Persist counts through restarts."""
        now = int(time.time())
        keys = [(scope + ":" + hashlib.sha256(ip.encode()).hexdigest()[:16], now // period * period, individual),
                (scope + ":day", now // 86400 * 86400, daily)]
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM quota WHERE slot < ?", (now - 90000,))
            for key, slot, cap in keys:
                row = db.execute("SELECT n FROM quota WHERE k=? AND slot=?", (key, slot)).fetchone()
                if row and row[0] >= cap:
                    return False
            for key, slot, _ in keys:
                db.execute("INSERT INTO quota VALUES(?,?,1) ON CONFLICT(k,slot) DO UPDATE SET n=n+1",(key, slot))
        return True

    def observe(self, url, title, body, level):
        if not official(url) or not body:
            raise ValueError("需要官方来源和可核对的内容")
        digest = hashlib.sha256(body).hexdigest()
        checked = stamp()
        with self.db() as db:
            db.execute("INSERT OR IGNORE INTO versions(url,title,digest,checked,level,body) VALUES(?,?,?,?,?,?)",
                       (url, title, digest, checked, level, body))
            ident = db.execute("SELECT id FROM versions WHERE url=? AND digest=?", (url,digest)).fetchone()[0]
            if not db.execute("SELECT 1 FROM pinned WHERE url=?", (url,)).fetchone():
                db.execute("INSERT OR REPLACE INTO visible VALUES(?,?)", (url,ident))
            db.execute("INSERT OR REPLACE INTO checks VALUES(?,?,?)", (url,checked,"已取得"))
        return ident

    def restore(self, ident):
        with self.db() as db:
            row = db.execute("SELECT url FROM versions WHERE id=?", (ident,)).fetchone()
            if not row:
                raise ValueError("找不到该证据版本")
            db.execute("INSERT OR REPLACE INTO visible VALUES(?,?)", (row[0],ident))
            db.execute("INSERT OR IGNORE INTO pinned VALUES(?)",(row[0],))

    def resume(self,ident):
        with self.db() as db:
            row=db.execute("SELECT url FROM versions WHERE id=?",(ident,)).fetchone()
            if not row:raise ValueError("找不到该来源")
            db.execute("DELETE FROM pinned WHERE url=?",(row[0],))
            last=db.execute("""SELECT v.id FROM sync_events e JOIN versions v ON v.url=e.url AND v.digest=e.digest
                WHERE e.url=? AND e.outcome='ok' ORDER BY e.id DESC LIMIT 1""",(row[0],)).fetchone()
            if last:
                db.execute("INSERT OR REPLACE INTO visible VALUES(?,?)",(row[0],last[0]))
            else:
                db.execute("INSERT OR REPLACE INTO visible SELECT url, MAX(id) FROM versions WHERE url=? GROUP BY url",(row[0],))

    def archived(self,ident):
        with self.db() as db:
            return db.execute("SELECT body FROM versions WHERE id=?",(ident,)).fetchone()

    def failure(self, url, reason):
        with self.db() as db:
            db.execute("INSERT OR REPLACE INTO checks VALUES(?,?,?)", (url,stamp(),reason))

    def catalog(self):
        with self.db() as db:
            latest = db.execute("""SELECT v.id,v.url,v.title,v.digest,v.checked,v.level
                FROM visible a JOIN versions v ON a.version=v.id ORDER BY v.id DESC""").fetchall()
            checks = db.execute("SELECT url,checked,outcome FROM checks ORDER BY checked DESC").fetchall()
            history = db.execute("""SELECT id,url,title,digest,checked,level FROM versions
                ORDER BY id DESC LIMIT 80""").fetchall()
        seeds = [dict(s) for s in SEED["sources"]]
        seen = {s["url"]: s for s in seeds}
        for row in latest:
            if row["url"] in seen:
                item = seen[row["url"]]
                item["checkedAt"] = row["checked"]
                item["level"] = row["level"]
                if item.get("digest") and row["level"].endswith("附件") and item["digest"] != row["digest"]:
                    item["level"] = "原文已变化 · 待复核"
            else:
                seeds.append({"id":"E" + str(row["id"]), "title":row["title"], "url":row["url"],
                              "checkedAt":row["checked"], "detail":"新发现的官方资料，适用条件待核。","level":row["level"]})
        material="\n".join(sorted(row["url"]+" "+row["digest"] for row in latest))
        edition=SEED["version"]+("-"+hashlib.sha256(material.encode()).hexdigest()[:8] if material else "")
        import policy_sync
        monitor = policy_sync.describe(self,seeds)
        return {"monitor":monitor,"version":edition,"ruleVersion":SEED["version"],"lastChecked":checks[0]["checked"] if checks else None,
                "sources":seeds, "updates":[dict(x) for x in history],"checks":[dict(x) for x in checks],
                "ruleStatus":"名录与原文更新不自动修改金额公式；正式规则随经过回归的版本发布"}

    def refresh(self, search=None):
        import policy_sync
        return policy_sync.run(self, SEED["sources"], search)
