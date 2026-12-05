"""Exercise the real desktop Chrome homepage locally or against --url (a fresh visitor).

    python ops/test-home-layout.py
    python ops/test-home-layout.py --url https://indusmind.ai/hainan-trade/ --proof-dir /path/to/proofs --label 公网
"""
import argparse
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import Error, expect, sync_playwright


LONG_STORY = ("我们从境外采购医用泵的精密零件，在海南完成精加工、组装和检测后把成品卖给广东的医院。"
              "国内采购的支架和进口泵芯分开计价，备件另附清单，交货地点和实际运费由采购方确认。") * 6


@contextmanager
def site(url):
    if url:
        yield url
        return
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root))
    from lead_service import snapshot

    class Quiet(SimpleHTTPRequestHandler):
        def do_GET(self):
            if urlsplit(self.path).path == "/api/leads":
                data = json.dumps(snapshot(), ensure_ascii=False).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            super().do_GET()

        def log_message(self, *args):
            pass
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=root)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/"
        finally:
            server.shutdown()
            thread.join()


MEASURE = """() => {
  const rect=e=>e.getBoundingClientRect(), px=n=>Math.round(n*10)/10;
  const box=r=>[r.left,r.top,r.width,r.height].map(px);
  const overlaps=(a,b)=>[px(Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))),
                          px(Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)))];
  const doc=document.documentElement, board=document.querySelector('.lead-board'), br=rect(board);
  const collisions=[], cards=[], failures=[];
  const overflow=Math.max(0,doc.scrollWidth-doc.clientWidth);
  if(overflow>1)failures.push('document overflows horizontally by '+overflow+'px');
  for(const selector of ['#title','#intro','#story','#story-feedback','#controls .next','.ship-identity','.voyage-records a']) {
    for(const e of document.querySelectorAll(selector)) {
      const r=rect(e),[dx,dy]=overlaps(br,r);
      if(dx>1&&dy>1){collisions.push({selector,dx,dy});failures.push('board overlaps '+selector+' '+dx+'x'+dy+'px');}
    }
  }
  for(const card of board.querySelectorAll('.lead-card')) {
    const sum=card.querySelector('.lead-sum'), title=card.querySelector('h3');
    const range=document.createRange(); range.selectNodeContents(sum);
    const sumRects=[...range.getClientRects()].filter(r=>r.width&&r.height);
    range.selectNodeContents(title);
    const titleRects=[...range.getClientRects()].filter(r=>r.width&&r.height);
    const hit=sumRects.flatMap(a=>titleRects.map(b=>overlaps(a,b))).find(([dx,dy])=>dx>1&&dy>1);
    if(hit)failures.push('amount and title text overlap '+hit.join('x')+'px');
    cards.push({sum:sum.innerText,amountOverflow:Math.max(0,sum.scrollWidth-sum.clientWidth),textOverlap:hit||[0,0]});
  }
  return {pageWidth:doc.clientWidth,overflow,scrollY:Math.round(scrollY),board:box(br),
    story:box(rect(document.querySelector('#story'))),mainAction:box(rect(document.querySelector('#controls .next'))),
    collisions,cards,failures};
}"""


