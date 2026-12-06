"""Verify the opening's actual decoded music and controls with fresh browser profiles."""
import argparse
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


OBSERVER = """
window.openingPlayAttempts = [];
const play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  if (this.id === 'opening-video' || /opening-(score\.m4a|film-score\.mp3)/.test(this.src)) {
    window.openingMedia = this;
    openingPlayAttempts.push({muted: this.muted, url: this.src});
  }
  return play.call(this);
};
"""

METER = """
() => {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  const source = context.createMediaElementSource(window.openingMedia);
  source.connect(analyser);
  analyser.connect(context.destination);
  window.openingMeter = {context, analyser, source, samples: new Float32Array(analyser.fftSize)};
  context.resume().catch(() => {});
}
"""

HAS_SIGNAL = """
() => {
  const {analyser, samples} = openingMeter;
  analyser.getFloatTimeDomainData(samples);
  window.openingRms = Math.sqrt(samples.reduce((total, v) => total + v * v, 0) / samples.length);
  return openingRms > .001;
}
"""


def launch(engine, name, policy):
    if name == "firefox":
        preferences = {} if policy == "default" else {"media.autoplay.default": 0 if policy == "allow" else 1}
        return engine.firefox.launch(firefox_user_prefs=preferences)
    if name == "webkit":
        if policy != "default":
            raise ValueError("WebKit runs its native policy on this host.")
        return engine.webkit.launch()
    options = {"channel": "msedge" if name == "edge" else "chrome"}
    if name == "opera":
        options = {"executable_path": str(Path(os.environ["LOCALAPPDATA"]) / "Programs/Opera GX/opera.exe")}
    args = [] if policy == "default" else [
        "--autoplay-policy=" + ("no-user-gesture-required" if policy == "allow" else "document-user-activation-required")
    ]
    return engine.chromium.launch(**options, args=args)


def wait_status(page):
    page.wait_for_function(
        "['audible','blocked','unavailable'].includes(document.querySelector('#opening-sound').dataset.sound)",
        timeout=9000,
    )
    return page.locator("#opening-sound").get_attribute("data-sound")


def exercise(engine, name, policy, url, fallback, mobile=False):
    browser = launch(engine, name, policy)
    try:
        viewport = {"width": 390, "height": 844} if mobile else {"width": 1280, "height": 720}
        context = browser.new_context(viewport=viewport, has_touch=mobile)
        context.add_init_script(OBSERVER)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        if fallback:
            for path in ["opening-film.mp4", "opening-score.m4a", "opening-film-score.mp3"][:fallback]:
                page.route("**/" + path, lambda route: route.fulfill(status=415, body="Unsupported media"))
        page.goto(url, wait_until="domcontentloaded")
        sound = page.locator("#opening-sound")
        initial = wait_status(page)
        assert page.evaluate("openingPlayAttempts[0].muted") is False
        if fallback == 3:
            if initial == "blocked":
                # Source errors can arrive between the browser's autoplay denial
                # and the click. The canvas unlocks only if it is still blocked.
                page.mouse.click(250, 340)
            page.wait_for_function("document.querySelector('#opening-sound').dataset.sound === 'unavailable'")
            expect(sound).to_have_accessible_name("重试声音")
            assert page.evaluate("document.querySelector('#opening-film').open")
            page.unroute("**/opening-film-score.mp3")
            sound.click()
            # Unsupported video and AAC force the MP3 fallback a second time.
            initial_after_retry = wait_status(page)
            assert initial_after_retry != "unavailable"
        elif policy == "block":
            assert initial == "blocked", (name, initial)
        elif policy == "allow":
            assert initial == "audible", (name, initial)

        if sound.get_attribute("data-sound") == "blocked":
            expect(sound.locator(".opening-sound-label")).to_be_visible()
            expect(sound).to_have_accessible_name("开启声音")
            if mobile:
                # A late unlock must join the piano at the current scene.
                page.wait_for_function("document.querySelector('#opening-adaptive').dataset.openingScene === '2'", timeout=9000)
                page.touchscreen.tap(180, 420)
            else:
                page.mouse.click(250, 340)
        page.wait_for_function("document.querySelector('#opening-sound').dataset.sound==='audible' && !openingMedia.muted")
        expect(sound).to_have_accessible_name("关闭声音")
        if fallback:
            expected = "opening-score.m4a" if fallback == 1 else "opening-film-score.mp3"
            assert page.evaluate("openingMedia.src").endswith(expected)
        elif mobile:
            expected = "opening-score.m4a"
            assert page.evaluate("openingMedia.src").endswith(expected)
            if initial == "blocked":
                page.wait_for_function("openingMedia.currentTime >= 6.25", timeout=2500)
                assert page.locator("#opening-adaptive").get_attribute("data-opening-scene") == "2"
        else:
            expected = "opening-film.mp4"
            page.wait_for_function("document.querySelector('#opening-film').hasAttribute('data-recorded')")
            assert sound.locator("svg").evaluate("e => getComputedStyle(e).visibility") == "visible"
            assert sound.evaluate("e=>getComputedStyle(e).backgroundColor") != "rgba(0, 0, 0, 0)"

        rms = None
        if page.evaluate("typeof AudioContext === 'function'"):
            page.evaluate(METER)
            if page.evaluate("openingMeter.context.state") != "running":
                # Some engines apply a separate policy to the measurement AudioContext.
                page.evaluate("document.addEventListener('click',()=>openingMeter.context.resume(), {once:true})")
                page.mouse.click(250, 340)
            page.wait_for_function(HAS_SIGNAL, timeout=6000)
            rms = round(page.evaluate("openingRms"), 5)
        else:
            # The Windows WebKit test port has media playback but no Web Audio meter.
            page.wait_for_function("!openingMedia.paused && !openingMedia.muted && openingMedia.currentTime > .5")
        sound.click()
        expect(sound).to_have_accessible_name("开启声音")
        page.mouse.click(250, 340)
        assert page.evaluate("openingMedia.muted")
        page.reload(wait_until="domcontentloaded")
        refreshed = wait_status(page)
        assert page.evaluate("openingPlayAttempts[0].muted") is False
        assert refreshed in ("blocked", "audible"), refreshed
        assert not errors, errors
        return {"browser": name, "version": browser.version, "policy": policy, "first": initial,
                "refresh": refreshed, "decodedRms": rms, "played": expected}
    finally:
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:18935/")
    parser.add_argument("--browser", choices=("chrome", "edge", "opera", "firefox", "webkit"), default="chrome")
    parser.add_argument("--policy", choices=("default", "allow", "block"), default="default")
    parser.add_argument("--fallback", type=int, choices=(0, 1, 2, 3), default=0)
    parser.add_argument("--mobile", action="store_true")
    args = parser.parse_args()
    if args.mobile and args.fallback:
        parser.error("The fallback scenarios test the 16:9 MP4 first.")
    with sync_playwright() as engine:
        print(json.dumps(exercise(engine, args.browser, args.policy, args.url, args.fallback, args.mobile), ensure_ascii=False))
