"""在本机 8875 实际输入虚构订单，跟踪港口动画中船体像素、装卸工序和暂停状态。"""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
from time import monotonic

from playwright.sync_api import expect, sync_playwright
from film import skip_opening

BASE = "http://127.0.0.1:8875/"
isolated = runpy.run_path(str(Path(__file__).with_name("test-auto-quote-browser.py")))["isolated_page"]
CASES = {
    "import": ("从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品卖到广东。", ["inbound","unload"]),
    "export-direct": ("我们从广东采购包装好的咖啡成品，经海南发到新加坡，把产品卖到海外。", ["collect","load","outbound"]),
    "export-processed": ("从越南进口咖啡生豆，在海南烘焙，成品卖到新加坡。", ["inbound","unload","process","load","outbound"]),
    "export": ("这批货要出口到新加坡。", ["load","outbound"]),
}
CANVAS = ".film-plate.visible canvas"
# Read the hull ink drawn into the bitmap. A changing caption or clock would not pass this check.
SAMPLE = """c=>{
  const thumb=document.createElement('canvas');thumb.width=320;thumb.height=200;
  const ctx=thumb.getContext('2d');ctx.drawImage(c,0,0,320,200);
  const d=ctx.getImageData(0,0,320,200).data;let pixels=0,sum=0,hash=2166136261;
  for(let i=0;i<d.length;i+=4){
    hash=Math.imul(hash^(d[i]+d[i+1]*13+d[i+2]*7+d[i+3]*3),16777619);
    if(d[i+3]>249 && Math.abs(d[i]-39)<=2 && Math.abs(d[i+1]-73)<=2 && Math.abs(d[i+2]-75)<=2){
      pixels++;sum+=(i/4)%320;
    }
  }
  return {phase:c.dataset.phase,lane:c.dataset.tradeLane,hash:hash>>>0,
    hullX:pixels?Math.round(sum/pixels)/320:null,hullPixels:pixels};
}"""

def run(browser,width,lane,out,record=False):
    story,sequence=CASES[lane]
    errors=[]
    with tempfile.TemporaryDirectory() as tmp:
        class RecordingBrowser:
            def new_context(self,**options):
                return browser.new_context(**options,record_video_dir=tmp,record_video_size=options["viewport"])
        page=isolated(RecordingBrowser() if record else browser,width,BASE,errors)
        start=monotonic()
        try:
            offset,duration=observe(page,width,lane,story,sequence,out,errors,start)
        finally:
            page.context.close()
        if record:
            import imageio_ffmpeg
            # Use Chrome's recording of the visible page, including the native dialog. No page contents leave this computer.
            subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-nostdin","-n","-loglevel","error",
                            "-ss",f"{offset:.2f}","-i",str(page.video.path()),"-t",f"{duration:.2f}",
                            "-c:v","libx264","-preset","veryfast","-crf","19","-pix_fmt","yuv420p",
                            "-movflags","+faststart",str(out/f"{width}-{lane}.mp4")],check=True)

