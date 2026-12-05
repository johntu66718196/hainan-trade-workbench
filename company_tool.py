"""Expose the public company finder as one DeepSeek Harness native tool."""
import json
import os
import subprocess
import sys
from uuid import UUID

import harness_runtime
import research
import model_budget


def _direct_search(key, company):
    from company_profile import lookup as find_sources
    result = find_sources(key, company)
    result["trace"]["engine"] = "direct-public-search"
    return result


def lookup(key, company):

    try:
        home, node = harness_runtime._runtime()
    except harness_runtime.HarnessUnavailable:
        # Standalone installations can still search the same public sources.
        return _direct_search(key, company)

    env = {k: os.environ[k] for k in (
        "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "SYSTEMDRIVE", "LANG", "LC_ALL",
        "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY",
    ) if k in os.environ}
    if isinstance(key, model_budget.MeteredKey):
        env.update(key.child_environment())
    env.update(DEEPSEEK_API_KEY=key, HAINAN_HARNESS_HOME=str(home.resolve()),
               HAINAN_COMPANY_PYTHON=sys.executable)
    # Keep one Node process within the service memory limit. The same read-only
    # discovery path remains available to other visitors while that slot is busy.
    if not harness_runtime._SLOT.acquire(blocking=False):
        return _direct_search(key, company)
    try:
        proc = subprocess.run(
            [node, "--max-old-space-size=64", str(harness_runtime.SCRIPTS / "company-tool.mjs")],
            input=json.dumps({"company": company}, ensure_ascii=False), env=env,
            encoding="utf-8", stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=54, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode == 47 and isinstance(key, model_budget.MeteredKey):
            key.deny()
        if proc.returncode or len(proc.stdout) > 131072:
            raise ValueError("execution")
        receipt = json.loads(proc.stdout)
        run_id = str(UUID(receipt["runId"]))
        if (receipt["engine"] != "deepseek-harness" or receipt["runtimeVersion"] != harness_runtime.VERSION
                or receipt["usedTools"] != ["lookup_public_company"] or receipt["callId"] != run_id):
            raise ValueError("receipt")
        result = receipt["profile"]
        if result["subject"] != "company" or not isinstance(result["sources"], list):
            raise ValueError("profile")
        result["trace"].update(engine=receipt["engine"], usedTools=receipt["usedTools"], runId=run_id)
        return result
    except (OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired):
        raise research.ResearchUnavailable("这次联网查企业没有完成，请稍后再试。") from None
    finally:
        harness_runtime._SLOT.release()


if __name__ == "__main__":
    from company_profile import lookup as find_sources
    payload = json.loads(sys.stdin.buffer.read(2048))
    fields = research.public_input({"subject": "company", "company": payload["company"]})
    key = model_budget.from_worker(os.environ["DEEPSEEK_API_KEY"])
    try:
        result = find_sources(key, fields["company"])
        if getattr(key, "denied", False):
            sys.exit(47)
    except model_budget.QuotaReached:
        sys.exit(47)
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
