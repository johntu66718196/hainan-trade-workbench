"""离线核对候选源码。可另比对原发布工作树及冻结提交，不构建、不联网、不读 Git 索引。"""
import argparse
import ast
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
ENTRIES = {"index.html": "voyage.js", "desk.html": "app.js",
           "routes.html": "route-handoff.js", "compare.html": "compare.js",
           "shipping.html": "shipping.js", "opportunities.html": "opportunities.js"}
COMPANION = ("companion-context.js", "companion-window.js", "companion-actions.js",
             "companion-interaction.js", "tariff-companion.js")
# 固定本机候选的原始字节。校验只说明技术一致性，不代表取得公开展示许可。
COAST = "shipping-coast.json"
COAST_SHA256 = "91ffbef199c3b9825ea507ea00525167937766b95ac07b5187b38ac3b5fbf33b"
GLOBE_FILES = {COAST, "shipping-globe.js", "shipping.html"}
PUBLIC_JSON = {COAST, "assistant-site-index.json", "classroom-curriculum.json", "industry-cases.json",
               "leads-snapshot.json", "opportunity-water.json", "opportunity-cases.json",
               "public-company-notices.json", "policy-index.json", "policy-industry.json", "policy-levy.json"}
# 影片按场景拼文件名，不能只检查 HTML 内的静态链接。
SCENES = {name + ".webp" for name in "arcade ascent cargo city earth launch port shore opening-cargo-atlas".split()}
PUBLIC_TYPES = {".html", ".js", ".css", ".json", ".svg", ".webp", ".jpg", ".mp4", ".mp3", ".m4a"}
PUBLIC_PDFS = {"filing-20251117.pdf": "cbcfaecc6f159f41a69360fa610cc2c56d8d91c7a0318c48f5cba6f783a6776b"}
BINARY = {".jpg", ".webp", ".mp4", ".mp3", ".m4a", ".gz", ".pdf"}
PAGES = {"ops/check-release.py", "ops/build-github-pages.py", "ops/github-pages-mode.js", ".github/workflows/pages.yml"}
POLICY_PUBLIC = {"policy-cases.js", "policy-guide.js", "policy-guide.css", "policy-companion.js"}
POLICY_PRIVATE = {"policy_case_context.py", "policy_case_context.json"}
# Git 组装器在 STATIC 之外追加的输入和关键服务依赖。历史控制文件留给正式组装器校验。
BACKEND = {
    "server.py", "lead_service.py", "hainan_agent.py", "harness_runtime.py", "owner_studio.py",
    "business_policy_tools.py", "harness/turn.mjs", "harness/author.mjs", "harness/procurement.mjs",
    "harness/package.json", "harness/package-lock.json", "ops/policy-mcp.py", "ops/policy-rag-runtime.conf",
    "ops/sync-business-catalog.py", "ops/import-policy-library.py", "ops/refresh_public_lists.py",
    "opportunity-route-examples.json", "opportunity-sourcing.json", "draft_references.json",
    "policy_sources.json", "official_catalog_index.json.gz", "trade_sources/tariff-annotations-2026.json",
    "trade_sources/tariff-rates-2026.json.gz", "trade_sources/licence-export-2026.pdf",
    "trade_sources/licence-import-2026.pdf",
} | POLICY_PRIVATE
DOCS = {"README.md", "版本索引.md"}
LOCAL_REF = re.compile(
    r"""["'(\x60](?:\./)?([\w-][\w.-]*\.(?:html|js|css|json|svg|webp|jpg|png|mp4|mp3|m4a|woff2?|pdf))(?=[?#"')\x60])"""
)


def literal(tree, key):
    values = [node.value for node in tree.body if isinstance(node, ast.Assign)
              and any(getattr(t, "id", None) == key for t in node.targets)]
    if len(values) != 1:
        raise ValueError(f"{key} 必须有一个顶层字面量定义")
    return ast.literal_eval(values[0])


def normalized(name, data):
    # 历史 Git 对象同时有 LF 和 CRLF。只在文本比较时忽略换行差异。
    return data if name == COAST or Path(name).suffix in BINARY else data.replace(b"\r\n", b"\n")


def read_file(root, name):
    path = root / name
    if path.is_symlink() or not path.resolve().is_relative_to(root) or not path.is_file():
        raise ValueError(f"{name} 缺失或不是仓库内的普通文件")
    if not path.stat().st_size:
        raise ValueError(f"{name} 是空文件")
    return normalized(name, path.read_bytes())


