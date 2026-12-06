"""Exercise the real homepage, Chrome's two autoplay policies and a suspended tab."""
import argparse
import json
import time
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright


OBSERVE_MEDIA = """
window.introPlayCalls = [];
const originalPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  if (this.id === 'opening-video' || this.src.includes('opening-score.m4a')) {
    window.introMedia = this;
    window.introPlayCalls.push({muted: this.muted, source: this.src});
  }
  return originalPlay.call(this);
};
"""


def wait_for_audio(page):
    page.wait_for_function(
        "window.introMedia && !introMedia.muted && !introMedia.paused && introMedia.currentTime > .1",
        timeout=8000,
    )


def enter(page, url):
    page.goto(url, wait_until="domcontentloaded")
    expect(page.locator("#opening-film")).to_be_visible()
    page.wait_for_function("window.introPlayCalls.length > 0")
    assert page.evaluate("introPlayCalls[0].muted") is False


def policies_and_controls(playwright, url, allow):
    policy = "no-user-gesture-required" if allow else "document-user-activation-required"
    browser = playwright.chromium.launch(channel="chrome", args=[f"--autoplay-policy={policy}"])
    context = browser.new_context(viewport={"width": 1280, "height": 720})
    context.add_init_script(OBSERVE_MEDIA)
    page = context.new_page()
    try:
        enter(page, url)
        opening = page.locator("#opening-film")
        sound = page.locator("#opening-sound")
        if not allow:
            expect(sound).to_have_accessible_name("开启声音")
            expect(sound.locator(".opening-sound-label")).to_be_visible()
            page.wait_for_function("introMedia.muted && !introMedia.paused && introMedia.currentTime>.1")
            page.mouse.click(180, 350)
        wait_for_audio(page)
        expect(sound).to_have_accessible_name("关闭声音")
        page.keyboard.press("Escape")
        expect(opening).to_be_visible()
        sound.click()
        page.mouse.click(180, 350)
        expect(sound).to_have_accessible_name("开启声音")
        assert page.evaluate("introMedia.muted")

        sound.click()
        wait_for_audio(page)

        # A deliberate mute lasts for this film. Each new entry tries audible playback.
        sound.click()
        skip = page.get_by_role("button", name="跳过开场")
        skip.focus()
        page.keyboard.press("Enter")
        expect(opening).to_be_hidden()
        expect(page.locator("#story")).to_be_visible()
        page.reload(wait_until="domcontentloaded")
        expect(opening).to_be_visible()
        page.wait_for_function("introPlayCalls.length > 0")
        assert page.evaluate("introPlayCalls[0].muted") is False
        skip.click()
        page.locator("#opening-replay").click()
        expect(opening).to_be_visible()
        wait_for_audio(page)
        skip.click()
        expect(page.locator("#story")).to_be_visible()

        for target in ("?journey=1", "#story"):
            page.goto(urljoin(url, target), wait_until="domcontentloaded")
            expect(opening).to_be_hidden()
        share = urljoin(url, "?from=wechat&utm_source=group&isappinstalled=0")
        enter(page, share)
        skip.click()
        page.reload(wait_until="domcontentloaded")
        expect(opening).to_be_visible()
        skip.click()
        enter(page, url)
        skip.click()
    finally:
        browser.close()


def visible_duration_and_mobile(playwright, url):
    browser = playwright.chromium.launch(
        channel="chrome", args=["--autoplay-policy=document-user-activation-required"]
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce",
    )
    context.add_init_script(OBSERVE_MEDIA)
    context.add_init_script("""
      if (navigator.connection) Object.defineProperty(navigator.connection, 'saveData', {get: () => true});
    """)
    page = context.new_page()
    try:
        enter(page, url)
        opening = page.locator("#opening-film")
        expect(page.locator(".en-shot:visible")).to_contain_text("船到海南")
        assert page.evaluate("introPlayCalls[0].source.endsWith('opening-score.m4a')")
        sound = page.locator("#opening-sound")
        expect(sound).to_have_accessible_name("开启声音")
        sound.tap()
        wait_for_audio(page)
        active = page.locator("#opening-adaptive")
        page.wait_for_function("introMedia.currentTime > .5")
        page.wait_for_function("document.querySelector('#opening-adaptive').dataset.openingScene === '1'", timeout=7000)
        expect(page.locator(".en-shot:visible")).to_contain_text("零部件进港")
        expect(opening).to_be_hidden(timeout=22000)
        expect(page.locator("#story")).to_be_visible()
        expect(active.locator("canvas")).to_have_count(0)

        page.reload(wait_until="domcontentloaded")
        expect(opening).to_be_visible()
        page.locator("#opening-skip").tap()
        expect(page.locator("#story")).to_be_visible()
    finally:
        browser.close()


