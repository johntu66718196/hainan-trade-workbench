"""Watch the rendered voyage after its entrance animations have finished.

Example: python ops/test-continuous-motion.py --url http://127.0.0.1:19111/ --proof-dir PROOF --video
The browser uses synthetic local order data. Live API behavior has a separate acceptance test.
"""
import argparse
import base64
import json
import subprocess
import tempfile
from io import BytesIO
from pathlib import Path
from time import monotonic

import numpy as np
from PIL import Image
from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from quote_step_ui import reveal_quote_field


STORY = "想进口阀门零件，在海南组装成工业阀门，交付给内地客户。"
STAGES = ("需求", "基本情况", "进口料件", "境内料件", "内销价", "增值率", "条件核对", "收益", "报告")
SCENES = ("port", "port", "cargo", "shore", "arcade", "city", "launch", "ascent", "earth")
CHOICES = (("legal", "yes"), ("industry", "yes"), ("filing", "yes"),
           ("process", "make"), ("exceptions", "clear"), ("regime", "bonded"))
CANVAS = "#film .film-plate.visible canvas"
LANDMARKS = "#title, #story, #work input:not([type=hidden]), #companion-question, #quickConclDoc"
ART_MASK = "#tariff-companion, #controls, #progress, #notice, .ship-identity, :focus:is(input,textarea)"


def boxes(page, selector):
    return page.locator(selector).evaluate_all("""nodes => nodes.map(node => {
        const {x,y,width,height} = node.getBoundingClientRect();
        return [x,y,width,height];
    }).filter(rect => rect[2] && rect[3])""")


def image_pixels(data):
    with Image.open(BytesIO(data)) as image:
        return np.array(image.convert("RGBA"), dtype=np.int16)


def snapshot(page):
    # Sample a transparent animation layer as well as the actual visible page. This rules
    # out false positives from a blinking caret or from a running, fully hidden canvas.
    encoded = page.locator(CANVAS).evaluate("""surface => {
        const sample = document.createElement('canvas');
        sample.width = Math.min(640, surface.width);
        sample.height = Math.round(sample.width * surface.height / surface.width);
        sample.getContext('2d').drawImage(surface, 0, 0, sample.width, sample.height);
        return sample.toDataURL().split(',')[1];
    }""")
    screen = page.screenshot(caret="hide", animations="allow")
    return image_pixels(base64.b64decode(encoded)), image_pixels(screen), screen


def differences(first, second, excluded):
    layers = np.abs(first[0] - second[0]).max(axis=2) >= 4
    screen = np.abs(first[1] - second[1]).max(axis=2) >= 4
    height, width = screen.shape
    for x, y, w, h in excluded:
        screen[max(0, int(y)-2):min(height, int(y+h)+3),
               max(0, int(x)-2):min(width, int(x+w)+3)] = False
    return {"layerChangedPixels": int(layers.sum()), "visibleChangedPixels": int(screen.sum())}


def check_motion(page, wait_ms, still=False):
    page.wait_for_timeout(wait_ms)
    positions = boxes(page, LANDMARKS)
    excluded = boxes(page, ART_MASK)
    first = snapshot(page)
    page.wait_for_timeout(920)
    second = snapshot(page)
    counts = differences(first, second, excluded)
    final = boxes(page, LANDMARKS)
    drift = (max((abs(a-b) for old, new in zip(positions, final) for a,b in zip(old,new)), default=0.0)
             if len(positions) == len(final) else None)
    counts["textDriftCssPx"] = drift
    counts["pass"] = (drift is not None and drift <= .5 and
                      (counts["layerChangedPixels"] == counts["visibleChangedPixels"] == 0 if still else
                       counts["layerChangedPixels"] >= 10 and counts["visibleChangedPixels"] >= 15))
    return counts, second[2]