def read_source(root):
    files = {"server.py": read_file(root, "server.py")}
    tree = ast.parse(files["server.py"].decode("utf-8-sig"), "server.py")
    assets = literal(tree, "STATIC")
    if not isinstance(assets, set) or not all(isinstance(name, str) for name in assets):
        raise ValueError("server.py STATIC 应为文件名集合")
    private = assets & POLICY_PRIVATE
    if private:
        raise ValueError("STATIC/Pages 不得公开后端政策上下文文件 " + "、".join(sorted(private)))
    for name in sorted(assets):
        if (not re.fullmatch(r"[A-Za-z0-9][\w.-]*", name)
                or (Path(name).suffix not in PUBLIC_TYPES and name not in PUBLIC_PDFS)
                or (name.endswith(".json") and name not in PUBLIC_JSON) or name == "pages-mode.js"):
            raise ValueError(f"STATIC 含未经核对的公开路径或类型 {name!r}")
    frontend = {p.name for p in root.iterdir() if p.suffix in {".js", ".css", ".html"}}
    if frontend - assets:
        raise ValueError("根目录前端文件未列入 STATIC " + "、".join(sorted(frontend - assets)))
    names = assets | BACKEND | PAGES | DOCS
    names.update(p.name for p in root.glob("*.py") if not p.name.startswith("test_"))
    names.update("harness/" + p.name for p in (root / "harness").glob("*.mjs"))
    for name in sorted(names - files.keys()):
        files[name] = read_file(root, name)
        if name == COAST and hashlib.sha256(files[name]).hexdigest() != COAST_SHA256:
            raise ValueError(f"{name} SHA-256 与核定的海岸线不一致")
        if name in PUBLIC_PDFS and hashlib.sha256(files[name]).hexdigest() != PUBLIC_PDFS[name]:
            raise ValueError(f"{name} SHA-256 与已核实的官方原件不一致")
    return files, tree, assets


class Entry(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.releases = []
        self.urls = []

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)
        if tag == "html":
            self.releases.extend(v for k, v in attrs if k == "data-release")
        for key, url in attrs:
            if url and (key in ("src", "poster") or key == "href" and tag in ("link", "a")):
                self.urls.append((tag, url))


def verify_globe(files, assets, version):
    missing = (GLOBE_FILES - assets) | (GLOBE_FILES - files.keys())
    if missing:
        raise ValueError("航运地球缺少资源 " + "、".join(sorted(missing)))
    digest = hashlib.sha256(files[COAST])
    if digest.hexdigest() != COAST_SHA256:
        raise ValueError(f"{COAST} SHA-256 与核定的海岸线不一致")
    script = normalized("shipping-globe.js", files["shipping-globe.js"])
    page = Entry()
    page.feed(files["shipping.html"].decode("utf-8-sig"))
    page.close()
    scripts = [url for tag, url in page.urls if tag == "script"
               and urlsplit(url).path.rsplit("/", 1)[-1] == "shipping-globe.js"]
    if scripts != [f"shipping-globe.js?v={version}&rev={hashlib.sha256(script).hexdigest()[:12]}"]:
        raise ValueError("shipping.html 应只引用一次 shipping-globe.js，v 和 rev 须匹配版本与脚本摘要")

    # 只接受当前加载器的字面量 URL 和同一次 fetch 的选项，避免注释或其他请求掩盖缺项。
    source = re.sub(r"/\*.*?\*/", "", script.decode("utf-8-sig"), flags=re.S)
    requests = re.findall(
        r"""(?m)^[ \t]*const\s+res\s*=\s*await\s+fetch\(\s*(['"])(shipping-coast\.json[^'"]*)\1"""
        r"""\s*,\s*\{([^{}]*)\}\s*\)""", source)
    if len(requests) != 1 or requests[0][1] != f"{COAST}?rev={COAST_SHA256[:12]}":
        raise ValueError(f"shipping-globe.js 必须加载 {COAST} 且 rev 须匹配底图摘要")
    options = re.sub(r"//[^\n]*", "", requests[0][2])
    integrity = re.findall(r"""(?:^|,)\s*integrity\s*:\s*(['"])([^'"]*)\1\s*(?=,|$)""", options)
    expected = "sha256-" + base64.b64encode(digest.digest()).decode("ascii")
    if [value for _, value in integrity] != [expected] or options.count("integrity") != 1:
        raise ValueError(f"shipping-globe.js 对 {COAST} 的 integrity (SRI) 缺失或与底图不符")


