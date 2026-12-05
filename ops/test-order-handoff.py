"""Verify a reviewer's JSON round trip and printable case sheet in independent Chrome profiles."""
import argparse
import json
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

KEY='hainan_trade_desk_v16'
SETUP="""() => {
  const key='hainan_trade_desk_v16', o={id:'ui-handoff',product:'椰汁',company:'椰树集团',sale:'5000',quantity:'',spec:'',destination:'',materials:[],checks:{},receipt:'none',route:{baseLabel:'上海'},options:{},tasks:[],history:[],demo:false};
  const name='椰树集团海南椰汁饮料有限公司';
  const d=HainanOrderDraft.install(o,{ok:true,subject:{company:o.company,product:o.product},mode:'partial',sources:[{id:'S1',title:'本地交接测试资料',url:'https://example.org/test-evidence',detail:'测试正文中的主体为'+name+'。'}],companyCandidates:[{name,sourceIds:['S1']}],processes:[{name:'榨汁'},{name:'灌装'}],conditions:[{name:'核查本批工序'}],materials:[{name:'椰肉'}],questions:['实际生产主体是谁？']}).order;
  const result=HainanOrderDraft.decide(d,'spec',{action:'choose'});
  localStorage.setItem(key,JSON.stringify({active:o.id,version:'1.1',orders:[result.order]}));
}"""
def current(page):
    return page.evaluate("(key)=>{const s=JSON.parse(localStorage.getItem(key));return s.orders.find(o=>o.id===s.active)}",KEY)
def save(page,path,button):
    with page.expect_download() as info:button.click()
    info.value.save_as(path)
    return json.loads(path.read_text(encoding='utf-8'))
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url',default='http://127.0.0.1:8765/')
    args=parser.parse_args();url=args.url.rstrip('/')+'/'
    with tempfile.TemporaryDirectory() as td,sync_playwright() as pw:
        folder=Path(td);browser=pw.chromium.launch(channel='chrome',headless=True)
        send=browser.new_context(viewport={'width':1480,'height':950},accept_downloads=True)
        receive=browser.new_context(viewport={'width':1480,'height':950},accept_downloads=True)
        a,b=send.new_page(),receive.new_page()
        errors=[]
        for page in (a,b):
            page.set_default_timeout(10000);page.on('pageerror',lambda exc:errors.append(str(exc)))
        a.goto(url+'#orders');a.evaluate(SETUP);a.reload()
        a.locator('[data-act="report"]').click()
        report=a.locator('dialog[open]');content=report.inner_text()
        for word in ['整单预测与专家复核选择','椰树集团海南椰汁饮料有限公司','3,846.15','本地交接测试资料','核查本批工序','待查','专家选择记录']:
            assert word in content,word
        a.emulate_media(media='print');pdf=a.pdf(format='A4')
        assert pdf.startswith(b'%PDF') and len(pdf)>2000
        a.emulate_media(media='screen')
        outgoing=folder/'first.json'
        cached=save(a,outgoing,report.locator('[data-act="export"]'))
        assert cached['version']=='1.6' and cached['release']==a.locator('html').get_attribute('data-release') and cached['review']['candidateCompany']=='椰树集团海南椰汁饮料有限公司'
        b.goto(url+'#orders');b.locator('#orderFile').set_input_files(outgoing);b.locator('#okImport').click()
        b.wait_for_url(lambda address:urlsplit(address).path.endswith('/desk.html') and urlsplit(address).fragment=='calc')
        row=b.locator('[data-did="company"]')
        row.wait_for(state='attached')
        for panel in (row,row.locator('.draft-confirm')):
            if not panel.evaluate('(node)=>node.open'):
                panel.locator(':scope > summary').click()
        row.locator('[data-dverified]').check()
        if row.locator('[data-dreplace]').count():row.locator('[data-dreplace]').check()
        row.locator('[data-devidence]').fill('集团专家对照本批销售合同')
        row.locator('[data-daction="confirm"]').click()
        assert current(b)['company']=='椰树集团海南椰汁饮料有限公司'
        b.goto(url+'#orders');returned=folder/'returned.json'
        payload=save(b,returned,b.locator('[data-act="export"]'))
        assert payload['review']['reviewed']==2 and payload['review']['confirmed']==1
        a.goto(url+'#orders');a.locator('#orderFile').set_input_files(returned)
        assert '复核副本' in a.locator('#okImport').inner_text()
        a.locator('#okImport').click();a.wait_for_url(lambda address:urlsplit(address).path.endswith('/desk.html') and urlsplit(address).fragment=='calc')
        imported=current(a)
        assert imported['reviewHandoff']['sourceOrderId']=='ui-handoff' and imported['id']!='ui-handoff'
        assert imported['orderDraft']['orderId']==imported['id']
        assert imported['company']=='椰树集团海南椰汁饮料有限公司'
        assert a.evaluate("(key)=>JSON.parse(localStorage.getItem(key)).orders.find(o=>o.id==='ui-handoff').company",KEY)=='椰树集团'
        a.locator('[data-da="undo"]').click()
        assert current(a)['company']=='椰树集团'
        assert not errors,errors
        print('PASS: printed evidence, options, 30% boundary, reviewer JSON handoff, same-ID fork, continued confirmation and undo.')
        browser.close()
if __name__=='__main__':
    main()

