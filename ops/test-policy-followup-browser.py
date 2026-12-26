"""在政策页核对公开问句单次直发与本机追问。成功答复仅为页面内存替身，不向任何地址投递问题。"""
import argparse
import unicodedata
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
    last = dock.locator('.companion-turn').last
    packets = lambda:page.evaluate('verifiedPackets')
    def click(sel):
        CHECK['click'](dock.locator(sel),width)
    def capture(name):
        assert not attempts and not errors,(attempts,errors)
        assert dock.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
        expect(review).to_have_count(0)
        page.screenshot(path=folder/(name+'.png'),animations='disabled')
        cases.append(name)
    def send(text):
        before=len(packets())
        field.fill(text)
        click('[data-companion-send]')
        expect(review).to_have_count(0)
        expect(last.locator('.companion-question')).to_have_text(text)
        expect(last.locator('.companion-answer')).to_have_text('仅供本机验证的回复')
        sent=packets()
        assert len(sent)==before+1
        row=sent[-1]
        assert row=={'scene':'other','kind':'resolve','question':unicodedata.normalize('NFKC',text)}
        assert not any(token in str(row) for token in ['SECRET','虚构','仅供本机验证的回复'])
        return row
    first='不在岛内卖了，进口零件原样出口到越南，要先办什么手续？'
    second='换成出口到马来西亚，进口商还要准备哪些材料？'
    follow='那边的进口商还要准备哪些材料？'
    try:
        page.goto(BASE+'?policy=resale&case=2&extra=SECRET',wait_until='load')
        page.evaluate(STUB)
        click('[data-companion-toggle]')
        expect(dock.locator('#companion-scope')).to_be_visible()
        for i,question in enumerate((first,second)):
            send(question)
            capture(f'{i}-independent')
            current=send(follow)
            assert '越南' not in current['question'] and '马来西亚' not in current['question']
            capture(f'{i}-standalone')
        assert len(packets())==4 and packets()[1]==packets()[3]
        click('[data-companion-toggle]')
        click('[data-companion-toggle]')
        send(follow)
        field.fill('我们是虚构样品有限公司，报价十万元')
        click('[data-companion-send]')
        expect(last.locator('.companion-answer')).to_contain_text('只留在本机')
        assert len(packets())==5
        send(follow)
        send('要核实进口商的资料和原产地证明。'*10)
        send('还要提供进口产品的生产证明吗？'*10)
        capture('separate-lengths')
        field.fill('要核实进口商的资料和原产地证明。'*22)
        click('[data-companion-send]')
        expect(last.locator('.companion-answer')).to_contain_text('只留在本机')
        assert len(packets())==8
        capture('length-limit')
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
