"""只读检查本地静态成品目录。不启服务、不发送请求、不运行待验包里的代码。"""
import argparse
import ast
import importlib.util
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

spec = importlib.util.spec_from_file_location("release", Path(__file__).with_name("check-release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
ROOT = release.ROOT
PAGES_FILES = {"pages-mode.js", "pages-leads.json", ".nojekyll"}
QUOTE = ("export-quote.js", "export-quote-store.js", "export-quote-assistant.js", "export-quote-context.js")
QUOTE_ENTRIES = {"index.html": QUOTE, "routes.html": (*QUOTE, "export-quote-view.js", "export-quote.css")}
CSS_URL = re.compile(r"""(?:url\(\s*|@import\s+)["']?([^"'\s)]+)""", re.I)
JS_URL = re.compile(
    r"""(?:\b(?:fetch|import|(?P<constructor>new\s+URL)|location\.(?:assign|replace))\s*\(\s*"""
    r"""|\.(?:href|src|poster)\s*=\s*|(?:import|export)\s+(?:[^;\r\n]*?\bfrom\s*)?)"""
    r"""["'\x60](?P<url>[^"'\x60\s]+)["'\x60]"""
)


def public_manifest():
    tree = ast.parse(release.read_file(ROOT, "server.py").decode("utf-8-sig"))
    names, version = release.literal(tree, "STATIC"), release.literal(tree, "VERSION")
    if not isinstance(names, set) or not isinstance(version, str):
        raise ValueError("server.py 的 STATIC 或 VERSION 格式异常")
    for name in names:
        if (not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][\w.-]*", name)
                or Path(name).suffix not in release.PUBLIC_TYPES or name in PAGES_FILES
                or (name.endswith(".json") and name not in release.PUBLIC_JSON)):
            raise ValueError("STATIC 有未经核对的公开路径，请先运行 check-release.py")
    return names, version


def pages_original(name, html, style, errors):
    # 构建器只在 head 和 body 开头各插入一次内容。其余部分应与本次源码相同，包括内联代码。
    adapter = '<script src="pages-mode.js"></script>'
    html, count = re.subn(r"(<head\b[^>]*>)" + re.escape(adapter + style), r"\1", html)
    if count != 1 or html.count("pages-mode.js"):
        errors.append(f"{name} 缺少唯一且最先加载的 Pages 适配器或配套样式")
    html, count = re.subn(r'(<body\b[^>]*>)<aside id="pages-mode"[^>]*>.*?</aside>', r"\1", html, flags=re.S)
    if count != 1:
        errors.append(f"{name} Pages 站点提示缺失或位置异常")
    return html


def local_target(url, base, names, version):
    """用虚拟的挂载路径解析引用。绝不把 URL 当成本机文件路径来打开。"""
    if not url or url.startswith(("#", "data:")):
        return
    ref = urlsplit(url)
    path = unquote(ref.path, errors="strict")
    if ref.scheme or ref.netloc or path.startswith("//") or "\\" in path:
        return "依赖站点以外的资源"
    target = urljoin(base, path)
    if not target.startswith(base):
        return f"路径越出挂载目录 {base}"
    relative = target[len(base):]
    if relative.startswith("api/"):
        return
    if relative and relative not in names:
        return f"找不到 {relative}"
    query = parse_qs(ref.query, keep_blank_values=True)
    if "v" in query and query["v"] != [version]:
        return f"资源版本与 {version} 不一致"


def js_references(text):
    # new URL('leads', api) 是接口路由。构造 URL 时只核对明确带后缀的本地文件。
    for match in JS_URL.finditer(text):
        url = match["url"]
        if match["constructor"] and not Path(urlsplit(url).path).suffix:
            continue
        yield url
    yield from release.LOCAL_REF.findall(text)


class AssetEntry(release.Entry):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.sheets = []
        self.styles = []

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        fields = dict(attrs)
        if fields.get("style"):
            self.styles.append(fields["style"])
        if tag == "script" and fields.get("src"):
            self.scripts.append(urlsplit(fields["src"]).path.removeprefix("./"))
        if tag == "link" and "stylesheet" in (fields.get("rel") or "").lower().split() and fields.get("href"):
            self.sheets.append(urlsplit(fields["href"]).path.removeprefix("./"))


def references(name, text, errors):
    if name.endswith(".html"):
        entry = AssetEntry()
        entry.feed(text)
        entry.close()
        if "base" in entry.tags:
            raise ValueError(f"{name} 出现 base 标签，需先核对相对路径的解析起点")
        for path in entry.scripts:
            if not path.endswith(".js"):
                errors.append(f"{name} 脚本标签引用了非 JS 文件 {path}")
        for path in entry.sheets:
            if not path.endswith(".css"):
                errors.append(f"{name} 样式表引用了非 CSS 文件 {path}")
        for dep in QUOTE_ENTRIES.get(name, ()):
            loaded = entry.sheets if dep.endswith(".css") else entry.scripts
            if loaded.count(dep) != 1:
                errors.append(f"{name} 应加载一次 {dep}，实际 {loaded.count(dep)} 次")
        for tag, url in entry.urls:
            if tag != "a" or not urlsplit(url).scheme:
                yield url
        for inline in entry.styles + re.findall(r"<style\b[^>]*>(.*?)</style>", text, re.S | re.I):
            yield from CSS_URL.findall(inline)
        for inline in re.findall(r"<script\b[^>]*>(.*?)</script>", text, re.S | re.I):
            yield from js_references(inline)
    elif name.endswith(".css"):
        yield from CSS_URL.findall(re.sub(r"/\*.*?\*/", "", text, flags=re.S))
    elif name.endswith(".js"):
        yield from js_references(text)


def inspect(folder, mode, base, wanted=None):
    assets, version = public_manifest()
    errors, counts = [], {}
    if wanted and wanted.removeprefix("v") != version:
        errors.append(f"目标版本 {wanted} 与 server.py 的 {version} 不一致")
    entries = {p.name: p for p in folder.iterdir()}
    if mode == "auto":
        mode = "pages" if entries.keys() & PAGES_FILES else "local"
    expected = assets | (PAGES_FILES if mode == "pages" else set())
    # 按真实文件名比较，避免 Windows 大小写不敏感掩盖部署到 Linux 后的 404。
    missing = expected - entries.keys()
    extra = entries.keys() - expected
    if missing:
        errors.append("成品缺少 " + "、".join(sorted(missing)))
    if extra:
        errors.append("公开目录多出未授权条目 " + "、".join(sorted(extra)))
    if {p for p in assets if p.endswith(".html")} != set(release.ENTRIES):
        errors.append("STATIC 与四入口不一致")
    sources = {p.name for p in ROOT.iterdir() if p.suffix in {".js", ".css", ".html"}}
    if sources - assets:
        errors.append("前端文件未进入 STATIC " + "、".join(sorted(sources - assets)))

    if mode == "pages":
        builder = ast.parse(release.read_file(ROOT, "ops/build-github-pages.py").decode("utf-8-sig"))
        style = release.literal(builder, "STYLE")
    available = expected & entries.keys()
    for name in sorted(available):
        if name == ".nojekyll":
            if entries[name].is_symlink() or not entries[name].is_file():
                errors.append(".nojekyll 应为普通文件")
            continue
        try:
            data = release.read_file(folder, name)
            if name == "pages-leads.json":
                snapshot = json.loads(data)
                if not isinstance(snapshot, dict) or snapshot.get("ok") is not True or not isinstance(snapshot.get("leads"), list):
                    errors.append("pages-leads.json 缺少成功标记或采购列表")
                continue
            origin = "ops/github-pages-mode.js" if name == "pages-mode.js" else name
            source = release.read_file(ROOT, origin)
            if name.endswith((".html", ".js", ".css")):
                text = data.decode("utf-8-sig")
                for url in sorted(set(references(name, text, errors))):
                    issue = local_target(url, base, available, version)
                    if issue:
                        errors.append(f"{name} → {urlsplit(url).path} {issue}")
                if name in release.ENTRIES:
                    if mode == "pages":
                        text = pages_original(name, text, style, errors)
                    # 成品四入口都已补齐版本标记，源码工具中旧 compare 页的提示也应拦住。
                    notes = []
                    counts[name] = release.check_entry(name, text, version, assets, errors, notes)
                    errors.extend(notes)
                    data = text.encode("utf-8")
                    source = source.removeprefix(b"\xef\xbb\xbf")
            if data != source:
                errors.append(f"{name} 成品内容与当前源码不一致")
        except (OSError, ValueError) as exc:
            errors.append(f"{name} 无法核对，{exc}")
    return mode, version, len(available), counts, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="仅包含公开文件的本机成品目录")
    parser.add_argument("--mode", choices=("auto", "local", "pages"), default="auto",
                        help="local 只含 STATIC，pages 另含 Pages 适配器、采购快照及 .nojekyll")
    parser.add_argument("--base-path", default="/hainan-trade/", help="虚拟挂载目录，如 / 或 /demo/trade/")
    parser.add_argument("--version", help="额外核对目标版本，默认跟随 server.py")
    args = parser.parse_args()
    base = args.base_path.rstrip("/") + "/"
    if not re.fullmatch(r"/(?:[\w.-]+/)*", base) or {"..", "."} & set(base.split("/")):
        parser.error("--base-path 应为站内绝对目录")
    if str(args.directory).startswith(("//", "\\\\")) or args.directory.is_symlink() or not args.directory.is_dir():
        parser.error("请指定本机普通目录")
    mode, version, count, entries, errors = inspect(args.directory.resolve(), args.mode, base, args.version)
    print(f"{mode} · {base} · v{version} · 匹配文件名 {count} 项")
    print("脚本及样式引用", "、".join(f"{name} {total}" for name, total in entries.items()))
    for error in errors:
        print("未通过", error)
    print("静态成品检查未通过" if errors else "静态成品检查通过")
    return int(bool(errors))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, SyntaxError, ValueError) as exc:
        raise SystemExit(f"检查中止 {exc}") from exc
