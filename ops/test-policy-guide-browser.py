"""在隔离的本机静态预览中逐题切换公开政策、核对引用并检查可操作性。"""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import runpy
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8875/"
STATIC = runpy.run_path(str(ROOT / "ops/test-auto-quote-browser.py"))
FILES = ["index.html", "server.py", "policy-cases.js", "policy-guide.js", "policy-guide.css",
         "policy-companion.js", "tariff-companion.js", "companion-interaction.js", "tariff-companion.css",
         "voyage.js", "portal.js", "order-navigation.js", "opening-film.js", "companion-actions.js", "import-offers-view.js",
         "home-focus.css", "portal.css", "spatial.css", "voyage-data.js"]
GROUPS = {
    "buy": ["supply", "equipment", "used-machines", "resale", "warehouse"],
    "make": ["processing", "reexport", "island", "partners", "transit"],
    "operate": ["repair", "returns", "offshore", "income", "visits"],
}


def signature():
    return {k: hashlib.sha256((ROOT / k).read_bytes()).hexdigest() for k in FILES}


def capture(page, name, report, folder):
    check = page.evaluate("""async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const rect = el => el.getBoundingClientRect();
        const guide = document.querySelector('#policy-guide');
        const shell = document.querySelector('#voyage');
        const dock = document.querySelector('#tariff-companion');
        const d = rect(dock), limit = Math.min(innerHeight, rect(shell).bottom);
        const controls = [...document.querySelectorAll('.ship-identity :is(a,button), #policy-guide :is(button,a,summary)')];
        const visible = controls.filter(el => {
            const r = rect(el);
            return el.checkVisibility() && r.height > 0 && r.bottom <= limit && r.top >= 0;
        });
        const hidden = visible.filter(el => {
            const r = rect(el);
            return !el.contains(document.elementFromPoint((r.left+r.right)/2, (r.top+r.bottom)/2));
        });
        return {width:innerWidth, overflow:Math.max(document.documentElement.scrollWidth-innerWidth,
              shell.scrollWidth-shell.clientWidth,guide.scrollWidth-guide.clientWidth),
            controls:visible.length, blocked:hidden.map(el=>el.textContent.trim()),
            cutoff:limit, dockTop:d.top, dockOpen:dock.dataset.open,
            reading:document.body.hasAttribute('data-policy-only') && document.body.dataset.policy === 'case',
            heading:document.getElementById('policy-title')?.innerText,
            selected:document.querySelector('[data-policy-case][aria-pressed=true]')?.innerText};
    }""")
    if folder:
        page.screenshot(path=folder / f"{name}.png", animations="disabled")
    report.append({"name": name, **check})
    assert check["overflow"] <= 1, (name, check)
    assert not check["blocked"], (name, check)
    if check["reading"] and check["dockOpen"] != "true":
        assert check["cutoff"] <= check["dockTop"] + 1, (name, check)


def click(locator, width):
    expect(locator).to_be_visible()
    locator.tap() if width < 600 else locator.click()


def open_entry(page, folder, report, width):
    page.goto(BASE, wait_until="load")
    if page.locator("#opening-skip").is_visible():
        click(page.locator("#opening-skip"), width)
    expect(page.locator("#opening-film")).not_to_be_visible()
    expect(page.locator("#policy-title")).to_contain_text("海南封关")
    expect(page.locator("#tariff-companion")).to_have_count(1)
    expect(page.locator("#policy-guide [data-policy-to]")).to_have_count(3)
    capture(page, "00-home", report, folder)
    return page.evaluate("() => window.HainanPolicyCases")