def object_position(page, scene):
    # Put the real, already-rendered animation pixels on the real backdrop in common
    # artwork coordinates. Only keep pixels inside the actual visible canvas crop.
    sample = page.locator(CANVAS).evaluate("""async surface => {
        const style = getComputedStyle(surface.parentElement);
        const background = new Image();
        background.src = style.backgroundImage.slice(4, -1).replace(/^["']|["']$/g, '');
        await background.decode();
        const w = surface.clientWidth, h = surface.clientHeight;
        const artW = 1000, artH = artW * background.naturalHeight / background.naturalWidth;
        const scale = style.backgroundSize === 'cover' ? Math.max(w / artW, h / artH) : h / artH;
        const offset = (pos, left) => pos.endsWith('%') ? left * parseFloat(pos) / 100 : parseFloat(pos);
        const x = -offset(style.backgroundPositionX, w - artW * scale) / scale;
        const y = -offset(style.backgroundPositionY, h - artH * scale) / scale;
        const out = document.createElement('canvas');
        out.width = artW; out.height = Math.ceil(artH);
        const c = out.getContext('2d');
        c.beginPath(); c.rect(x,y,w/scale,h/scale); c.clip();
        c.drawImage(background,0,0,artW,artH);
        c.drawImage(surface,x,y,w/scale,h/scale);
        return out.toDataURL('image/jpeg', .94).split(',')[1];
    }""")
    pixels = image_pixels(base64.b64decode(sample))
    if scene == "cargo":
        red, green, blue = pixels[:395,650:875,:3].transpose(2,0,1)
        orange = (red > 135) & (red-green > 43) & (green-blue > 40)
        rows = np.flatnonzero(orange.sum(axis=1) >= 10)
        assert rows.size > 22, "The hanging container is missing from the viewport."
        return float(np.median(rows))
    red, green, blue = pixels[:440,750:810,:3].transpose(2,0,1)
    ivory = (red > 177) & (green > 147) & (blue > 100) & (red > blue)
    rows = np.flatnonzero(ivory.sum(axis=1) >= 2)
    assert rows.size, "The launch corridor is missing from the viewport."
    return float(rows[0])


def track_lift(page, scene, entry, destination):
    moments = (1.1, 4.0, 7.8, 13.1) if scene == "cargo" else (1.1, 3.5, 7.5, 11.5)
    samples = []
    for index, target in enumerate(moments):
        page.wait_for_timeout(max(0, int((target - (monotonic() - entry))*1000)))
        y = object_position(page, scene)
        samples.append({"seconds": round(monotonic()-entry, 2), "artworkY": y})
        if index in (0,2):
            page.screenshot(path=destination / f"{scene}-{index+1}.png", caret="hide")
    ys = [sample["artworkY"] for sample in samples]
    if scene == "cargo":
        moved = ys[0] - min(ys[1:3]) > 12 and ys[-1] - min(ys[1:3]) > 9
    else:
        moved = ys[0] - ys[-1] > 42 and ys[0] > ys[1] > ys[2] > ys[3]
    return {"samples": samples, "pass": moved}


def highlight(raw, cuts, output):
    import imageio_ffmpeg
    parts = []
    for i, (start, duration) in enumerate(cuts):
        parts.append(f"[0:v]trim=start={start:.2f}:duration={duration:.2f},setpts=PTS-STARTPTS[v{i}]")
    parts.append("".join(f"[v{i}]" for i in range(len(cuts))) + f"concat=n={len(cuts)}:v=1:a=0[out]")
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y",
                    "-i", str(raw), "-filter_complex", ";".join(parts), "-map", "[out]",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", str(output)], check=True)


