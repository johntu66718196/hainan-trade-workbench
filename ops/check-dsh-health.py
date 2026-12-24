"""离线检查关税助手的本机依赖、调度和运行配置。无需参数，输出 JSON。
退出码 0 表示无离线阻断项，1 表示检查发现错误，2 表示参数无效。不会查询账户或生成答复。
"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "harness"
NODE = "node.exe" if os.name == "nt" else "node"
# turn.mjs imports both agent.mjs and tool-only.mjs before dispatch.
NATIVE = ("cordis", "dsh-agent-loop", "dsh-system-prompt", "dsh-tools", "dsh-tool-executor-native")
AGENT = ("dsh-session", "dsh-session-projection", "dsh-agent", "dsh-llm", "dsh-llm-deepseek")
SITE = ("dsh-tool-skill", "dsh-mcp-client", "dsh-tool-ask-user")
WEB = ("dsh-web", "dsh-tool-web")
LIMITS = ("AI_TASKS_PER_5MIN", "AI_TASKS_PER_DAY", "AI_CALLS_PER_5MIN", "AI_CALLS_PER_DAY")
READ_ERRORS = (OSError, ValueError, RecursionError)


def check(state, detail, **fields):
    return dict(state=state, detail=detail, **fields)


def local(path):
    return path.is_absolute() and not str(path).startswith(("//", "\\\\")) and "*" not in str(path)


def runtime_home():
    # Mirror harness_runtime._home and local_runtime.windows_state without importing the service.
    if os.getenv("HAINAN_HARNESS_HOME"):
        return Path(os.environ["HAINAN_HARNESS_HOME"])
    if os.name != "nt":
        return Path("/opt/hainan-trade/harness-runtime")
    base = Path(os.getenv("LOCALAPPDATA", ""))
    if not local(base):
        return None

    def state(name):
        ordinary = base / "HainanTrade" / name
        projected = base / "Packages/OpenAI.Codex_2p2nqsd0c76g0/LocalCache/Local/HainanTrade" / name
        return ordinary if ordinary.exists() or not projected.exists() else projected

    current = state("harness-runtime-v11818")
    return current if (current / "node_modules").is_dir() else state("harness-runtime-v112")


def find_node(home):
    if os.getenv("HAINAN_HARNESS_NODE"):
        return Path(os.environ["HAINAN_HARNESS_NODE"])
    if home and (home / "bin" / NODE).is_file():
        return home / "bin" / NODE
    search = os.getenv("PATH", os.defpath).split(os.pathsep)
    found = shutil.which(NODE, path=os.pathsep.join(p for p in search if local(Path(p))))
    return Path(found) if found else None


def manifest(path):
    if not path.is_file():
        raise FileNotFoundError
    with path.open("rb") as stream:
        data = stream.read(512 * 1024 + 1)
    if len(data) > 512 * 1024:
        raise ValueError
    value = json.loads(data)
    if not isinstance(value, dict):
        raise ValueError
    return value


def requirements():
    package = manifest(SCRIPTS / "package.json")
    lock = manifest(SCRIPTS / "package-lock.json")["packages"]
    pins = {name: package["dependencies"]["@deepseek-ai/" + name]
            for name in (*NATIVE, *AGENT, *SITE, "dsh-skill", *WEB)}
    for name, version in pins.items():
        if not isinstance(version, str) or lock["node_modules/@deepseek-ai/" + name]["version"] != version:
            raise ValueError
    # Compare with the Python receipt verifier, without executing it or reading any settings.
    source = (ROOT / "harness_runtime.py").read_text(encoding="utf-8-sig")
    expected = re.search(r"""^VERSION\s*=\s*["']([^"']+)["']""", source, re.M)
    minimum = re.fullmatch(r">=(\d+)\.(\d+)\.(\d+)", package["engines"]["node"])
    if not minimum or not expected or any(pins[name] != expected[1] for name in
                                         ("dsh-agent-loop", "dsh-tools", "dsh-tool-executor-native")):
        raise ValueError
    return pins, tuple(map(int, minimum.groups()))


def dependencies(home, pins):
    issues = {}
    for name, version in pins.items():
        try:
            package = manifest(home / "node_modules" / "@deepseek-ai" / name / "package.json")
            if package.get("name") != "@deepseek-ai/" + name or package.get("version") != version:
                issues[name] = "mismatch"
        except FileNotFoundError:
            issues[name] = "missing"
        except READ_ERRORS:
            issues[name] = "unreadable"
    if not issues:
        return check("ok", "调度、模型和站点插件清单与锁定版本一致")
    # agent.mjs disables site tools if any gate is absent. If all gates exist it loads dsh-skill.
    required = set(NATIVE + AGENT)
    if not any(issues.get(name) == "missing" for name in SITE):
        required.add("dsh-skill")
    if required.intersection(issues):
        return check("error", "核对 DSH 必需组件和锁定版本", packages=issues)
    return check("warning", "核对站内工具或官方网页插件，部分能力可能不可用", packages=issues)


def invoke(node, args, home=None, data=b""):
    # No NODE_OPTIONS, API keys, proxy settings, metering, RAG, user directory or stdin inheritance.
    env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR") if k in os.environ}
    flags = []
    if home:
        env["HAINAN_HARNESS_HOME"] = str(home)
        modules = home / "node_modules"
        flags = ["--max-old-space-size=64", "--permission"]
        for path in (SCRIPTS, home / "package.json", modules, modules.resolve()):
            if not local(path):
                raise ValueError
            flags.append("--allow-fs-read=" + str(path))
    return subprocess.run([str(node), *flags, *args], cwd=SCRIPTS, input=data, env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def node_check(node, minimum):
    if not node or not local(node) or node.name.lower() != NODE or not node.is_file():
        return check("error", "未找到本机 Node，请核对 HAINAN_HARNESS_NODE 绝对路径和 PATH", code="node_path")
    try:
        proc = invoke(node, ["--version"])
        match = re.fullmatch(rb"v(\d{1,3})\.(\d{1,3})\.(\d{1,3})", proc.stdout.strip())
        if proc.returncode or not match:
            raise ValueError
        if minimum is None:
            return check("skipped", "Node 可启动，版本要求未能核实")
        if tuple(map(int, match.groups())) < minimum:
            return check("error", "Node 版本低于 harness/package.json 要求", code="node_version")
    except subprocess.TimeoutExpired:
        return check("error", "Node 版本检查超时", code="timeout")
    except READ_ERRORS:
        return check("error", "Node 未能启动或未返回标准版本号", code="node_start")
    return check("ok", "Node 可启动且达到版本要求")


def probe(node, home, version, *, dispatch):
    args = ["turn.mjs", "dispatch"] if dispatch else ["agent.mjs", "--health"]
    data = b'{"scene":"journey","kind":"local"}' if dispatch else b""
    try:
        files = ("agent.mjs", "site-plugins.mjs", "web-official.mjs")
        if dispatch:
            files += ("turn.mjs", "tool-only.mjs")
        missing = [name for name in files if not (SCRIPTS / name).is_file()]
        if missing:
            return check("error", "缺少本机运行脚本", code="scripts_missing", files=missing)
        proc = invoke(node, args, home, data)
        if proc.returncode:
            return check("error", "离线调度未完成" if dispatch else "DSH 依赖未能加载", code="process_failed")
        if len(proc.stdout) > 1600:
            raise ValueError
        row = json.loads(proc.stdout)
        if not isinstance(row, dict):
            raise ValueError
        if not dispatch:
            if row.get("loaded") is not True or row != {"loaded": True, "version": version}:
                raise ValueError
            return check("ok", "DSH 核心模块已加载")
        if (row.get("ok") is not True or row.get("engine") != "deepseek-harness"
                or row.get("runtimeVersion") != version or row.get("mode") != "tool-only"
                or type(row.get("modelCalls")) is not int or row["modelCalls"] != 0
                or row.get("usedTools") != ["route_tariff_turn"] or row.get("scene") != "journey"
                or row.get("action") != "local" or row.get("capability") != "browser-only"
                or not isinstance(row.get("runId"), str) or str(UUID(row["runId"])) != row.get("callId")):
            raise ValueError
        return check("ok", "虚构本地请求的调度回执有效", modelCalls=0)
    except subprocess.TimeoutExpired:
        return check("error", "本机离线探针超时", code="timeout")
    except OSError:
        return check("error", "本机离线探针未能启动", code="start_failed")
    except (ValueError, RecursionError):
        return check("error", "本机回执格式或版本不符", code="invalid_receipt")


def credentials():
    if os.getenv("DEEPSEEK_API_KEY", "").strip():
        return check("ok", "环境变量已设置，未验证凭据")
    for directory in (ROOT, ROOT.parent):
        candidate = directory / "deepseek_key.txt"
        if not candidate.is_file():
            continue
        if candidate.stat().st_size:
            return check("warning", "只检测到候选凭据文件，未读取内容或验证凭据")
        break
    return check("error", "缺少模型凭据，核对服务进程 DEEPSEEK_API_KEY 或备用文件")


def configuration():
    try:
        key = credentials()
    except OSError:
        key = check("warning", "无法检查备用凭据文件的元数据")
    model = os.getenv("DEEPSEEK_MODEL", "deepseek-flash")
    invalid = not model or any(c.isspace() or not c.isprintable() for c in model)
    limits = {}
    for name in LIMITS:
        try:
            value = int(os.getenv(name, "1"))
            if value <= 0:
                limits[name] = "disabled" if value == 0 else "invalid"
        except ValueError:
            limits[name] = "invalid"
    return {
        "credentials": key,
        "model": check("error", "核对 DEEPSEEK_MODEL 的空值或空白字符") if invalid else
                 check("ok", "模型名格式初检通过，未向服务商验证"),
        "limits": check("error", "调用额度配置无效或设为零", variables=limits) if limits else
                  check("ok", "调用额度配置有效，未读取用量"),
    }


def diagnose():
    layers = configuration()
    pins = minimum = None
    try:
        pins, minimum = requirements()
        layers["contract"] = check("ok", "仓库清单、锁定版本和回执版本一致")
    except (*READ_ERRORS, KeyError, TypeError):
        layers["contract"] = check("error", "检查 harness 清单、锁文件与 Python 回执版本")
    try:
        home = runtime_home()
        if not home or not local(home) or not (home / "node_modules").is_dir():
            raise ValueError
        home = home.resolve()
        if not local(home):
            raise ValueError
        layers["runtime"] = check("ok", "已定位本机运行目录")
    except (OSError, ValueError, RuntimeError):
        home = None
        layers["runtime"] = check("error", "核对 HAINAN_HARNESS_HOME 本机绝对路径及 node_modules")
    try:
        node = find_node(home)
        layers["node"] = node_check(node, minimum)
    except READ_ERRORS:
        layers["node"] = check("error", "无法定位本机 Node")
    skipped = check("skipped", "前置检查未通过")
    layers["dependencies"] = dependencies(home, pins) if home and pins else skipped
    issues = layers["dependencies"].get("packages", {})
    ready = home and pins and layers["node"]["state"] == "ok"
    layers["load"] = layers["dispatch"] = skipped
    if ready and not issues.keys() & set(NATIVE + AGENT):
        layers["load"] = probe(node, home, pins["dsh-agent-loop"], dispatch=False)
    if ready and not issues.keys() & set(NATIVE):
        layers["dispatch"] = probe(node, home, pins["dsh-agent-loop"], dispatch=True)
    return {"scope": "offline", "ok": all(row["state"] != "error" for row in layers.values()),
            "providerStatus": "not_checked", "generated": False, "layers": layers}


def main():
    if len(sys.argv) != 1:
        print(__doc__)
        return 0 if sys.argv[1:] in (["--help"], ["-h"]) else 2
    try:
        report = diagnose()
    except Exception:
        # The CLI is a redaction boundary. Never forward exception text or local paths.
        report = {"scope": "offline", "ok": False, "providerStatus": "not_checked", "generated": False,
                  "layers": {"diagnostic": check("error", "诊断未完成，无法确认运行状态")}}
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