def exercise(page, width, folder, report):
    catalog = open_entry(page, folder, report, width)
    topics = {row["id"]: row for row in catalog["cases"]}
    assert len(topics) == 15 and len(catalog["sources"]) == 44
    sources = set()
    for group, ids in GROUPS.items():
        click(page.locator(f'[data-policy-to="{group}"]'), width)
        expect(page.locator(".pg-topics a")).to_have_count(len(ids))
        assert page.locator(".pg-topics a").evaluate_all("els=>els.map(el=>el.dataset.policyTo)") == ids
        capture(page, group, report, folder)
        for key in ids:
            topic = topics[key]
            click(page.locator(f'[data-policy-to="{key}"]'), width)
            expect(page.locator("#policy-title")).to_have_text(topic["title"])
            choices = page.locator("[data-policy-case]")
            expect(choices).to_have_count(3)
            for j, variant in enumerate(topic["variants"]):
                marker = f"{key}-{j+1}"
                if j:
                    click(choices.nth(j), width)
                query = parse_qs(urlsplit(page.url).query)
                assert query == ({"policy": [key], "case": [str(j+1)]} if j else {"policy": [key]})
                expect(page.locator('[data-policy-case][aria-pressed="true"]')).to_have_text(variant["label"])
                expect(page.locator("#pg-answer h2")).to_have_text(variant["verdict"])
                expect(page.locator("#pg-answer .pg-which")).to_contain_text(variant["label"])
                for field in ("detail", "next"):
                    expect(page.locator("#pg-answer")).to_contain_text(variant[field])
                expect(page.locator("#story")).to_have_count(0)
                expect(page.locator("#tariff-companion")).to_have_count(1)
                capture(page, marker, report, folder if j in (0, 2) else None)
                expect(page.locator(".pg-evidence summary")).to_contain_text(topic["evidence"]["teaser"])
                click(page.locator(".pg-evidence summary"), width)
                expect(page.locator(".pg-evidence")).to_contain_text(topic["evidence"]["text"])
                scenario=topic["evidence"].get("scenario")
                if scenario and scenario!=variant["label"]:
                    expect(page.locator(".pg-contrast")).to_have_text("另一个情形 · "+scenario)
                else:
                    expect(page.locator(".pg-contrast")).to_have_count(0)
                expect(page.locator(".pg-evidence")).to_contain_text(catalog["checked"])
                required = set(variant["refs"] + topic["evidence"]["refs"])
                expected = {catalog["sources"][k]["url"] for k in required}
                actual = page.locator(".pg-sources a").evaluate_all("""links=>links.map(a=>
                    [a.href, a.rel, a.target, a.referrerPolicy])""")
                assert len(actual) == len(expected) and {u for u, *_ in actual} == expected, (marker, actual)
                assert all(u.startswith("https://") and "noopener" in r and t=="_blank" and policy=="no-referrer"
                           for u, r, t, policy in actual)
                sources.update(expected)
                capture(page, marker+"-open", report, folder if j==0 else None)
                click(page.locator(".pg-evidence summary"), width)
            related = topic["related"]
            expect(page.locator(".pg-related a")).to_have_attribute("data-policy-to", related)
            click(page.locator(f'.pg-trail [data-policy-to="{group}"]'), width)
        click(page.locator('.pg-trail [data-policy-to="home"]'), width)
    assert len(sources) == len(catalog["sources"])
    return len(sources)


def run(browser, width, folder):
    folder.mkdir()
    report, errors, outside = [], [], []
    page = STATIC["isolated_page"](browser, width, BASE, errors)
    page.set_default_timeout(6000)
    page.on("request", lambda r: outside.append(r.url) if r.url.startswith(("https:", "http:"))
            and not r.url.startswith(BASE) else None)
    results = {"width": width, "screens": report, "errors": errors, "outside": outside, "passed": False}
    try:
        results["sources"] = exercise(page, width, folder, report)
        assert not errors and not outside, (errors, outside)
        results["passed"] = True
    except Exception as error:
        page.screenshot(path=folder/"failure.png", animations="disabled")
        results["failure"] = str(error)
        raise
    finally:
        page.goto("about:blank")
        page.context.unroute_all(behavior="wait")
        page.context.close()
        (folder/"checks.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    assert not errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--widths", type=int, nargs="+", default=[390, 1440])
    parser.add_argument("--proof-dir", type=Path, default=ROOT/"artifacts"/("task030-guide-"+datetime.now().strftime("%Y%m%d-%H%M%S%f")))
    args = parser.parse_args()
    args.proof_dir.mkdir(parents=True, exist_ok=False)
    print(args.proof_dir, flush=True)
    start = signature()
    (args.proof_dir/"inputs.json").write_text(json.dumps(start, indent=2), encoding="utf-8")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--disable-background-networking", "--disable-sync"])
        for size in args.widths:
            run(browser, size, args.proof_dir/str(size))
            print(f"PASS {size} px / 15 topics / 45 cases / 44 supporting links", flush=True)
        browser.close()
    difference = [n for n, sha in signature().items() if sha != start[n]]
    if difference:
        raise AssertionError(f"产品文件已经变化，需用同一候选重跑：{difference}")
