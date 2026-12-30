"""默认用内存文件和 Git 对象。单独加 --preview 时校验隔离浏览器读取的本机静态资源。"""
import ast
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location("release", Path(__file__).with_name("check-release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

VERSION = "9.8.7"
OLD = "9.8.6"


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.assets = set(release.ENTRIES) | set(release.ENTRIES.values()) | set(release.COMPANION)
        self.assets.update(release.PUBLIC_JSON | release.POLICY_PUBLIC | release.SCENES
                           | set(release.PUBLIC_PDFS) | release.GLOBE_FILES | {"tariff-companion.css", "opening-film.mp4"})
        self.files = {name: b" " for name in self.assets | release.BACKEND | release.PAGES}
        self.files[release.COAST] = (release.ROOT / release.COAST).read_bytes()
        self.files["shipping-globe.js"] = release.read_file(release.ROOT, "shipping-globe.js")
        self.files["public-company-notices.json"] = json.dumps({"filing": [{
            "sha256": release.PUBLIC_PDFS["filing-20251117.pdf"], "published": "2025-11-17", "records": [{}]*25
        }]}).encode()
        self.files["ops/build-github-pages.py"] = (
            f"PUBLIC_TYPES={release.PUBLIC_TYPES!r}\n"
            f"PUBLIC_PDFS={release.PUBLIC_PDFS!r}\n"
            "inputs=('server.py','STATIC','ops/github-pages-mode.js','pages-mode.js','pages-leads.json')"
        ).encode()
        self.files["README.md"] = f"## 当前源码 V{VERSION}\n当前版本为 V{VERSION}。早期 v{OLD}".encode()
        self.files["版本索引.md"] = f"## V{VERSION}\n## V{OLD}".encode()
        self.files["policy-cases.js"] = b"module.exports={cases:[]};\n"
        context = {"schema": 1, "sourceSha256": hashlib.sha256(self.files["policy-cases.js"]).hexdigest(),
                   "checked": "2026-12-20", "cases": [{} for _ in range(15)]}
        context["contentSha256"] = hashlib.sha256(
            json.dumps(context, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()
        self.files["policy_case_context.json"] = json.dumps(context, ensure_ascii=False).encode("utf-8")
        for name, main in release.ENTRIES.items():
            scripts = "".join(f'<script src="{s}?v={VERSION}"></script>' for s in (*release.COMPANION, main))
            if name == "shipping.html":
                rev = hashlib.sha256(self.files["shipping-globe.js"]).hexdigest()[:12]
                scripts += f'<script src="shipping-globe.js?v={VERSION}&amp;rev={rev}"></script>'
            policy = ('<link rel="stylesheet" href="policy-guide.css?v=' + VERSION + '">'
                      + ''.join(f'<script src="{s}?v={VERSION}"></script>' for s in
                                ("policy-cases.js", "policy-guide.js", "policy-companion.js"))
                      if name == "index.html" else "")
            self.files[name] = (
                f'<html data-release="{VERSION}"><head><link rel="stylesheet" href="tariff-companion.css?v={VERSION}">'
                f'{policy}{scripts}</head><body>工作台 V{VERSION}</body></html>'
            ).encode()

    def inspect(self, version=VERSION):
        source = (f"VERSION={version!r}\nSTATIC={self.assets!r}\n"
                  "OPENING_MEDIA={'opening-film.mp4':'video/mp4'}\nimport json")
        self.files["server.py"] = source.encode()
        return release.inspect_source(self.files, ast.parse(source), self.assets, VERSION)

    def test_six_entries_and_historical_notes(self):
        errors, notes, counts = self.inspect()
        self.assertEqual((errors, notes), ([], []))
        self.assertEqual(counts, {"index.html": 11, "desk.html": 7, "routes.html": 7,
                                  "compare.html": 7, "shipping.html": 8, "opportunities.html": 7})

    def test_globe_dependency_required_even_when_both_references_removed(self):
        self.assets.difference_update({release.COAST, "shipping-globe.js"})
        self.files["shipping.html"] = self.files["shipping.html"].replace(b"shipping-globe.js", b"shipping.js")
        errors = "\n".join(self.inspect()[0])
        self.assertIn("STATIC 漏列 shipping-coast.json", errors)
        self.assertIn("航运地球缺少资源", errors)

    def test_globe_hash_is_byte_exact_and_script_hash_is_lf_normalized(self):
        self.assertEqual(release.normalized(release.COAST, b"x\r\n"), b"x\r\n")
        self.files["shipping-globe.js"] = self.files["shipping-globe.js"].replace(b"\n", b"\r\n")
        self.assertFalse(self.inspect()[0])
        self.files[release.COAST] += b"\n"
        self.assertIn("shipping-coast.json SHA-256", "\n".join(self.inspect()[0]))

    def test_policy_assets_are_required_and_versioned(self):
        self.assets.remove("policy-guide.js")
        errors, _, _ = self.inspect()
        self.assertIn("STATIC 漏列 policy-guide.js", "\n".join(errors))
        self.assets.add("policy-guide.js")
        self.files["index.html"] = self.files["index.html"].replace(
            f"policy-guide.js?v={VERSION}".encode(), b"policy-guide.js?v=9.8.6")
        errors, _, _ = self.inspect()
        self.assertIn("policy-guide.js", "\n".join(errors))

    def test_policy_backend_files_cannot_enter_static_or_pages(self):
        self.assets.add("policy_case_context.json")
        errors, _, _ = self.inspect()
        self.assertIn("STATIC/Pages 误含后端政策上下文文件 policy_case_context.json", "\n".join(errors))

    def test_filing_pdf_required_and_must_match_notices_and_pages(self):
        name = "filing-20251117.pdf"
        self.assets.remove(name)
        self.assertIn("STATIC 漏列 " + name, "\n".join(self.inspect()[0]))
        self.assets.add(name)
        key = "ops/build-github-pages.py"
        self.files[key] = self.files[key].replace(name.encode(), b"other.pdf")
        self.files["public-company-notices.json"] = self.files["public-company-notices.json"].replace(
            release.PUBLIC_PDFS[name].encode(), b"0"*64)
        errors = "\n".join(self.inspect()[0])
        self.assertIn("首批转备案名单", errors)
        self.assertIn("Pages 的公开 PDF", errors)

    def test_corrupt_filing_bytes_refused_in_candidate(self):
        original = release.read_file
        def corrupt(root, name):
            raw = original(root, name)
            return raw.replace(b"\r\n", b"\n") if name == "filing-20251117.pdf" else raw
        with patch.object(release, "read_file", side_effect=corrupt):
            with self.assertRaisesRegex(ValueError, "filing-20251117.pdf SHA-256"):
                release.read_source(release.ROOT)

    def test_policy_context_index_matches_source_and_has_valid_digest(self):
        self.files["policy-cases.js"] += b"// updated topic\n"
        errors, _, _ = self.inspect()
        self.assertIn("policy_case_context.json 与 policy-cases.js 不匹配", "\n".join(errors))
        self.files["policy-cases.js"] = b"module.exports={cases:[]};\n"
        context = json.loads(self.files["policy_case_context.json"])
        context["cases"][0]["stale"] = True
        self.files["policy_case_context.json"] = json.dumps(context, ensure_ascii=False).encode("utf-8")
        errors, _, _ = self.inspect()
        self.assertIn("policy_case_context.json 内容摘要不匹配", "\n".join(errors))

    def test_missing_compare_marker_is_visible(self):
        self.files["compare.html"] = self.files["compare.html"].replace(b' data-release="9.8.7"', b"")
        errors, notes, _ = self.inspect()
        self.assertFalse(errors)
        self.assertIn("compare.html", "".join(notes))

    def test_mixed_versions_across_sources(self):
        for name in ("README.md", "版本索引.md", "index.html"):
            self.files[name] = self.files[name].replace(VERSION.encode(), OLD.encode(), 1)
        self.files["desk.html"] = self.files["desk.html"].replace("工作台 V9.8.7".encode(), "工作台 V9.8.6".encode())
        errors, _, _ = self.inspect(OLD)
        for name in ("server.py", "index.html", "desk.html", "README.md", "版本索引.md"):
            self.assertIn(name, "\n".join(errors))

    def test_stale_missing_and_duplicate_cache_versions(self):
        orig = self.files["compare.html"]
        for replacement in (b"", b"?v=9.8.6", b"?v=9.8.7&v=9.8.6"):
            with self.subTest(replacement=replacement):
                self.files["compare.html"] = orig.replace(b"compare.js?v=9.8.7", b"compare.js" + replacement)
                self.assertIn("compare.html compare.js", "\n".join(self.inspect()[0]))

    def test_assistant_presence_and_order(self):
        self.files["routes.html"] = self.files["routes.html"].replace(b"companion-actions.js", b"tariff-companion.js")
        errors = "\n".join(self.inspect()[0])
        self.assertIn("companion-actions.js", errors)
        self.assertIn("顺序", errors)

    def test_hidden_public_dependencies(self):
        self.assets.difference_update({"opening-film.mp4", "assistant-site-index.json", "earth.webp"})
        self.files["voyage.js"] = b"fetch('missing.json')"
        self.files["tariff-companion.css"] = b"div{background:url(./missing.webp)}"
        errors = "\n".join(self.inspect()[0])
        for name in ("opening-film.mp4", "earth.webp", "assistant-site-index.json", "missing.json", "missing.webp"):
            self.assertIn(name, errors)

    def test_pages_builder_missing_input_or_type(self):
        key = "ops/build-github-pages.py"
        self.files[key] = self.files[key].replace(b"STATIC", b"OTHER").replace(b".mp4", b".jpg")
        errors = "\n".join(self.inspect()[0])
        self.assertIn("STATIC", errors)
        self.assertIn("opening-film.mp4", errors)

    def test_orphan_script(self):
        self.assets.add("unwired.js")
        self.files["unwired.js"] = b"console.log(1)"
        self.assertIn("unwired.js", "\n".join(self.inspect()[0]))

    def test_no_code_execution_or_unapproved_reads(self):
        for item in ("../outside.js", r"..\outside.js", "harness/package.json", "server.py",
                     "opportunity-sourcing.json", "policy_sources.json", "pages-mode.js", "private.json",
                     "policy_case_context.json", "policy_case_context.py", "private.pdf",
                     "filing-20251117.PDF", "filing-20251118.pdf", "sub/filing-20251117.pdf"):
            with self.subTest(item=item):
                server = f"STATIC={ {item}!r}\nraise SystemExit()".encode()
                with patch.object(release, "read_file", return_value=server) as read:
                    with self.assertRaisesRegex(ValueError, "STATIC"):
                        release.read_source(release.ROOT)
                    read.assert_called_once_with(release.ROOT, "server.py")

    def test_missing_runtime_file_and_link(self):
        for method, result in (("is_symlink", True), ("is_file", False)):
            with patch.object(Path, method, return_value=result), patch.object(Path, "read_bytes") as read:
                with self.assertRaisesRegex(ValueError, "harness/turn.mjs"):
                    release.read_file(release.ROOT, "harness/turn.mjs")
                read.assert_not_called()

    def test_server_and_harness_dependencies(self):
        self.files["hainan_agent.py"] = b"if False:\n    from new_module import value\n"
        self.files["harness/turn.mjs"] = b"import {tool} from './absent.mjs'"
        errors = "\n".join(self.inspect()[0])
        self.assertIn("new_module.py", errors)
        self.assertIn("harness/absent.mjs", errors)

    def test_only_text_ignores_crlf(self):
        for name in ("server.py", "harness/turn.mjs", "index.html"):
            self.assertEqual(release.normalized(name, b"x\r\n"), b"x\n")
        self.assertEqual(release.normalized("movie.mp4", b"x\r\n"), b"x\r\n")
        self.assertEqual(release.normalized("filing-20251117.pdf", b"x\r\n"), b"x\r\n")
        self.assertEqual(release.differences({"a": b"1", "b": b"2"}, {"a": b"2", "c": b"3"}),
                         (3, "缺少 b；多出 c；内容不同 a"))

    def test_batch_read_excludes_git_links(self):
        tree = b"100644 blob abc\tserver.py\0" b"120000 blob def\tindex.html\0"
        with patch.object(release, "git", side_effect=[tree, b"abc blob 3\nx\r\n\n"]) as git:
            self.assertEqual(release.committed_files(release.ROOT, "abc", self.files), {"server.py": b"x\n"})
            self.assertEqual(git.call_args.kwargs["data"], b"abc\n")

    def test_tag_and_commit_must_match_candidate(self):
        current = {"server.py": b"VERSION='9.8.7'"}
        old = {"server.py": b"VERSION='9.8.6'"}
        for refs, committed, expected in (
            ([b"abc", b"v9.8.7", b"abc"], current, []),
            ([b"abc", b"v9.8.7", b"def"], current, ["未指向"]),
            ([b"abc", b""], old, ["缺少", "未覆盖", OLD]),
        ):
            with self.subTest(refs=refs), patch.object(release, "git", side_effect=refs), \
                    patch.object(release, "committed_files", return_value=committed):
                errors = release.check_frozen(release.ROOT, current, VERSION)
                self.assertEqual(len(errors), len(expected))
                for text in expected:
                    self.assertIn(text, "".join(errors))


class PagesTests(unittest.TestCase):
    def test_candidate_and_pages_reject_broken_globe_chain_before_writing(self):
        leads = SimpleNamespace(published_snapshot=lambda: {"leads": []})
        with patch.dict(sys.modules, {"lead_service": leads}), patch.object(sys, "path", sys.path.copy()):
            build = runpy.run_path(str(release.ROOT / "ops/build-github-pages.py"))["build"]
        files, tree, assets = release.read_source(release.ROOT)
        version = release.literal(tree, "VERSION")
        js = files["shipping-globe.js"]
        html = files["shipping.html"]
        rev = hashlib.sha256(js).hexdigest()[:12].encode()
        raw_read = Path.read_bytes
        for label, changed, message in (
            ("replaced", {release.COAST: files[release.COAST] + b" "}, "SHA-256"),
            ("missing script", {"shipping.html": html.replace(b"shipping-globe.js", b"shipping.js")}, "shipping-globe.js"),
            ("script v", {"shipping.html": html.replace(b"shipping-globe.js?v=", b"shipping-globe.js?v=0")}, "shipping-globe.js"),
            ("script rev", {"shipping.html": html.replace(rev, b"000000000000")}, "shipping-globe.js"),
            ("missing fetch", {"shipping-globe.js": js.replace(b"fetch('shipping-coast", b"fetch('other")}, "shipping-coast.json"),
            ("map rev", {"shipping-globe.js": js.replace(b"rev=91ffbef199c3", b"rev=000000000000")}, "rev"),
            ("bad integrity", {"shipping-globe.js": js.replace(b"sha256-kf++", b"sha256-0000")}, "SRI"),
            ("missing integrity", {"shipping-globe.js": js.replace(b"integrity:", b"other:")}, "SRI"),
        ):
            with self.subTest(label=label):
                # Refresh the outer digest so that inner errors cannot pass on a stale script URL alone.
                if "shipping-globe.js" in changed:
                    new_rev = hashlib.sha256(changed["shipping-globe.js"]).hexdigest()[:12].encode()
                    changed["shipping.html"] = html.replace(rev, new_rev)
                errors = release.inspect_source(files | changed, tree, assets, version)[0]
                self.assertIn(message, "\n".join(errors))
                output = MagicMock()
                output.exists.return_value = False
                def read(path):
                    return changed[path.name] if path.name in changed else raw_read(path)
                with patch.object(Path, "read_bytes", read), self.assertRaisesRegex(ValueError, message):
                    build(output)
                output.mkdir.assert_not_called()
                output.__truediv__.assert_not_called()

    def test_pages_rejects_omitted_map_missing_file_and_extra_json(self):
        leads = SimpleNamespace(published_snapshot=lambda: {"leads": []})
        with patch.dict(sys.modules, {"lead_service": leads}), patch.object(sys, "path", sys.path.copy()):
            build = runpy.run_path(str(release.ROOT / "ops/build-github-pages.py"))["build"]
        server = (release.ROOT / "server.py").read_text(encoding="utf-8-sig")
        assets = release.literal(ast.parse(server), "STATIC")
        for names, message in ((assets - {release.COAST}, "shipping-coast.json"),
                               (assets | {"shipping-feed.json"}, "Unexpected public asset")):
            output = MagicMock()
            output.exists.return_value = False
            candidate = f"VERSION='1.18.48'\nSTATIC={names!r}"
            with self.subTest(message=message), patch.object(Path, "read_text", return_value=candidate), \
                    self.assertRaisesRegex(ValueError, message):
                build(output)
            output.mkdir.assert_not_called()
        raw_read = Path.read_bytes
        def missing(path):
            if path.name == release.COAST:
                raise FileNotFoundError(path.name)
            return raw_read(path)
        with patch.object(Path, "read_bytes", missing):
            with self.assertRaisesRegex(FileNotFoundError, release.COAST):
                release.read_source(release.ROOT)
            with self.assertRaisesRegex(FileNotFoundError, release.COAST):
                build(output)
        output.mkdir.assert_not_called()

    def test_pages_rejects_missing_extra_or_replaced_pdf(self):
        name = "filing-20251117.pdf"
        leads = SimpleNamespace(published_snapshot=lambda: {"leads": []})
        with patch.dict(sys.modules, {"lead_service": leads}), patch.object(sys, "path", sys.path.copy()):
            build = runpy.run_path(str(release.ROOT / "ops/build-github-pages.py"))["build"]
        for assets, message in ((set(), "Missing verified"), ({name,"another.pdf"}, "Unexpected public asset"),
                                ({name}, "Unexpected SHA-256")):
            output = MagicMock()
            output.exists.return_value = False
            with self.subTest(assets=assets), patch.object(ast, "literal_eval", return_value=assets), \
                    patch.object(Path, "read_bytes", return_value=b"%PDF-1.7\nchanged\n%%EOF"), \
                    patch("shutil.copyfile") as copy:
                with self.assertRaisesRegex(ValueError, message):
                    build(output)
                copy.assert_not_called()
                output.__truediv__.assert_not_called()

    def test_distinguish_changes_during_preview_from_stale_response(self):
        self.assertEqual(preview_issue("a.js", "a", (200, "a"), "a"), "")
        self.assertIn("期间", preview_issue("a.js", "a", (200, "b"), "b"))
        self.assertIn("SHA-256", preview_issue("a.js", "a", (200, "b"), "a"))
        self.assertIn("404", preview_issue("a.js", "a", (404, "b"), "a"))

    def test_real_builder_with_in_memory_output_and_fake_leads(self):
        _, _, assets = release.read_source(release.ROOT)
        output = MagicMock()
        output.exists.return_value = False
        generated = {}
        output.__truediv__.side_effect = lambda name: generated.setdefault(name, MagicMock())
        leads = SimpleNamespace(published_snapshot=lambda: {"leads": []})
        with patch.dict(sys.modules, {"lead_service": leads}), patch.object(sys, "path", sys.path.copy()), \
                patch("shutil.copyfile") as copy, contextlib.redirect_stdout(io.StringIO()):
            build = runpy.run_path(str(release.ROOT / "ops/build-github-pages.py"))["build"]
            build(output)
        self.assertEqual(set(generated), assets | {"pages-mode.js", "pages-leads.json", ".nojekyll"})
        checked = (release.GLOBE_FILES - {"shipping.html"}) | set(release.PUBLIC_PDFS)
        self.assertEqual(copy.call_count, len(assets) - len(release.ENTRIES) - len(checked) + 1)
        for name in checked:
            generated[name].write_bytes.assert_called_once_with((release.ROOT / name).read_bytes())
        self.assertEqual({name for name in generated if name.endswith(".pdf")}, {"filing-20251117.pdf"})
        for name, digest in release.PUBLIC_PDFS.items():
            generated[name].write_bytes.assert_called_once()
            raw = generated[name].write_bytes.call_args.args[0]
            self.assertEqual(hashlib.sha256(raw).hexdigest(), digest)
            self.assertEqual(raw, (release.ROOT / name).read_bytes())
        self.assertTrue(release.POLICY_PUBLIC <= generated.keys())
        self.assertFalse(release.POLICY_PRIVATE & generated.keys())
        for name in release.ENTRIES:
            html = generated[name].write_text.call_args.args[0]
            parser = release.Entry()
            parser.feed(html)
            scripts = [url for tag, url in parser.urls if tag == "script"]
            self.assertEqual(scripts[0], "pages-mode.js")
            self.assertEqual(scripts.count("pages-mode.js"), 1)
            self.assertIn('id="pages-mode"', html)


def preview_issue(name, before, response, after):
    status, digest = response
    if status != 200:
        return f"{name} HTTP {status}"
    if before != after:
        return f"{name} 在验收期间发生变化，请在源码稳定后复验"
    if digest != before:
        return f"{name} 预览与磁盘 SHA-256 不符"
    return ""


def verify_preview():
    # 只打开站点图标作为同源入口，顺序取静态文件，避免页面业务脚本与预览并发的干扰。
    from playwright.sync_api import sync_playwright

    base = "http://127.0.0.1:8875/"
    _, _, assets = release.read_source(release.ROOT)
    helper = runpy.run_path(str(release.ROOT / "ops/test-auto-quote-browser.py"))
    if "favicon.svg" not in assets or not all("/" + name in helper["PUBLIC"] for name in assets):
        raise SystemExit("静态资源超出浏览器验收白名单")
    def disk_hash(name):
        return hashlib.sha256((release.ROOT / name).read_bytes()).hexdigest()

    expected = {name: disk_hash(name) for name in assets}
    responses = {}
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        try:
            page = helper["isolated_page"](browser, 1440, base, errors)
            if page.goto(base + "favicon.svg", timeout=10000).status != 200:
                raise SystemExit("本机图标入口不可用")
            for name in sorted(assets):
                responses[name] = page.evaluate("""async name => {
                    const res = await fetch('./' + name, {cache: 'no-store'});
                    const hash = await crypto.subtle.digest('SHA-256', await res.arrayBuffer());
                    return [res.status, Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('')];
                }""", name)
        finally:
            browser.close()
    for name, response in responses.items():
        issue = preview_issue(name, expected[name], response, disk_hash(name))
        if issue:
            errors.append(issue)
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"本机 8875 白名单 {len(assets)} 项全部 HTTP 200，SHA-256 与本地文件一致")


if __name__ == "__main__":
    if sys.argv[1:] == ["--preview"]:
        verify_preview()
    else:
        unittest.main()
