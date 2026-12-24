"""Run the published DeepSeek Harness agent loop with a public, finite event vocabulary."""
from __future__ import annotations

import json
import os
import re
import sys
import shutil
import subprocess
import threading
from pathlib import Path
from uuid import UUID
from local_runtime import windows_state
import research
import model_budget
from policy_store import official


VERSION = "0.2.2-rc.5"
SCRIPTS = Path(__file__).resolve().parent / "harness"
VALUES = {
    "topic": {"cost", "process", "ingredient"},
    "mode": {"branch", "teach"},
    "event": {"open", "change", "answer"},
    "choice": {"none", "cost", "eligibility", "both", "use_case", "recheck"},
    "outcome": {"saving", "loss", "even", "unknown", "blocked", "unconfirmed", "discarded", "retained"},
    "basis": {"example", "order"},
}
# The production unit includes the existing Python service in its memory limit.
_SLOT = threading.BoundedSemaphore(1)
# Opening a branch, changing one fact, then answering may overlap in the browser.
# Keep at most two waiters and one active Node process for this worker.
_CAPACITY = threading.BoundedSemaphore(3)


class HarnessUnavailable(RuntimeError):
    """A fixed message safe to show to a visitor."""
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status

    def public(self):
        fields=research.provider_fields(self.status)
        return {"ok":False,"engine":"unavailable",**fields}


class ReplyFormatError(HarnessUnavailable):
    """Only malformed model output is eligible for a single metered retry."""


def _home() -> Path:
    configured = os.environ.get("HAINAN_HARNESS_HOME")
    if configured:
        return Path(configured)
    if os.name == "nt":
        current = windows_state("harness-runtime-v11818")
        return current if (current / "node_modules").is_dir() else windows_state("harness-runtime-v112")
    return Path("/opt/hainan-trade/harness-runtime")


def run_coach(key: str, context: dict) -> dict:
    """Only categorical state is admitted; quotes, text, identifiers and files stay out."""
    if not isinstance(context, dict) or set(context) != set(VALUES) or any(
        not isinstance(context[k], str) or context[k] not in allowed for k, allowed in VALUES.items()
    ):
        raise ValueError("助手场景无效，请重新选择。")
    return _run_agent(key, context, "coach.mjs", "get_case_evidence")


def run_trade_record(key: str, record: dict) -> dict:
    """Read the one public row bound on the server by trade_assistant.explain."""
    return _run_agent(key, record, "trade.mjs", "get_trade_record")


def run_classroom(key: str, lesson_context: dict) -> dict:
    return _run_agent(key, lesson_context, "classroom.mjs", "read_lesson")


def run_catalog_review(key: str, evidence: dict) -> dict:
    """The caller binds published revision metadata and finite review actions."""
    return _run_agent(key, evidence, "evolution.mjs", "read_catalog_change")


def _runtime():
    home = _home()
    bundled_node = home / "bin" / ("node.exe" if os.name == "nt" else "node")
    node = os.environ.get("HAINAN_HARNESS_NODE") or (
        str(bundled_node) if bundled_node.is_file() else shutil.which("node")
    )
    if not node or not (home / "node_modules" / "@deepseek-ai" / "dsh-agent-loop" / "package.json").is_file():
        raise HarnessUnavailable("DeepSeek Harness 运行组件尚未就绪。")
    return home,node


def run_turn_agent(key, context, operation):
    tool = {"plan":"resolve_tariff_subject", "answer":"read_consult_evidence", "owner":"select_owner_intent"}[operation]
    return _run_agent(key, context, "turn.mjs", tool, operation)


_DISPATCH_SLOTS = threading.BoundedSemaphore(2)


def _timed_process(stage, *args, timeout, extract=False, **kwargs):
    with research.stage(stage):
        try:
            result = subprocess.run(*args, timeout=research.remaining(timeout, extract=extract), **kwargs)
        except subprocess.TimeoutExpired:
            research.note_failure("model_timeout" if stage in ("plan","answer") else "tool_timeout")
            research.remaining(extract=extract)
            raise
        research.remaining(extract=extract)
        return result


