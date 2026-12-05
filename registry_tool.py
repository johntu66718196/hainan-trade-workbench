"""Verify a server-selected, versioned drug-regulator record via a local DSH tool."""
import json
import os
import re
import subprocess
from datetime import date, datetime
from types import SimpleNamespace
from uuid import UUID

import harness_runtime
import medical_registry as registry

TOOL = "read_registry_notice"
STATUSES = {"registration_published", "cancellation_published", "review_original"}
LIMIT = 32000


def _text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit or any(ord(c) < 32 for c in value):
        raise ValueError("公告字段缺失或超出范围。")
    return value


def _digest(value):
    if not isinstance(value, str) or not re.fullmatch("[0-9a-f]{64}", value):
        raise ValueError("资料指纹无效。")
    return value


def _record(row):
    if not isinstance(row, dict) or not isinstance(row.get("source"), dict):
        raise ValueError("没有可核对的官方记录。")
    source = row["source"]
    info = {k: _text(source.get(k), 280) for k in ("url", "title", "publishedAt", "checkedAt", "sha256")}
    url = registry.ARTICLE.fullmatch(info["url"])
    if (not url or date.fromisoformat(info["publishedAt"]).strftime("%Y%m%d") != url[1]
            or datetime.fromisoformat(info["checkedAt"].replace("Z", "+00:00")).tzinfo is None):
        raise ValueError("原文来源或取证时间无效。")
    _digest(info["sha256"])
    base = {k: _text(row.get(k), 180) for k in ("company", "product", "certificate", "event", "role")}
    if not re.fullmatch(registry.FIRM, registry.normalized(base["company"])) or not re.fullmatch(registry.CERT, base["certificate"]):
        raise ValueError("注册人或证号不适用。")
    raw = {**base, "source": info}
    verified = dict(raw)
    if base["event"] == "registered" and base["role"] == "注册人":
        header, cells = row.get("header"), row.get("cells")
        if not all(isinstance(x, list) and len(x) == 4 and all(isinstance(v, str) for v in x) for x in (header, cells)):
            raise ValueError("月表行不完整。")
        columns = {"注册人名称": base["company"], "产品名称": base["product"], "注册证编号": base["certificate"]}
        fields = dict(zip(header, cells))
        pos = row.get("rowNumber")
        if (set(fields) != {*columns, "序号"} or any(fields[k] != v for k, v in columns.items())
                or type(pos) is not int or not 1 <= pos <= 9999 or fields["序号"] != str(pos)):
            raise ValueError("所选资料与月表原行不符。")
        raw.update(header=header, cells=cells, rowNumber=pos)
        verified.update(quote=" ｜ ".join(cells), rowNumber=pos)
    elif base["event"] == "cancelled" and base["role"] == "注销公告列名企业":
        excerpt = _text(row.get("excerpt"), 2200)
        events, _ = registry.changes(SimpleNamespace(paragraphs=[excerpt]), info)
        if not any(all(e[k] == v for k, v in base.items()) for e in events):
            raise ValueError("注销正文不能逐项对应主体、产品和证号。")
        raw["excerpt"] = verified["quote"] = excerpt
    else:
        raise ValueError("此类公告需核对原件。")
    return raw, verified


def run_registry_tool(match_result, edition):
    """Accept only the backend lookup result. Never pass a user prompt, key or DSN to Node."""
    _digest(edition)
    if not isinstance(match_result, dict) or match_result.get("activeDigest") != edition:
        raise ValueError("查询结果与资料版本不一致。")
    status = match_result.get("status")
    rows = match_result.get("records")
    if status not in STATUSES or not isinstance(rows, list) or not 1 <= len(rows) <= 8:
        raise ValueError("没有可执行此工具的有限精确命中。")
    raw, expected = zip(*(_record(row) for row in rows))
    if len({(registry.normalized(r["company"]), registry.normalized(r["product"])) for r in raw}) != 1:
        raise ValueError("同一次核对只接受同主体、同产品资料。")
    # The store may conservatively downgrade the status after checking additional history.
    derived = registry.match({"events": list(raw), "review": [], "scope": registry.COVERAGE},
                             raw[0]["company"], raw[0]["product"])["status"]
    if status != "review_original" and (derived != status or match_result.get("conflictingRecords") or match_result.get("reviewSources")):
        raise ValueError("记录之间存在差异，请核对原件。")
    return run_tool_only(TOOL, "registry-tool.mjs", status, edition, registry.COVERAGE, raw, expected)


def run_tool_only(tool, filename, status, edition, scope, raw, expected):
    """Run a fixed, native-dispatched tool and validate its result independently of Node."""
    if (tool, filename) not in {(TOOL, "registry-tool.mjs"), ("read_quality_inspection", "quality-tool.mjs")}:
        raise ValueError("不支持的工具。")
    packet = json.dumps(dict(status=status, edition=edition, records=raw, scope=scope),
                        ensure_ascii=False, separators=(",", ":"))
    if len(packet.encode("utf8")) > LIMIT:
        raise ValueError("本次公告资料超出单次核对范围。")
    home, node = harness_runtime._runtime()
    if not harness_runtime._CAPACITY.acquire(blocking=False):
        raise harness_runtime.HarnessUnavailable("本地资料工具繁忙，请稍后重试。")
    acquired = False
    try:
        acquired = harness_runtime._SLOT.acquire(timeout=1)
        if not acquired:
            raise harness_runtime.HarnessUnavailable("本地资料工具繁忙，请稍后重试。")
        env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "TMP", "TEMP", "SYSTEMDRIVE", "LANG", "LC_ALL")
               if k in os.environ}
        env["HAINAN_HARNESS_HOME"] = str(home.resolve())
        script = harness_runtime.SCRIPTS / filename
        proc = subprocess.run([node, "--max-old-space-size=64", str(script)], input=packet, cwd=script.parent,
                              encoding="utf-8", env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=7, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if proc.returncode or len(proc.stdout) > LIMIT * 2:
            raise ValueError("runtime")
        result = json.loads(proc.stdout)
        run_id = result["runId"]
        verified = dict(ok=True, engine="deepseek-harness", mode="tool-only", modelCalls=0, usedTools=[tool],
                        runtimeVersion=harness_runtime.VERSION, runId=run_id, callId=run_id, edition=edition,
                        scope=scope, status=status, records=list(expected))
        if (UUID(run_id).version != 4 or type(result["modelCalls"]) is not int or result != verified):
            raise ValueError("integrity")
        return verified
    except (OSError, subprocess.SubprocessError, KeyError, TypeError, AttributeError, ValueError):
        raise harness_runtime.HarnessUnavailable("本地 DSH 未完成本次原文核对，可直接打开公告。") from None
    finally:
        if acquired:
            harness_runtime._SLOT.release()
        harness_runtime._CAPACITY.release()
