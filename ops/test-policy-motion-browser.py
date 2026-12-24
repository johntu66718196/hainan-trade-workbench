"""在本机完整播放开场，进入政策出口情形后对照系统减少动态效果前后的画面。"""
import argparse
from pathlib import Path
import sys,json,hashlib,runpy,time
from playwright.sync_api import sync_playwright,expect
ops=Path(__file__).resolve().parent
sys.path.insert(0,str(ops))
check=runpy.run_path(str(ops/'test-policy-guide-browser.py'))
url=check['BASE']
def signature():
    return {**check['signature'](),'film.js':hashlib.sha256((ops.parent/'film.js').read_bytes()).hexdigest()}

def probe(browser,w):
    target=folder/str(w);target.mkdir()
    errors,outside,activities=[],[],[]
    result={'width':w,'errors':errors,'outside':outside,'activities':activities}
    page=check['STATIC']['isolated_page'](browser,w,url,errors)
    page.set_default_timeout(8500)
    page.on('request',lambda r:outside.append(r.url) if r.url.startswith(('https:','http:')) and not r.url.startswith(url) else None)
    def frames(stage,playing):
        expect(page.locator('html')).to_have_attribute('data-voyage-motion','playing' if playing else 'paused')
        expect(page.locator('#film .visible[data-scene=port] canvas')).to_have_count(1)
        def frame_token():
            return page.evaluate("""()=>{const c=document.querySelector('#film .visible[data-scene=port] canvas');
            const px=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
            let sum=0; for(let i=3;i<px.length;i+=4)sum=(Math.imul(sum,31)+(px[i]^(px[i-1]<<2)))>>>0;
            return [c.width,c.height,sum]}""")
        page.wait_for_timeout(450)
        tokens=[]
        for i in range(3):
            tokens.append(frame_token())
            if i==0 or i==2:
                page.screenshot(path=target/(stage+'-'+str(i)+'.png'),animations='allow')
            page.wait_for_timeout(670)
        activities.append([stage,tokens])
        unique=len({t[2] for t in tokens})
        assert (unique>=2 if playing else unique==1) and min(tokens[0][:2])>0,(stage,tokens)
    try:
        page.emulate_media(reduced_motion='no-preference')
        page.goto(url,wait_until='domcontentloaded')
        expect(page.locator('#opening-film')).to_be_visible(timeout=15000)
        begin=time.monotonic()
        for moment in [2,11,17]:
            page.wait_for_timeout(max(0,moment*1000-int((time.monotonic()-begin)*1000)))
            expect(page.locator('#opening-film')).to_be_visible()
            page.screenshot(path=target/f'opening-{moment}.png',animations='allow')
        expect(page.locator('#opening-film')).to_be_hidden(timeout=24000)
        result['openingSecondsFromVisibleCheck']=round(time.monotonic()-begin,2)
        expect(page.locator('#policy-title')).to_be_focused()
        expect(page.locator('#tariff-companion')).to_have_count(1)
        frames('home',True)
        page.keyboard.press('Tab')
        expect(page.locator('[data-policy-to=buy]')).to_be_focused()
        start=time.monotonic()
        check['click'](page.locator('[data-policy-to=make]'),w)
        expect(page.locator('.pg-topics a')).to_have_count(5)
        check['click'](page.locator('[data-policy-to=reexport]'),w)
        expect(page.locator('#pg-answer')).to_contain_text('直接出口不要求')
        result['automationFromTwoClicks']=round(time.monotonic()-start,3)
        frames('export',True)
        page.emulate_media(reduced_motion='reduce')
        frames('still',False)
        page.emulate_media(reduced_motion='no-preference')
        frames('resume',True)
        assert not errors and not outside,(errors,outside)
        result['passed']=True
    except Exception as exc:
        result.update(failure=str(exc),passed=False)
        page.screenshot(path=target/'failure.png',animations='allow')
        raise
    finally:
        page.goto('about:blank')
        page.context.unroute_all(behavior='wait')
        page.context.close()
        (target/'evidence.json').write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf-8')
    print('PASS',w,result['openingSecondsFromVisibleCheck'],result['automationFromTwoClicks'],flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widths',type=int,nargs='+',default=[390,1440])
    parser.add_argument('--proof-dir',type=Path,required=True)
    args=parser.parse_args()
    folder=args.proof_dir
    folder.mkdir(parents=True,exist_ok=False)
    before=signature()
    (folder/'inputs.json').write_text(json.dumps(before,indent=2),encoding='utf-8')
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        for w in args.widths:
            probe(browser,w)
        browser.close()
    assert before==signature(), "需要按同一版重测开场"