def native_tool(command, packet, tool_name, output_limit):
    """Run an application-bound, provider-free native tool and verify the execution receipt."""
    home, node = _runtime()
    # Selecting local passages is the only child allowed in the reserved grace period.
    extract = tool_name == "read_local_policy_passages"
    with research.stage("dispatch_queue"):
        admitted = _DISPATCH_SLOTS.acquire(timeout=research.remaining(2, extract=extract))
    if not admitted:
        research.note_failure("dispatch_busy")
        research.remaining(extract=extract)
        raise HarnessUnavailable("同时提问的人较多，请稍后再试。")
    try:
        env = {k:os.environ[k] for k in ("SYSTEMROOT","WINDIR","TEMP","TMP","LANG","LC_ALL") if k in os.environ}
        env["HAINAN_HARNESS_HOME"] = str(home.resolve())
        proc = _timed_process("excerpt" if extract else "dispatch",
            [node,"--max-old-space-size=64",*command],
            extract=extract, cwd=SCRIPTS, env=env, input=json.dumps(packet,ensure_ascii=False),
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
            timeout=7, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        if proc.returncode or len(proc.stdout)>output_limit:
            raise ValueError
        out = json.loads(proc.stdout)
        if (out.get("ok") is not True or out.get("engine") != "deepseek-harness" or
                out.get("runtimeVersion") != VERSION or out.get("mode") != "tool-only" or
                out.get("usedTools") != [tool_name] or out.get("modelCalls") != 0 or
                str(UUID(out["runId"])) != out.get("callId")):
            raise ValueError
        return out
    except (AttributeError, KeyError, TypeError, ValueError, OSError, subprocess.TimeoutExpired):
        raise HarnessUnavailable("关税小助手暂时没接上，请稍后再试。") from None
    finally:
        _DISPATCH_SLOTS.release()


def dispatch_turn(scene, kind):
    out=native_tool([str(SCRIPTS / "turn.mjs"),"dispatch"],{"scene":scene,"kind":kind},"route_tariff_turn",1600)
    if (out.get("scene")!=scene or out.get("action")!=kind or out.get("capability") not in
            {"browser-only","authenticated-owner-action","order-guidance","lesson-guide","trade-record","catalog-review","page-guidance","resolve-public-subject"}):
        raise HarnessUnavailable("关税小助手未确认本次操作，请稍后再试。")
    return {k:out[k] for k in ("engine","mode","modelCalls","runId","callId","usedTools","runtimeVersion","capability")}


def _run_agent(key: str, context: dict, filename: str, tool: str, operation=None) -> dict:
    if not key:
        raise HarnessUnavailable("线上教练暂缺模型凭据。")
    home,node=_runtime()
    if not _CAPACITY.acquire(blocking=False):
        research.note_failure("model_busy")
        raise HarnessUnavailable("线上教练正在处理另一笔请求，请稍后重试。")
    acquired = False
    try:
        with research.stage("queue"):
            acquired = _SLOT.acquire(timeout=research.remaining(19))
        research.remaining()
        if not acquired:
            research.note_failure("queue_timeout")
            raise HarnessUnavailable("线上教练没有及时接手这次操作，请重试。")
        env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "TEMP", "TMP", "SYSTEMDRIVE",
                                           "LANG", "LC_ALL", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS")
               if k in os.environ}
        if isinstance(key, model_budget.MeteredKey):
            env.update(key.child_environment())
        env.update(DEEPSEEK_API_KEY=key, DEEPSEEK_MODEL=os.environ.get("DEEPSEEK_MODEL", "deepseek-flash"),
                   HAINAN_HARNESS_HOME=str(home.resolve()), HAINAN_PLUGIN_PYTHON=sys.executable)
        published_index = Path(os.getenv("HAINAN_POLICY_RAG_INDEX", ""))
        if os.getenv("HAINAN_RAG_PUBLISHED") == "1" and published_index.is_absolute() and published_index.is_file():
            env.update(HAINAN_RAG_PUBLISHED="1", HAINAN_POLICY_RAG_INDEX=str(published_index))
        try:
            result = _timed_process("plan" if operation == "plan" else "answer",
                [node, "--max-old-space-size=64", str(SCRIPTS / filename), *([operation] if operation else [])], env=env, cwd=SCRIPTS,
                input=json.dumps(context, ensure_ascii=False, separators=(",", ":")), text=True, encoding="utf-8",
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=110 if tool == "read_consult_evidence" else 75,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except subprocess.TimeoutExpired:
            raise HarnessUnavailable("线上教练超时，请重试。") from None
        except OSError:
            research.note_failure("model_unavailable")
            raise HarnessUnavailable("DeepSeek Harness 未能启动。") from None
        if result.returncode == 47 and isinstance(key, model_budget.MeteredKey):
            key.deny()
        if result.returncode in {41,42,49}:
            status={41:401,42:402,49:429}[result.returncode]
            raise HarnessUnavailable(research.provider_fields(status)["error"],status)
        if result.returncode == 46:
            research.note_failure("reply_format")
            raise ReplyFormatError("助手没有说清这一步，请重试。")
        extended = tool in ("get_trade_record", "read_lesson", "resolve_tariff_subject", "read_consult_evidence")
        # 答复这一步可能带回模型联网读过的政府网页正文（最多 3 页，每页 12000 字以内）。
        limit = 60000 if tool == "read_consult_evidence" else 6000 if extended else 1800
        if result.returncode or len(result.stdout) > limit:
            research.note_failure("model_unavailable")
            raise HarnessUnavailable("线上教练没有返回有效解读，请重试。")
        try:
            answer = json.loads(result.stdout)
            answer_limit = 1200 if tool == "get_trade_record" else 720 if extended else 240
            if (not isinstance(answer, dict) or answer.get("runtimeVersion") != VERSION
                    or answer.get("toolNames") != [tool] or answer.get("usedTools") != [tool]
                    or answer.get("reasoningEffort") != "max" or answer.get("model") != env["DEEPSEEK_MODEL"]
                    or not isinstance(answer.get("guidance"), str)
                    or not 1 <= len(answer["guidance"].strip()) <= answer_limit):
                raise ValueError
            call_id = {"callId":str(UUID(answer["callId"]))} if operation is not None else {}
            return {"guidance": answer["guidance"].strip(), "runtimeVersion": VERSION, **call_id,
                    "runId": str(UUID(answer["runId"])), "toolNames": answer["toolNames"],
                    "usedTools": answer["usedTools"], "reasoningEffort": answer["reasoningEffort"], "model": answer["model"],
                    "siteToolsUsed": [name for name in dict.fromkeys(answer.get("siteToolsUsed", []))
                                      if name in ("skill", "ask_user_question", "mcp__hainan__search", "web_search", "web_fetch")],
                    "publicPassages": public_passages(answer.get("publicPassages", []), env.get("HAINAN_RAG_PUBLISHED") == "1"),
                    **({"webPages": web_pages(answer["webPages"])} if "webPages" in answer else {})}
        except (KeyError, TypeError, AttributeError, ValueError):
            research.note_failure("reply_format")
            raise HarnessUnavailable("无法验证线上教练的解读，请重试。") from None
    finally:
        if acquired:
            _SLOT.release()
        _CAPACITY.release()


def public_passages(rows, published):
    if not isinstance(rows, list) or len(rows) > 6 or rows and not published:
        raise ValueError
    if not rows:
        return []
    from policy_rag_assistant import source
    result = []
    for row in rows:
        if (not isinstance(row, dict) or not re.fullmatch(r"P[1-6]", row.get("id", "")) or
                not isinstance(row.get("detail"), str) or len(row["detail"]) > 850):
            raise ValueError
        result.append({**source(row, len(result) + 1), "id": row["id"]})
    return result


def web_pages(value):
    """Pages the agent read with web_fetch. Only official sites, in reading order W1, W2, ..."""
    if not isinstance(value, list) or len(value) > 3:
        raise ValueError
    pages = []
    for number, page in enumerate(value, 1):
        if (not isinstance(page, dict) or page.get("id") != "W%d" % number or not official(page.get("url"))
                or not isinstance(page.get("title"), str) or not isinstance(page.get("body"), str)
                or len(page["title"]) > 120 or len(page["body"]) > 12000):
            raise ValueError
        pages.append({key: page[key] for key in ("id", "url", "title", "body")})
    return pages


def check_health(key):
    runtime={"loaded":False,"version":None}
    try:
        home,node=_runtime()
        env={k:os.environ[k] for k in ("SYSTEMROOT","WINDIR","TEMP","TMP","LANG","LC_ALL") if k in os.environ}
        env["HAINAN_HARNESS_HOME"]=str(home.resolve())
        probe=subprocess.run([node,str(SCRIPTS/"agent.mjs"),"--health"],cwd=SCRIPTS,env=env,
                             capture_output=True,text=True,timeout=10,
                             creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        if not probe.returncode and json.loads(probe.stdout)=={"loaded":True,"version":VERSION}:
            runtime.update(loaded=True,version=VERSION)
    except (HarnessUnavailable,OSError,ValueError,subprocess.TimeoutExpired):
        pass
    provider=research.account_health(key)
    ok=bool(runtime["loaded"] and provider["providerStatus"]=="balance_available")
    code=0 if ok else 2 if runtime["loaded"] and provider["providerStatus"]=="billing_unavailable" else 3
    return code,{"ok":ok,"runtime":runtime,"provider":provider,"generated":False}


if __name__=="__main__":
    import argparse
    from server import secret
    parser=argparse.ArgumentParser()
    parser.add_argument("--health",required=True,action="store_true")
    parser.parse_args()
    exit_code,health=check_health(secret("DEEPSEEK_API_KEY","deepseek_key.txt"))
    print(json.dumps(health,ensure_ascii=True))
    raise SystemExit(exit_code)