def exercise(browser, url, size, motion, proof_dir, label, primary_size):
    width,height,scale=size
    context=browser.new_context(viewport={"width":width,"height":height},device_scale_factor=scale,
                                locale="zh-CN",reduced_motion=motion)
    page=context.new_page()
    page.set_default_timeout(3500)
    # Exercises on a real domain use this browser's draft only.
    page.route("**/api/draft",lambda route: route.continue_() if route.request.method=="GET" else route.abort())
    report={"size":[width,height],"pixelRatio":scale,"motion":motion,"states":{},"hits":{},"errors":[]}
    def measure(state):
        value=page.evaluate(MEASURE)
        report["states"][state]=value
        report["errors"].extend(state+": "+msg for msg in value["failures"])
    def open_home():
        page.goto(url,wait_until="domcontentloaded",timeout=25000)
        page.locator(".lead-card").first.wait_for(timeout=15000)
        page.evaluate("""async()=>{await document.fonts.ready; await Promise.allSettled(
          document.querySelector('#work').getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished));}""")
    def click(button,name):
        button.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        hit=button.evaluate("""e=>{const r=e.getBoundingClientRect(),h=document.elementFromPoint(
          r.x+r.width/2,r.y+r.height/2);return e===h||e.contains(h);}""")
        report["hits"][name]=hit
        if not hit:
            report["errors"].append(name+" center is covered")
            return False
        button.click()
        return True
    try:
        open_home()
        report["version"]=page.locator("html").get_attribute("data-release")
        measure("empty")
        if proof_dir and motion=="no-preference" and size==primary_size:
            page.screenshot(path=proof_dir/f"{label}-{width}x{height}.jpg",type="jpeg",quality=68,scale="css")
        story=page.locator("#story")
        primary=page.locator("#controls .next")
        if click(primary,"blank submit"):
            expect(story).to_be_focused()
            expect(page.locator("body")).to_have_attribute("data-page","0")
        story.fill(LONG_STORY)
        story.press("Shift+Enter")
        expect(story).to_have_value(LONG_STORY+"\n")
        measure("long")
        # Provoke the textarea's internal scroll, then test at both page scroll extremes.
        story.evaluate("e=>e.scrollTop=e.scrollHeight")
        page.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})")
        measure("scrolled")
        page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        take=page.locator(".lead-board [data-lead-use]").first
        if not take.count():
            quote=page.locator(".lead-board [data-lead-quote]").first
            if quote.count() and click(quote,"open gross profit"):
                take=page.locator("#lead-dialog[open] [data-lead-use]").first
        if take.count():
            if click(take,"take buying lead"):
                expect(story).not_to_have_value(LONG_STORY+"\n")
                expect(story).not_to_be_empty()
                measure("lead")
                story.press("Enter")
                expect(page.locator("body")).to_have_attribute("data-page","1")
                prev=page.locator("button[data-action=back]")
                if not prev.count():
                    prev=page.get_by_role("button",name="上一步",exact=False).first
                prev.click()
                expect(story).to_be_visible()
        else:
            report["errors"].append("no open purchasing lead to exercise")
        if story.is_visible():
            story.fill(LONG_STORY)
            if click(primary,"long story submit"):
                expect(page.locator("body")).to_have_attribute("data-page","1")
    except (AssertionError,Error) as exc:
        report["errors"].append(str(exc).splitlines()[0])
    finally:
        context.close()
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url")
    parser.add_argument("--viewport",action="append",help="CSS widthxheight with optional device ratio, e.g. 1280x668@2; repeatable")
    parser.add_argument("--proof-dir",type=Path)
    parser.add_argument("--label",default="首屏")
    args=parser.parse_args()
    sizes=[]
    for s in (args.viewport or ["1366x768","1280x668@2","1920x980","1280x600"]):
        dimensions,_,ratio=s.partition("@")
        width,height=map(int,dimensions.lower().split("x"))
        sizes.append((width,height,float(ratio or 1)))
    if args.proof_dir:
        args.proof_dir.mkdir(parents=True,exist_ok=True)
    with site(args.url) as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        try:
            reports=[exercise(browser,url,size,mode,args.proof_dir,args.label,sizes[0])
                     for size in sizes for mode in ("no-preference","reduce")]
        finally:
            browser.close()
    for report in reports:
        print(report["size"],report["pixelRatio"],report["motion"],report.get("version"),report["errors"] or "PASS")
    if args.proof_dir:
        (args.proof_dir/f"{args.label}-首屏测量.json").write_text(json.dumps(reports,ensure_ascii=False,indent=2),encoding="utf-8")
    return int(any(report["errors"] for report in reports))


if __name__=="__main__":
    raise SystemExit(main())
