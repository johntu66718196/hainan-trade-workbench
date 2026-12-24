"""验证公开核对单复制降级、打印隔离和 A4 字段。剪贴板和打印按钮仅用替身。"""
import argparse
from datetime import datetime
import json
from pathlib import Path
import runpy
import re

from playwright.sync_api import sync_playwright, expect
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
GUIDE = runpy.run_path(str(ROOT/'ops/test-policy-guide-browser.py'))
BASE = GUIDE['BASE']
# 不读写操作系统剪贴板，不调出真实打印机。
LOCAL_STUBS = """() => {
  window.probe = {copied:[], prints:0, deny:false};
  Object.defineProperty(navigator, 'clipboard', {value:{writeText: async text => {
      if (probe.deny) throw Error('不允许使用剪贴板');
      probe.copied.push(text);
  }}});
  window.print = () => {probe.prints++};
}"""


def flat(value):
    return re.sub(r'\s+', '', value)


def check_pdf(page, path, expected, links, other):
    page.pdf(path=path, format='A4', prefer_css_page_size=True)
    reader = PdfReader(path)
    assert len(reader.pages)==1, (path,len(reader.pages))
    sheet = reader.pages[0]
    assert abs(float(sheet.mediabox.width)-595)<2 and abs(float(sheet.mediabox.height)-842)<2
    output = flat(sheet.extract_text())
    for value in [*expected, '办前核对单', '公开依据']:
        assert flat(value) in output, (path,value)
    uris = {str(row.get_object().get('/A',{}).get('/URI','')) for row in sheet.annotations or []}
    assert uris == set(links), (path,uris,links)
    for label in [*other, 'SECRET', '我的测算', '问关税小助手', '复制核对单', '127.0.0.1']:
        assert flat(label) not in output, (path,label)
    return len(output)


def inspect(page, width, folder, results, pdf):
    page.goto(BASE+'?policy=buy&extra=SECRET', wait_until='load')
    page.evaluate(LOCAL_STUBS)
    rt = page.evaluate('window.HainanPolicyCases')
    assert len(rt['cases']) == 15
    cases = {t['id']:t for t in rt['cases']}
    copy = page.locator('[data-pg-copy]')
    manual = page.locator('.pg-consult textarea')
    notice = page.locator('[data-pg-status]')

    def press(selector):
        GUIDE['click'](page.locator(selector),width)

    for group, ids in GUIDE['GROUPS'].items():
        if group!='buy':
            press(f'[data-policy-to="{group}"]')
        for key in ids:
            t=cases[key]
            press(f'[data-policy-to="{key}"]')
            for i, option in enumerate(t['variants']):
                tag=key+'-'+str(i+1)
                if i:
                    press(f'[data-policy-case="{i}"]')
                expect(manual).to_be_hidden()
                expect(notice).to_have_text('')
                expect(page.locator('.pg-consult')).not_to_have_attribute('open','')
                press('.pg-consult summary')
                if not i:
                    page.locator('#companion-question').evaluate("el=>{el.value='待发 SECRET';el.dispatchEvent(new Event('input',{bubbles:true}))}")
                exp=[t['title'],t['scope'],t['lead'],option['label'],option['verdict'],option['detail'],option['next'],
                     option['contact'],option['ask'],option['prepare'],rt['checked']]
                if option.get('timing') and not option.get('timingInText'):
                    exp.append(option['timing'])
                urls=[rt['sources'][k]['url'] for k in option['refs']]
                labels=[rt['sources'][k]['label'] for k in option['refs']]
                channel = rt['channels'].get(option.get('channel'))
                contact = page.locator('.pg-consult .pg-channel')
                if channel:
                    urls.append(channel['url'])
                    labels += [channel['label'],channel['number']]
                    expect(contact).to_contain_text(channel['number'])
                    expect(contact.locator('a')).to_have_attribute('href',channel['url'])
                    expect(contact.locator('a')).to_have_attribute('referrerpolicy','no-referrer')
                else:
                    expect(contact).to_have_count(0)
                if option.get('singleWindow'):
                    urls.append(rt['singleWindow']['url'])
                    labels.append(rt['singleWindow']['label'])
                    expect(page.locator('.pg-consult .pg-window')).to_have_attribute('href',rt['singleWindow']['url'])
                page.evaluate('probe.deny=false')
                GUIDE['click'](copy,width)
                expect(notice).to_contain_text('已复制')
                expect(notice).to_contain_text(option['label'])
                expect(page.locator('.pg-consult .pg-for')).to_contain_text(option['label'])
                copied=page.evaluate('probe.copied.at(-1)')
                for value in exp+urls+labels:
                    assert value in copied,(tag,value)
                assert 'SECRET' not in copied and '127.0.0.1' not in copied
                other = [v['ask'] for j,v in enumerate(t['variants']) if j!=i]
                assert all(v not in copied for v in other)
                if i==0:
                    page.evaluate('probe.deny=true')
                    GUIDE['click'](copy,width)
                    expect(notice).to_contain_text('手动复制')
                    expect(manual).to_be_visible()
                    assert manual.input_value()==copied
                    assert manual.evaluate('e => e.readOnly && e.selectionStart===0 && e.selectionEnd===e.value.length')
                    if key in ['equipment','visits']:
                        page.screenshot(path=folder/f'fallback-{tag}.png',animations='disabled')
                press('[data-pg-print]')
                assert page.evaluate('probe.prints')==len(results)+1
                row={'id':tag,'refs':len(urls),'characters':len(copied),'manual':not i}
                if pdf:
                    row['pdf']=check_pdf(page, folder/f'{tag}.pdf',exp+labels,urls,other)
                results.append(row)
            press(f'.pg-trail [data-policy-to="{group}"]')
        press('.pg-trail [data-policy-to="home"]')
    assert page.evaluate('probe.copied.length')==len(results)==45


def run(browser,width,folder,pdf):
    folder.mkdir()
    results,errors,outside=[],[],[]
    report=dict(results=results,errors=errors,outside=outside,passed=False)
    page=GUIDE['STATIC']['isolated_page'](browser,width,BASE,errors)
    page.set_default_timeout(5000)
    page.on('request',lambda r:outside.append(r.url) if r.url.startswith(('http:','https:')) and not r.url.startswith(BASE) else None)
    try:
        inspect(page,width,folder,results,pdf)
        assert not errors and not outside,(errors,outside)
        report['passed']=True
    except Exception as exc:
        page.screenshot(path=folder/'failure.png',animations='disabled')
        report['failure']=str(exc)
        raise
    finally:
        page.goto('about:blank')
        page.context.unroute_all(behavior='wait')
        page.context.close()
        (folder/'checks.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf-8')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widths',type=int,nargs='+',default=[390,1440])
    parser.add_argument('--proof-dir',type=Path,default=ROOT/'artifacts'/('task030-prep-'+datetime.now().strftime('%Y%m%d-%H%M%S%f')))
    args=parser.parse_args()
    args.proof_dir.mkdir(parents=True,exist_ok=False)
    print(args.proof_dir,flush=True)
    start=GUIDE['signature']()
    (args.proof_dir/'inputs.json').write_text(json.dumps(start,indent=2),encoding='utf-8')
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        for width in args.widths:
            run(browser,width,args.proof_dir/str(width),True)
            print(f'PASS {width} / 45 public notes and PDFs / 15 manual clipboard fallbacks',flush=True)
        browser.close()
    assert GUIDE['signature']()==start,'修改产品后须重测'