def observe(page,width,lane,story,sequence,out,errors,start):
    page.emulate_media(reduced_motion="no-preference")
    page.goto(BASE+"?journey=new", wait_until="domcontentloaded")
    skip_opening(page)
    page.locator("#story").fill(story)
    canvas=page.locator(CANVAS)
    expect(canvas).to_have_attribute("data-trade-lane",lane)
    expect(page.locator("html")).to_have_attribute("data-voyage-motion","playing")
    size=page.locator("#film").bounding_box()
    assert size["width"]>=width-3 and size["height"]>=840,size
    # The real order remains on screen and its dedicated viewer is keyboard-operable.
    page.screenshot(path=out/f"{width}-{lane}-homepage.png")
    watch=page.get_by_role("button",name="看港口动画")
    watch.click()
    viewer=page.get_by_role("dialog",name="本单港口货流示意")
    expect(viewer).to_be_visible()
    w=viewer.bounding_box()
    assert abs(w["width"]-width)<2 and w["height"]>=840 and w["x"]==0,w
    expect(viewer.get_by_role("button",name="返回订单")).to_be_focused()
    opened=monotonic()
    for b in viewer.get_by_role("button").all():
        assert b.evaluate("""b=>{const r=b.getBoundingClientRect();
          return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}"""),b.inner_text()
    journal=[]
    first={};illustrated=set();entered=monotonic()
    deadline=monotonic()+32
    while monotonic()<deadline:
        s=canvas.evaluate(SAMPLE)
        assert s["lane"]==lane and s["phase"] in sequence,s
        journal.append(s)
        if s["phase"] not in first:
            first[s["phase"]]=len(journal)-1
            entered=monotonic()
        if s["phase"] not in illustrated and monotonic()-entered>1.05:
            page.screenshot(path=out/f"{width}-{lane}-{s['phase']}.png")
            illustrated.add(s["phase"])
        if len(first)==len(sequence) and journal[-1]["phase"]!=sequence[-1] and sequence[-1] in first:
            break
        page.wait_for_timeout(160)
    assert list(first)==sequence,(list(first),sequence)
    assert illustrated==set(sequence)
    displacement={}
    for leg,bound in (("inbound",1),("outbound",-1)):
        if leg not in sequence:
            continue
        # Ignore a single sample from the next lap and compare only the contiguous movement.
        samples=[]
        for s in journal[first[leg]:]:
            if s["phase"]!=leg: break
            if s["hullPixels"]>=4: samples.append(s)
        assert len(samples)>=5,(leg,samples)
        delta=samples[-1]["hullX"]-samples[0]["hullX"]
        assert delta*bound>.14,(width,lane,leg,delta)
        displacement[leg]=round(delta,3)
    assert len({s["hash"] for s in journal})>20
    duration=monotonic()-opened
    viewer.get_by_role("button",name="暂停动画").click()
    a=canvas.evaluate(SAMPLE); page.wait_for_timeout(480)
    assert a==canvas.evaluate(SAMPLE)
    expect(page.locator("#film")).to_have_attribute("data-still","true")
    viewer.get_by_role("button",name="播放动画").click()
    page.wait_for_timeout(480)
    assert a["hash"]!=canvas.evaluate(SAMPLE)["hash"]
    page.emulate_media(reduced_motion="reduce")
    expect(viewer.get_by_role("button",name="已按系统设置减少动态效果")).to_be_disabled()
    b=canvas.evaluate(SAMPLE);page.wait_for_timeout(540)
    assert b==canvas.evaluate(SAMPLE)
    page.screenshot(path=out/f"{width}-{lane}-reduced.png")
    page.keyboard.press("Escape")
    expect(viewer).not_to_be_visible()
    expect(watch).to_be_focused()
    expect(page.locator("#story")).to_have_value(story)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    assert not errors,errors
    result={"width":width,"lane":lane,"legs":list(first),"hullDisplacementFraction":displacement,
            "paused":a,"reduced":b,"samples":journal,"browserErrors":errors}
    (out/f"{width}-{lane}.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),"utf-8")
    return opened-start,duration

if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--proof-dir",type=Path,required=True)
    cli.add_argument("--widths",nargs="+",type=int,default=[1440,390])
    cli.add_argument("--cases",nargs="+",choices=CASES,default=list(CASES))
    cli.add_argument("--record",action="store_true",help="另存该场景的真实浏览器播放录像 MP4")
    args=cli.parse_args();args.proof_dir.mkdir(parents=True,exist_ok=True)
    root=Path(__file__).resolve().parents[1]
    finger=lambda:{f:hashlib.sha256((root/f).read_bytes()).hexdigest() for f in ("film.js","film.css","port.webp")}
    before=finger()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",args=["--disable-background-networking","--disable-sync"])
        try:
            for width in args.widths:
                for lane in args.cases:
                    run(browser,width,lane,args.proof_dir,args.record)
                    print(f"PASS {width}px {lane}",flush=True)
        finally:
            browser.close()
    after=finger()
    assert before==after,"动画源码在验收时发生变化，需重跑"
    scope="-".join(map(str,args.widths))
    (args.proof_dir/f"{scope}-fingerprints.json").write_text(json.dumps(after,indent=2),"utf-8")
