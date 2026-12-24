"""在政策页核对双问时实际预览与发包。成功答复仅为页面内存替身，不向任何地址投递问题。"""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
sys.path.insert(0,str(OPS))
CHECK = runpy.run_path(str(OPS/'test-policy-guide-browser.py'))
BASE = CHECK['BASE']
STUB = """() => {
  const original = window.fetch;
  window.verifiedPackets = [];
  window.fetch = async (target, init) => {
    const uri = new URL(target,location.href);
    if (uri.origin!==location.origin || uri.pathname!=='/api/assistant/turn')
      return original(target,init);
    if(init.method!=='POST' || init.referrerPolicy!=='no-referrer')throw Error('unsafe packet');
    const body = JSON.parse(init.body);
    verifiedPackets.push(body);
    return new Response(JSON.stringify({ok:true,action:'public',answer:'仅供本机验证的回复',
      source:'本机替身',links:[],receipt:{runId:'test-'+verifiedPackets.length}}),{status:200});
  };
}"""


def probe(browser,width,folder):
    folder.mkdir()
    errors, attempts, cases = [], [], []
    page = CHECK['STATIC']['isolated_page'](browser,width,BASE,errors)
    page.set_default_timeout(7500)
    def unexpected(request):
        if (request.url.startswith(('https:','http:')) and not request.url.startswith(BASE)
                or urlsplit(request.url).path=='/api/assistant/turn'):
            attempts.append(urlsplit(request.url).path)
    page.on('request',unexpected)
    dock = page.locator('#tariff-companion')
    field = dock.locator('#companion-question')
    review = dock.locator('.companion-policy-review')
    note = review.locator('blockquote')
    append = review.locator('[data-policy-append]')
    last = dock.locator('.companion-turn').last
    packets = lambda:page.evaluate('verifiedPackets')
    def click(sel):
        CHECK['click'](dock.locator(sel),width)
    def option(key):
        click(f'[data-policy-submit="{key}"]')
    def capture(name):
        assert not attempts and not errors,(attempts,errors)
        assert dock.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
        if review.count():
            assert review.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
        page.screenshot(path=folder/(name+'.png'),animations='disabled')
        cases.append(name)
    def preview(text):
        count=len(packets())
        field.fill(text)
        click('[data-companion-send]')
        expect(review).to_be_visible()
        expect(note).to_have_text(text.replace('，',',').replace('？','?'))
        assert len(packets())==count
    def send(mode='alone'):
        shown=note.inner_text()
        before=len(packets())
        option(mode)
        expect(review).to_have_count(0)
        expect(last.locator('.companion-answer')).to_have_text('仅供本机验证的回复')
        sent=packets()
        assert len(sent)==before+1
        row=sent[-1]
        assert set(row)=={'topic','kind','scene','question'}
        assert row['question']==shown and bool(row['topic'])==(mode=='current')
        assert row['kind']=='resolve' and row['scene']=='other'
        assert not any(token in str(row) for token in ['SECRET','虚构', '仅供本机验证的回复'])
        return row
    first='不在岛内卖了，进口零件原样出口到越南，要先办什么手续？'
    second='换成出口到马来西亚，进口商还要准备哪些材料？'
    follow='那边的进口商还要准备哪些材料？'
    try:
        page.goto(BASE+'?policy=resale&case=2&extra=SECRET',wait_until='load')
        page.evaluate(STUB)
        click('[data-companion-toggle]')
        for i,question in enumerate((first,second)):
            preview(question)
            expect(append).to_have_count(0)
            prior=send()
            preview(follow)
            expect(append).to_have_count(1)
            assert append.bounding_box()['height']>=39
            capture(f'{i}-independent')
            click('[data-policy-append]')
            expect(note).to_contain_text(prior['question'])
            expect(note).to_contain_text(follow.replace('？','?'))
            assert len(packets())==i*2+1
            capture(f'{i}-combined')
            click('[data-policy-append]')
            expect(note).to_have_text(follow.replace('？','?'))
            click('[data-policy-append]')
            current=send()
            assert ('越南' in current['question'])==(i==0)
            assert ('马来西亚' in current['question'])==(i==1)
        assert len(packets())==4 and packets()[1]!=packets()[3]
        preview(first)
        send('current')
        click('[data-companion-toggle]')
        click('[data-companion-toggle]')
        preview(follow)
        expect(append).to_have_count(0)
        option('edit')
        expect(field).to_have_value(follow)
        preview(second)
        send()
        field.fill('我们是虚构样品有限公司，报价十万元')
        click('[data-companion-send]')
        expect(last.locator('.companion-answer')).to_contain_text('只留在本机')
        preview(follow)
        expect(append).to_have_count(0)
        option('edit')
        long='要核实进口商的资料和原产地证明。'*10
        preview(long)
        send()
        preview('还要提供进口产品的生产证明吗？'*10)
        click('[data-policy-append]')
        expect(append).to_be_disabled()
        expect(append).to_contain_text('300')
        capture('length-limit')
        option('edit')
        assert len(packets())==7
        capture('draft')
    except Exception:
        page.screenshot(path=folder/'failure.png',animations='disabled')
        raise
    finally:
        result={'width':width,'checks':cases,'outsideOrTurn':attempts,'errors':errors,
            'packets':page.evaluate('window.verifiedPackets || []')}
        (folder/'checks.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),'utf8')
        page.goto('about:blank')
        page.context.unroute_all(behavior='wait')
        page.context.close()
    assert not attempts and not errors
    print('PASS',width,len(cases),'screens',len(result['packets']),'local mocks',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widths',type=int,nargs='+',default=[320,390,1440])
    parser.add_argument('--proof-dir',type=Path,required=True)
    args=parser.parse_args()
    args.proof_dir.mkdir(parents=True,exist_ok=False)
    inputs=CHECK['signature']()
    (args.proof_dir/'inputs.json').write_text(json.dumps(inputs,indent=2),'utf8')
    with sync_playwright() as p:
        b=p.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        for w in args.widths:
            probe(b,w,args.proof_dir/str(w))
        b.close()
    assert inputs==CHECK['signature']()
