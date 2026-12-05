"""Shared limits for provider-backed tasks and individual outbound API requests."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import time


class QuotaReached(Exception):
    message = "本站在线助手已达到调用额度，请稍后再试。仍可查已收录的法规和商品目录，也可继续测算。"


def admit(path, scope, actor, window, burst, daily):
    now = int(time.time())
    slots = [(scope + ":" + actor, now // window * window, burst),
             (scope + ":day", now // 86400 * 86400, daily)]
    db = sqlite3.connect(path, timeout=8)
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM quota WHERE slot < ?", (now - 90000,))
            for name, slot, maximum in slots:
                row = db.execute("SELECT n FROM quota WHERE k=? AND slot=?", (name, slot)).fetchone()
                if (row[0] if row else 0) >= maximum:
                    return False
            for name, slot, _ in slots:
                db.execute("INSERT INTO quota VALUES(?,?,1) ON CONFLICT(k,slot) DO UPDATE SET n=n+1", (name, slot))
        return True
    finally:
        db.close()


def limits():
    def positive(name, default):
        value = int(os.getenv(name, str(default)))
        if value < 0:
            raise ValueError(f"{name} must be zero or positive")
        return value
    return (positive("AI_TASKS_PER_5MIN", 60), positive("AI_TASKS_PER_DAY", 3000),
            positive("AI_CALLS_PER_5MIN", 240), positive("AI_CALLS_PER_DAY", 12000))


class MeteredKey(str):
    """Carry the request's quota through existing parallel and subprocess callers."""
    def __new__(cls, secret, context):
        key = super().__new__(cls, secret)
        key.context = context
        key.denied = False
        return key

    def reserve(self, task=False):
        path, actor, tasks_burst, tasks_daily, calls_burst, calls_daily = self.context
        scope, burst, daily = (("model-task", tasks_burst, tasks_daily) if task
                               else ("provider-call", calls_burst, calls_daily))
        if not admit(path, scope, actor, 300, burst, daily):
            self.deny()

    def deny(self):
        self.denied = True
        raise QuotaReached()

    def child_environment(self):
        return {"HAINAN_REQUEST_METER": json.dumps(self.context), "HAINAN_METER_PYTHON": sys.executable}


def for_request(secret, path, ip, configured):
    actor = hashlib.sha256(ip.encode()).hexdigest()[:16]
    return MeteredKey(secret, (str(Path(path).resolve()), actor, *configured))


def from_worker(secret):
    context = os.environ.get("HAINAN_REQUEST_METER")
    return MeteredKey(secret, json.loads(context)) if context else secret


def charge(key):
    if isinstance(key, MeteredKey):
        key.reserve()


if __name__ == "__main__":
    try:
        from_worker("").reserve()
    except QuotaReached:
        sys.exit(47)
