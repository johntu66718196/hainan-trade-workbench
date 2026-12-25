"""Build only the public browser assets into an empty Pages directory."""
import argparse
import ast
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from lead_service import published_snapshot

LIVE = "https://indusmind.ai/hainan-trade/"
PUBLIC_TYPES = {".html", ".js", ".css", ".json", ".svg", ".webp", ".jpg", ".mp4", ".mp3", ".m4a"}
PUBLIC_PDFS = {"filing-20251117.pdf": "cbcfaecc6f159f41a69360fa610cc2c56d8d91c7a0318c48f5cba6f783a6776b"}
STYLE = """<style>
#pages-mode{box-sizing:border-box;position:relative;display:flex;align-items:center;justify-content:center;
flex-wrap:wrap;gap:2px 14px;padding:6px 12px;background:#102c37;color:#f1f3ed;
font:500 12px/1.5 system-ui,sans-serif;letter-spacing:.015em;text-align:center}
#pages-mode a{font:inherit;color:#ffe2ac;text-decoration:underline;text-underline-offset:3px}
#pages-mode a:focus-visible{outline:2px solid #ffe2ac}
@media print{#pages-mode{display:none}}
</style>"""


def build(out):
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise ValueError("Choose a new or empty output directory")
    out.mkdir(parents=True, exist_ok=True)
    tree = ast.parse((ROOT / "server.py").read_text(encoding="utf-8-sig"))
    assets = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
                  and any(getattr(t, "id", "") == "STATIC" for t in n.targets))
    if PUBLIC_PDFS.keys() - assets:
        raise ValueError("Missing verified filing attachment in STATIC")
    for name in sorted(assets):
        source = ROOT / name
        if (Path(name).name != name or source.is_symlink()
                or (source.suffix not in PUBLIC_TYPES and name not in PUBLIC_PDFS)):
            raise ValueError(f"Unexpected public asset: {name}")
        if name in PUBLIC_PDFS:
            raw = source.read_bytes()
            if hashlib.sha256(raw).hexdigest() != PUBLIC_PDFS[name]:
                raise ValueError(f"Unexpected SHA-256 for {name}")
            (out / name).write_bytes(raw)
            continue
        if source.suffix != ".html":
            shutil.copyfile(source, out / name)
            continue
        html = source.read_text(encoding="utf-8-sig")
        # Load the Pages adapter before any application script can send an API request.
        html, count = re.subn(r"<head\b[^>]*>", lambda m: m[0] + '<script src="pages-mode.js"></script>' + STYLE, html, count=1, flags=re.I)
        assert count == 1, name
        note = ('<aside id="pages-mode" aria-label="站点版本"><span>GitHub Pages · 本机测算</span>'
                f'<a href="{LIVE}" target="_blank" rel="noopener noreferrer">在线问答与实时查询 ↗</a>'
                '<span>两站草稿分别保存</span></aside>')
        html, count = re.subn(r"<body\b[^>]*>", lambda m: m[0] + note, html, count=1, flags=re.I)
        assert count == 1, name
        (out / name).write_text(html, encoding="utf-8")
    shutil.copyfile(ROOT / "ops/github-pages-mode.js", out / "pages-mode.js")
    # published_snapshot only reads public files bundled with this release.
    book = published_snapshot()
    (out / "pages-leads.json").write_text(json.dumps({"ok": True, **book}, ensure_ascii=False), encoding="utf-8")
    (out / ".nojekyll").touch()
    print(f"Built {len(assets)} public assets and {len(book['leads'])} dated procurement entries")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    build(parser.parse_args().out)
