"""Exercise one real coach HTTP response via the public route or a private handler."""
import argparse
import json
import os
import sys
import threading
import time
import urllib.request
from pathlib import Path
from types import SimpleNamespace


EVENTS = (
    {"topic": "cost", "mode": "teach", "event": "answer", "choice": "cost",
     "outcome": "loss", "basis": "example"},
    {"topic": "ingredient", "mode": "branch", "event": "change", "choice": "none",
     "outcome": "retained", "basis": "example"},
)


def send_event(base, event):
    start = time.monotonic()
    request = urllib.request.Request(base.rstrip("/") + "/api/coach", data=json.dumps(event).encode(),
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=90) as response:
        body = json.load(response)
        version = response.headers.get("X-Hainan-Workbench-Version")
    if version != "1.18.6" or body.get("engine") != "deepseek-harness" or not body.get("guidance", "").strip():
        raise RuntimeError("Unexpected coach response or version")
    receipt = body.get("receipt") or {}
    if not receipt.get("id") or not receipt.get("version"):
        raise RuntimeError("This coach run did not return a runtime receipt")
    if event["topic"] == "ingredient" and "get_case_evidence" not in receipt.get("tools", []):
        raise RuntimeError("Missing evidence tool call in this case")
    print(json.dumps({"topic": event["topic"], "version": version, "engine": body["engine"],
                      "guidance": body["guidance"], "receipt": receipt,
                      "seconds": round(time.monotonic() - start, 1)}, ensure_ascii=False))


def check(base):
    for event in EVENTS:
        send_event(base, event)


def private_handler():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from server import Handler, WorkbenchHTTPServer
    from tempfile import TemporaryDirectory
    from policy_store import EvidenceStore
    from model_budget import limits
    with TemporaryDirectory() as folder, WorkbenchHTTPServer(("127.0.0.1", 0), Handler) as local:
        local.app = SimpleNamespace(key=os.environ["DEEPSEEK_API_KEY"], store=EvidenceStore(folder), model_limits=limits())
        thread = threading.Thread(target=local.serve_forever, daemon=True)
        thread.start()
        try:
            check("http://127.0.0.1:" + str(local.server_port))
        finally:
            local.shutdown()
            thread.join()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    group = cli.add_mutually_exclusive_group(required=True)
    group.add_argument("--base", help="Deployed public base URL including the application prefix")
    group.add_argument("--private", action="store_true", help="Serve a temporary private loopback request")
    options = cli.parse_args()
    if options.private:
        private_handler()
    else:
        check(options.base)