def background_tab(playwright, url):
    # Playwright's ordinary page targets use focus emulation. Native tabs in the
    # default Chrome context emit the same visibility events a visitor generates.
    browser = playwright.chromium.launch(channel="chrome", args=[
        "--window-size=500,900", "--autoplay-policy=no-user-gesture-required",
    ])
    cdp = browser.new_browser_cdp_session()
    try:
        film = cdp.send("Target.createTarget", {"url": url})["targetId"]
        session = cdp.send("Target.attachToTarget", {"targetId": film})["sessionId"]
        results = {}
        def receive(event):
            reply = json.loads(event["message"])
            if event["sessionId"] == session and "id" in reply:
                results[reply["id"]] = reply

        cdp.on("Target.receivedMessageFromTarget", receive)
        sequence = 0

        def evaluate(expression):
            nonlocal sequence
            sequence += 1
            message = {"id": sequence, "method": "Runtime.evaluate", "params": {
                "expression": expression, "returnByValue": True,
            }}
            cdp.send("Target.sendMessageToTarget", {"sessionId": session, "message": json.dumps(message)})
            deadline = time.monotonic() + 3
            while sequence not in results and time.monotonic() < deadline:
                cdp.send("Target.getTargets")
                time.sleep(.01)
            return results.pop(sequence)["result"]["result"].get("value")

        def wait_for(expression, seconds=6):
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                if evaluate(expression):
                    return
                time.sleep(.08)
            raise AssertionError(expression)

        cdp.send("Target.activateTarget", {"targetId": film})
        wait_for("document.visibilityState==='visible' && document.querySelector('#opening-film')?.open")
        wait_for("document.querySelector('#opening-adaptive time')?.textContent.startsWith('00:01')")
        # Simulate the user's explicit mute while the music can play.
        evaluate("document.getElementById('opening-sound').click()")
        another = cdp.send("Target.createTarget", {"url": "about:blank"})["targetId"]
        cdp.send("Target.activateTarget", {"targetId": another})
        wait_for("document.hidden")
        stamp = evaluate("document.querySelector('#opening-adaptive time').textContent")
        time.sleep(20.5)
        assert evaluate("document.querySelector('#opening-film').open")
        assert evaluate("document.querySelector('#opening-adaptive time').textContent") == stamp
        cdp.send("Target.activateTarget", {"targetId": film})
        wait_for("!document.hidden")
        assert evaluate("document.querySelector('#opening-sound').getAttribute('aria-pressed')") == "false"
        wait_for("document.querySelector('#opening-adaptive').dataset.openingScene==='1'")
    finally:
        browser.close()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:18935/")
    parser.add_argument("--scenario", choices=("all", "allowed", "blocked", "mobile", "background"), default="all")
    settings = parser.parse_args()
    with sync_playwright() as p:
        if settings.scenario in ("all", "allowed"):
            policies_and_controls(p, settings.url, allow=True)
            print("Allowed audio, explicit mute, keyboard skip, reload and deep links passed.", flush=True)
        if settings.scenario in ("all", "blocked"):
            policies_and_controls(p, settings.url, allow=False)
            print("Blocked autoplay, gesture sound, picture tap and replay passed.", flush=True)
        if settings.scenario in ("all", "mobile"):
            visible_duration_and_mobile(p, settings.url)
            print("Mobile sound, reduced motion, data saver and full visible film passed.", flush=True)
        if settings.scenario in ("all", "background"):
            background_tab(p, settings.url)
            print("Native Chrome background tab paused for 20.5 seconds and resumed the same scene muted.", flush=True)