def check_entry(name, html, version, assets, errors, notes):
    page = Entry()
    page.feed(html)
    page.close()
    if page.tags.count("head") != 1 or page.tags.count("body") != 1:
        errors.append(f"{name} 缺少唯一的 head/body，Pages 无法可靠注入适配器")
    if not page.releases and name == "compare.html":
        notes.append("compare.html 缺 data-release，页面版本只能从资源参数核对")
    elif page.releases != [version]:
        errors.append(f"{name} data-release={page.releases!r}，预期 {version}")
    for label in re.findall(r"工作台\s+[Vv]([\d.]+)", html):
        if label != version:
            errors.append(f"{name} 可见版本 {label} 与 {version} 不符")
    includes = []
    for tag, url in page.urls:
        ref = urlsplit(url)
        if tag == "a" and (ref.scheme or ref.netloc):
            continue
        path = ref.path.removeprefix("./")
        if not path and tag == "a":
            continue
        if ref.scheme or ref.netloc or path not in assets:
            errors.append(f"{name} 引用 STATIC 之外的资源 {path!r}")
            continue
        query = parse_qs(ref.query, keep_blank_values=True)
        if tag in ("script", "link") and path.endswith((".js", ".css")):
            includes.append(path)
        elif "v" not in query:
            continue
        if query.get("v") != [version]:
            errors.append(f"{name} {path} 的 v={query.get('v')!r}，预期 {version}")
    for dep in (*COMPANION, "tariff-companion.css", ENTRIES[name]):
        if includes.count(dep) != 1:
            errors.append(f"{name} 应加载一次 {dep}，实际 {includes.count(dep)} 次")
    if [item for item in includes if item in COMPANION] != list(COMPANION):
        errors.append(f"{name} 助手脚本缺失、重复或顺序异常")
    return len(includes)


def check_modules(files, errors):
    # 与组装器一样遍历条件导入。可选第三方包不属于本仓库分发文件。
    external = {"tokenizers", "psycopg2", "pymupdf", "fitz", "onnxruntime", "numpy", "bs4"}
    for name, data in files.items():
        if not name.endswith((".py", ".mjs")):
            continue
        source = data.decode("utf-8-sig")
        for script in sorted(set(re.findall(r"""["'](?:\./)?([\w-]+\.mjs)["']""", source))):
            if "harness/" + script not in files:
                errors.append(f"{name} 引用缺失的 harness/{script}")
        if name.endswith(".py"):
            imports = set()
            for node in ast.walk(ast.parse(source, name)):
                if isinstance(node, ast.Import):
                    imports.update(alias.name.split(".")[0] for alias in node.names)
                elif isinstance(node, ast.ImportFrom) and node.module:
                    imports.add(node.module.split(".")[0])
            for module in sorted(imports - external - sys.stdlib_module_names):
                if module + ".py" not in files:
                    errors.append(f"{name} 缺少 {module}.py 或需核对新增外部依赖")


