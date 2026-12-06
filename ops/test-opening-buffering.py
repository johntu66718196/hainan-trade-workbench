"""Verify that the original opening film catches up after an actual interrupted HTTP stream."""
import argparse
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread
from time import monotonic, sleep

from playwright.sync_api import sync_playwright


def exercise(engine, url, browser_name):
    film = (Path(__file__).resolve().parent.parent / "opening-film.mp4").read_bytes()
    resume_download = Event()
    # The MP4 has a front-loaded index. Supply several seconds of video,
    # then hold *all* byte ranges past that point until the decoder starves.
    cutoff = 3_200_000

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            start = int(match[1]) if match else 0
            end = min(int(match[2]), len(film) - 1) if match and match[2] else len(film) - 1
            self.send_response(206 if match else 200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(end - start + 1))
            if match:
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(film)}")
            self.end_headers()
            try:
                if not resume_download.is_set():
                    sleep(.65)
                if start < cutoff:
                    split = min(cutoff, end + 1)
                    self.wfile.write(film[start:split])
                    self.wfile.flush()
                    start = split
                if start <= end and resume_download.wait(15):
                    self.wfile.write(film[start:end + 1])
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass  # Browsers replace requests when seeking.

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    browser = None
    try:
        browser = (engine.firefox.launch(firefox_user_prefs={"media.autoplay.default": 0})
                   if browser_name == "firefox" else engine.chromium.launch(
                       channel="chrome", args=["--autoplay-policy=no-user-gesture-required"]))
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.add_init_script("""
          window.filmEvents = [];
          for (const event of ['playing', 'waiting', 'seeking', 'seeked']) {
            document.addEventListener(event, e => {
              if (e.target.id === 'opening-video') filmEvents.push([event, e.target.currentTime, Math.round(performance.now())]);
            }, true);
          }
        """)
        page.route("**/opening-film.mp4", lambda route: route.fulfill(
            status=307, headers={"Location": f"http://127.0.0.1:{server.server_port}/film.mp4"}))
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("""() => document.querySelector('#opening-film').hasAttribute('data-recorded') &&
          document.querySelector('#opening-video').currentTime > 1""", timeout=8000)
        # A decoder may optimistically seek into the unserved part on starvation.
        # Check that playback actually stops, regardless of the readyState or
        # named events that a particular browser reports near its buffered edge.
        try:
            page.wait_for_function("""() => {
              const video = document.querySelector('#opening-video'), now = performance.now();
              if (!window.lastClock || Math.abs(video.currentTime - lastClock.time) > .06) {
                window.lastClock = {time: video.currentTime, stamp: now};
              }
              return video.currentTime > 1 && now - lastClock.stamp > 800;
            }""", timeout=10000)
        except Exception:
            print(page.evaluate("""() => {const v=document.querySelector('#opening-video');
              return [filmEvents, v.currentTime, v.readyState, Array.from({length:v.buffered.length},(_,i)=>v.buffered.end(i))]}"""))
            raise
        stalled_at = page.locator("#opening-video").evaluate("v => v.currentTime")
        stopped = monotonic()
        page.wait_for_timeout(1600)
        seeks_before = page.evaluate("filmEvents.filter(([event]) => event==='seeking').length")
        resume_download.set()
        try:
            page.wait_for_function("""t => {
              const v = document.querySelector('#opening-video');
              if (v.seeking || v.readyState < 3 || v.currentTime <= t + 1 ||
                  !document.querySelector('#opening-film').hasAttribute('data-recorded')) {
                window.stableSince = null; return false;
              }
              window.stableSince ??= performance.now();
              return performance.now() - stableSince > 1200;
            }""", arg=stalled_at, timeout=6500)
        except Exception:
            print(page.evaluate("""() => {const v=document.querySelector('#opening-video');
              return [filmEvents, v.currentTime, v.readyState, v.seeking, document.querySelector('#opening-film').open]}"""))
            raise
        seeks_after = page.evaluate("filmEvents.filter(([event]) => event==='seeking').length") - seeks_before
        assert seeks_after <= 3, (seeks_after, page.evaluate("filmEvents"))
        recovered = page.locator("#opening-video").evaluate("v => v.currentTime")
        drift = monotonic() - stopped - (recovered - stalled_at)
        assert drift < 1, (drift, page.evaluate("filmEvents"))
        print(f"{browser_name}: interrupted at {stalled_at:.2f}s, original film back in sync; "
              f"{seeks_after} recovery seeks; remaining lag {drift:.2f}s.")
    finally:
        resume_download.set()
        if browser:
            browser.close()
        server.shutdown()
        server.server_close()
        thread.join()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:18935/")
    parser.add_argument("--browser", choices=("firefox", "chrome"), default="firefox")
    args = parser.parse_args()
    with sync_playwright() as engine:
        exercise(engine, args.url, args.browser)