def run(args):
    size = {"width": 390, "height": 844} if args.mobile else {"width": 1440, "height": 810}
    device = "手机" if args.mobile else "桌面"
    destination = args.proof_dir / device
    destination.mkdir(parents=True, exist_ok=True)
    report = {"viewport": size, "lateCaptureSeconds": args.late, "syntheticOrder": True,
              "stages": [], "controls": {}, "principalObjects": {}, "pageErrors": []}
    with tempfile.TemporaryDirectory() as temporary, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        recording = dict(record_video_dir=temporary, record_video_size=size) if args.video else {}
        context = browser.new_context(viewport=size, is_mobile=args.mobile, has_touch=args.mobile,
                                      device_scale_factor=1, locale="zh-CN", reduced_motion="no-preference",
                                      **recording)
        context.route("**/api/draft", lambda route: route.fulfill(json={"mode":"partial", "sources":[]}))
        start = monotonic()
        page = context.new_page()
        page.set_default_timeout(10000)
        page.on("pageerror", lambda error: report["pageErrors"].append(str(error)))
        page.goto(args.url.rstrip("/") + "/")
        clips = []
        expect(page.locator("#voyage-motion-toggle")).to_have_count(0)

        def button(action):
            page.locator(f'button[data-action="{action}"]:visible').first.click()

        def amount(key, value):
            field = page.locator(f'[data-value="{key}"]').first
            for panel in field.locator("xpath=ancestor::details").all():
                if not panel.evaluate("element => element.open"):
                    panel.locator(":scope > summary").click()
            field.fill(value)

        def expect_stage(i):
            expect(page.locator("body")).to_have_attribute("data-page", str(i))
            plate = page.locator("#film .film-plate.visible")
            expect(plate).to_have_attribute("data-page", str(i))
            expect(plate).to_have_attribute("data-scene", SCENES[i])
            expect(page.locator(CANVAS)).to_be_visible()

        for i, name in enumerate(STAGES):
            expect_stage(i)
            entry = monotonic()-start
            if i == 0:
                page.locator("#story").fill(STORY)
            elif i == 1:
                mainland = page.locator('[data-flow=mainland]')
                if mainland.get_attribute('aria-pressed') != 'true':
                    mainland.click()
                product_panel = page.locator('details:not([open]):has([data-public=product]) > summary')
                if product_panel.count():
                    product_panel.click()
                page.locator('[data-public="product"]').fill("工业阀门")
            elif i == 2:
                amount("imported", "400000")
            elif i == 3:
                page.locator('[data-companion-toggle]').click()
                page.locator("#companion-question").fill("10万元")
                page.locator("[data-companion-send][type=submit]").click()
                expect(page.locator('[data-value="domestic"]').first).to_have_value("100000")
                expect(page.locator(".companion-answer").last).to_contain_text("100,000")
                page.locator('[data-companion-toggle]').click()
                report["assistantPriceEntry"] = 100000
            elif i == 4:
                amount("sale", "700000")
            elif i == 5:
                expect(page.locator("#work")).to_contain_text("40%")
            elif i == 7:
                page.locator('details.quote-compare > summary').click()
                if page.locator("[data-compare-mode]").count():
                    reveal_quote_field(page, "compareMode")
                    page.locator("[data-compare-mode]").select_option("mainland")
                for key, value in (("rate","4"),("extra","3000"),("baseline","600000")):
                    reveal_quote_field(page, key)
                    amount(key, value)
            elif i == 8:
                expect(page.locator("#quickConclDoc .concl-verdict")).to_contain_text("13,000")
                expect(page.locator("#quickConclDoc .concl-verdict")).to_contain_text("2.17%")

            if SCENES[i] in ("cargo", "launch"):
                report["principalObjects"][SCENES[i]] = track_lift(page, SCENES[i], start+entry, destination)
                print(device, SCENES[i], report["principalObjects"][SCENES[i]], flush=True)
            counts, screenshot = check_motion(page, round(args.late*1000))
            if i in (0, 2, 4):
                assert page.locator(":focus").evaluate("node => ['INPUT','TEXTAREA'].includes(node.tagName)"), i
                counts["fieldFocused"] = True
            counts.update({"page": i+1, "name": name, "scene": SCENES[i]})
            report["stages"].append(counts)
            print(device, name, counts, flush=True)
            if i in (0, 2, 3, 6, 7, 8):
                (destination / f"{i+1:02d}-{name}.png").write_bytes(screenshot)
            if i in (2, 6, 7, 8):
                duration = {2:12.0, 6:11.3, 7:3.4, 8:3.4}[i]
                clips.append((entry + (.6 if i in (2,6) else .9), min(duration, monotonic()-start-entry-1)))
            if SCENES[i] in ("cargo", "launch"):
                page.evaluate("window.Film.pause(true)")
                expect(page.locator("html")).to_have_attribute("data-voyage-motion", "paused")
                report["controls"][SCENES[i] + "Paused"] = check_motion(page, 400, still=True)[0]
                page.evaluate("window.Film.pause(false)")
                page.emulate_media(reduced_motion="reduce")
                report["controls"][SCENES[i] + "Reduced"] = check_motion(page, 600, still=True)[0]
                if args.mobile:
                    # A shorter illustration must not reveal the previous, taller scene
                    # below it after the crossfade. A reload paints the same still without
                    # a previous scene; the blank right margin must match in both cases.
                    lower_edge = page.locator(".film-plate.visible").bounding_box()
                    top = int(lower_edge["y"] + lower_edge["height"]) + 8
                    clip = {"x":size["width"]-23, "y":top, "width":18, "height":min(110, size["height"]-top)}
                    before = image_pixels(page.screenshot(clip=clip, caret="hide"))
                    page.reload()
                    expect_stage(i)
                    page.wait_for_timeout(650)
                    after = image_pixels(page.screenshot(clip=clip, caret="hide"))
                    changed = int((np.abs(after-before).max(axis=2) >= 5).sum())
                    report["controls"][SCENES[i]+"NoPreviousSceneLeak"] = {
                        "changedMarginPixels": changed, "pass": changed < 12,
                    }
                page.emulate_media(reduced_motion="no-preference")
            if i < len(STAGES)-1:
                if i == 0:
                    page.locator("#story").press("Enter")
                elif i == 6:
                    # All six conditions share this page; answering keeps the page, then the user moves on.
                    for key, value in CHOICES:
                        reveal_condition(page, key)
                        page.locator(f'[data-condition="{key}"][data-answer="{value}"]').click()
                        expect_stage(6)
                    button("next")
                else:
                    button("next")

        def verify(label, wait=1200, still=False):
            report["controls"][label] = check_motion(page, wait, still)[0]

        toggle.focus()
        toggle.press("Space")
        expect(toggle).to_have_attribute("aria-pressed", "true")
        verify("pauseOnReport", still=True)
        page.reload()
        expect_stage(8)
        expect(toggle).to_have_attribute("aria-pressed", "true")
        verify("pausePersisted", still=True)
        toggle.press("Enter")
        expect(toggle).to_have_attribute("aria-pressed", "false")
        verify("manualResume")
        page.emulate_media(reduced_motion="reduce")
        verify("systemReduced", still=True)
        button("back")
        expect_stage(7)
        verify("systemReducedAfterNavigation", still=True)
        page.emulate_media(reduced_motion="no-preference")
        verify("systemResume")
        page.locator('#progress button[data-step="6"]').click()
        expect_stage(6)
        page.wait_for_timeout(1250)
        second_launch = object_position(page, "launch")
        report["controls"]["launchReplaysOnReturn"] = {
            "artworkY": second_launch,
            "pass": abs(second_launch - report["principalObjects"]["launch"]["samples"][0]["artworkY"]) < 20,
        }
        page.locator('#progress button[data-step="0"]').click()
        expect_stage(0)
        expect(page.locator("#story")).to_have_value(STORY)
        verify("portRevisited")
        page.locator('[data-companion-toggle]').click()
        page.locator("#companion-question").fill("这次应该填什么？")
        verify("assistantInputFocused")
        expect(page.locator("#companion-question")).to_be_focused()
        expect(page.locator("#companion-question")).to_have_value("这次应该填什么？")

        recording_handle = page.video
        context.close()
        if recording_handle:
            highlight(recording_handle.path(), clips, args.proof_dir / f"洋浦卸箱与文昌升空-{device}实录.mp4")
        browser.close()
    failures = [row["name"] for row in report["stages"] if not row["pass"]]
    failures += [label for label,row in report["controls"].items() if not row["pass"]]
    failures += [label for label,row in report["principalObjects"].items() if not row["pass"]]
    report["failures"] = failures + report["pageErrors"]
    (destination / "持续动效验收.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if report["failures"]:
        raise AssertionError(report["failures"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--proof-dir", required=True, type=Path)
    parser.add_argument("--mobile", action="store_true")
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--late", type=float, default=9.0, help="Seconds after entry before sampling movement")
    run(parser.parse_args())