def check_policy_context(files, errors):
    try:
        context = json.loads(files["policy_case_context.json"].decode("utf-8-sig"))
    except (KeyError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        errors.append(f"policy_case_context.json 无法读取：{type(exc).__name__}")
        return
    if not isinstance(context, dict):
        errors.append("policy_case_context.json 顶层应为对象")
        return
    if context.get("schema") != 1 or not isinstance(context.get("cases"), list) or len(context["cases"]) != 15:
        errors.append("policy_case_context.json 版本或题数不匹配")
    expected_source = hashlib.sha256(files["policy-cases.js"]).hexdigest()
    if context.get("sourceSha256") != expected_source:
        errors.append("policy_case_context.json 与 policy-cases.js 不匹配，需重新导出，避免读取缓存背景落后于页面")
    data = dict(context)
    checksum = data.pop("contentSha256", None)
    actual_checksum = hashlib.sha256(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()
    if checksum != actual_checksum:
        errors.append("policy_case_context.json 内容摘要不匹配")


def inspect_source(files, tree, assets, version):
    errors, notes = [], []
    try:
        verify_globe(files, assets, version)
    except ValueError as exc:
        errors.append(str(exc))
    server = literal(tree, "VERSION")
    if server != version:
        errors.append(f"server.py VERSION={server}，预期 {version}")
    builder = ast.parse(files["ops/build-github-pages.py"].decode("utf-8-sig"), "ops/build-github-pages.py")
    strings = {n.value for n in ast.walk(builder) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
    for key in ("server.py", "STATIC", "ops/github-pages-mode.js", "pages-mode.js", "pages-leads.json"):
        if key not in strings:
            errors.append(f"Pages 构建器缺少 {key}，需核对分发规则")
    types = literal(builder, "PUBLIC_TYPES")
    if literal(builder, "PUBLIC_PDFS") != PUBLIC_PDFS:
        errors.append("Pages 的公开 PDF 文件名或 SHA-256 未经核对")
    if not isinstance(types, set) or not types <= PUBLIC_TYPES:
        errors.append("Pages PUBLIC_TYPES 超出公开类型范围")
    else:
        for name in sorted(assets):
            if Path(name).suffix not in types and name not in PUBLIC_PDFS:
                errors.append(f"Pages PUBLIC_TYPES 不支持 {name}")
    try:
        first = json.loads(files["public-company-notices.json"])["filing"][0]
        if (first["sha256"] != PUBLIC_PDFS["filing-20251117.pdf"] or first["published"] != "2025-11-17"
                or not isinstance(first["records"], list) or len(first["records"]) != 25):
            errors.append("首批转备案名单与 filing-20251117.pdf 不一致")
    except (KeyError, TypeError, IndexError, ValueError):
        errors.append("public-company-notices.json 缺少可核对的首批转备案名单")
    media = literal(tree, "OPENING_MEDIA")
    if not isinstance(media, dict):
        raise ValueError("OPENING_MEDIA 应为文件与媒体类型的对应表")
    required = PUBLIC_JSON | set(PUBLIC_PDFS) | POLICY_PUBLIC | SCENES | set(ENTRIES) | set(media)
    for name in sorted(required - assets):
        errors.append(f"STATIC 漏列 {name}")
    leaked = assets & POLICY_PRIVATE
    if leaked:
        errors.append("STATIC/Pages 误含后端政策上下文文件 " + "、".join(sorted(leaked)))
    if {n for n in assets if n.endswith(".html")} != set(ENTRIES):
        errors.append("STATIC 的 HTML 与发布入口清单不一致")
    counts, referenced = {}, set()
    for name in sorted(assets):
        if not name.endswith((".html", ".js", ".css")):
            continue
        source = files[name].decode("utf-8-sig")
        if name in ENTRIES:
            counts[name] = check_entry(name, source, version, assets, errors, notes)
        refs = set(LOCAL_REF.findall(source))
        referenced.update(refs)
        for dep in sorted(refs - assets):
            errors.append(f"{name} 引用 {dep}，未列入 STATIC")
    for name in sorted(assets - referenced):
        if name.endswith((".js", ".css")):
            errors.append(f"STATIC 中的 {name} 未找到加载位置，需核对是否漏接")
    check_policy_context(files, errors)
    check_modules(files, errors)
    rates = files.get("freight-rates-data.js", b"").decode("utf-8-sig")
    if re.search(r'"demo":\s*true', rates):
        errors.append("freight-rates-data.js 是虚构运价，发布前请用真实填报表重新导入，或运行 --empty 清空")
    readme = files["README.md"].decode("utf-8-sig")
    labels = re.findall(r"^(?:## 当前源码|当前版本为)\s*[Vv]([\d.]+)", readme, re.M)
    if not labels or set(labels) != {version}:
        errors.append(f"README.md 当前版本声明 {labels} 与 {version} 不一致")
    index = files["版本索引.md"].decode("utf-8-sig")
    latest = re.search(r"^## [Vv]([\d.]+)", index, re.M)
    if not latest or latest[1] != version:
        errors.append(f"版本索引.md 首个版本应为 {version}")
    return errors, notes, counts


def git(root, *args, data=b""):
    env = {**os.environ, "GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": "", "GIT_NO_REPLACE_OBJECTS": "1"}
    return subprocess.run(["git", "--no-optional-locks", "-C", str(root), *args], input=data,
                          capture_output=True, check=True, timeout=30, env=env).stdout


def release_tree(root, version):
    records = git(root, "worktree", "list", "--porcelain", "-z").decode().split("\0\0")
    for record in records:
        fields = record.split("\0")
        if f"branch refs/heads/release/v{version}" in fields:
            path = Path(fields[0].removeprefix("worktree ")).resolve()
            if path == root or not (path / ".git").is_file():
                raise ValueError("原发布工作树不可用或与本目录相同")
            return path
    raise ValueError(f"未找到本地 release/v{version} 工作树")


def differences(candidate, target):
    missing = candidate.keys() - target.keys()
    extra = target.keys() - candidate.keys()
    changed = {n for n in candidate.keys() & target.keys() if candidate[n] != target[n]}
    detail = "；".join(label + " " + "、".join(sorted(names)) for label, names in
                      (("缺少", missing), ("多出", extra), ("内容不同", changed)) if names)
    return len(missing) + len(extra) + len(changed), detail


def committed_files(root, head, names):
    # 只取候选清单中普通文件的对象。按对象批量读取，避开工作区过滤器和暂存区。
    tree = git(root, "ls-tree", "-rz", head)
    blobs = {}
    for row in tree.split(b"\0"):
        if row:
            meta, path = row.split(b"\t", 1)
            mode, kind, oid = meta.split()
            name = path.decode("utf-8")
            if name in names and mode in (b"100644", b"100755") and kind == b"blob":
                blobs[name] = oid
    results = io.BytesIO(git(root, "cat-file", "--batch", data=b"".join(oid + b"\n" for oid in blobs.values())))
    files = {}
    for name, oid in blobs.items():
        header = results.readline().split()
        if len(header) != 3 or header[:2] != [oid, b"blob"]:
            raise ValueError(f"无法核对提交对象 {name}")
        data = results.read(int(header[2]))
        if results.read(1) != b"\n":
            raise ValueError(f"提交对象读取不完整 {name}")
        files[name] = normalized(name, data)
    return files


def check_frozen(root, files, version):
    head = git(root, "rev-parse", "--verify", "HEAD^{commit}").decode().strip()
    tag = "refs/tags/v" + version
    errors = []
    if not git(root, "tag", "--list", "v" + version).strip():
        errors.append(f"本地缺少 v{version} 标签")
    elif git(root, "rev-parse", "--verify", tag + "^{commit}").decode().strip() != head:
        errors.append(f"本地 v{version} 标签未指向 HEAD {head[:12]}")
    committed = committed_files(root, head, files)
    count, detail = differences(files, committed)
    if count:
        errors.append(f"HEAD {head[:12]} 未覆盖 {count} 个候选输入，{detail}")
    if "server.py" in committed:
        actual = literal(ast.parse(committed["server.py"].decode("utf-8-sig")), "VERSION")
        if actual != version:
            errors.append(f"HEAD {head[:12]} 的 server.py 仍为 {actual}，预期 {version}")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True, help="目标正式版本，例如 1.18.38")
    parser.add_argument("--compare-release", action="store_true", help="对比同版本 release/v... 的原工作树")
    parser.add_argument("--frozen", action="store_true", help="再核对本地 HEAD 和标签，指定对比时核对原发布树的 HEAD")
    args = parser.parse_args()
    version = args.version.removeprefix("v")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("只接受三段数字版本号，可带 v 前缀")
    files, tree, assets = read_source(ROOT)
    errors, notes, counts = inspect_source(files, tree, assets, version)
    print(f"候选 v{version}，{len(files)} 个源码及分发输入，STATIC {len(assets)} 项")
    print("脚本与样式引用", "、".join(f"{name} {count}" for name, count in counts.items()))
    target = ROOT
    if args.compare_release:
        target = release_tree(ROOT, version)
        other, _, _ = read_source(target)
        count, detail = differences(files, other)
        print(f"原发布树 release/v{version} 与当前候选差异 {count} 个文件")
        if count:
            errors.append("原发布树" + detail)
    if args.frozen:
        errors.extend(check_frozen(target, files, version))
    else:
        notes.append("未检查本地 HEAD 和标签，冻结前请加 --frozen")
    for note in notes:
        print("提示", note)
    for error in errors:
        print("未通过", error)
    print("本地检查未通过" if errors else "所选本地检查通过", "（未核验归档、发布包或线上环境，不代表公开展示许可）")
    return int(bool(errors))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, SyntaxError, ValueError, subprocess.SubprocessError) as exc:
        raise SystemExit(f"检查中止 {exc}") from exc
