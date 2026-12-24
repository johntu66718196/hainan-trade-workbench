"""专业台助手展开时检查真实焦点、菜单、费用预览、回到原单与缩放。仅白名单虚构订单。"""
import argparse
from datetime import datetime
from pathlib import Path
import runpy
import json
from playwright.sync_api import expect, sync_playwright
from isolated_browser_cleanup import close_isolated_context

helper=runpy.run_path(str(Path(__file__).with_name('test-companion-edit-review.py')))
qa=helper['qa']
BASE=qa['BASE']


def verify(p,folder,data):
    toggle=p.locator('[data-companion-toggle]')
    draft=p.locator('#companion-question')
    menu=p.locator('[data-order-bar] summary')
    reset=p.locator('.companion-window-reset')
    def assert_open():
        expect(toggle).to_have_attribute('aria-expanded','true')
        expect(draft).to_be_visible()
    def open_helper():
        if toggle.get_attribute('aria-expanded')!='true':
            toggle.click()
        assert_open()
    def readable(loc,label,scroll=True):
        if scroll:
            loc.scroll_into_view_if_needed()
        loc.click(trial=True,timeout=3000)
        hit=loc.evaluate("""node=>{
            const b=node.getBoundingClientRect(),c=b.y+b.height/2;
            return {left:b.left,top:b.top,width:b.width,height:b.height,
              hits:[.1,.3,.5,.7,.9].map(k=>node.contains(document.elementFromPoint(b.x+b.width*k,c))),
              fits:document.documentElement.scrollWidth<=innerWidth+1,
              layout:document.body.dataset.deskAssistant};
        }""")
        data['hits'][label]=hit
        assert all(hit['hits']) and hit['fits'],(label,hit)
        assert_open()
    def check_correction_text(control,label):
        # 顶部按钮可能盖住数字上半部，即使横向中线五个点均可点击。
        measured=control.evaluate("""input=>{
            const title=input.closest('label.field').querySelector('span');
            const note=document.getElementById(input.getAttribute('aria-describedby'));
            const test=(node,box)=>[.2,.5,.8].map(y=>[.1,.3,.5,.7,.9].map(x=>
                node.contains(document.elementFromPoint(box.left+x*box.width,box.top+y*box.height))));
            function lines(node){
                const range=document.createRange();
                range.selectNodeContents(node);
                return [...range.getClientRects()].filter(b=>b.width&&b.height).map(b=>test(node,b));
            }
            const b=input.getBoundingClientRect(),style=getComputedStyle(input);
            const canvas=document.createElement('canvas').getContext('2d');
            canvas.font=style.fontSize+' '+style.fontFamily;
            const size=parseFloat(style.fontSize);
            const digits={left:b.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft)-input.scrollLeft,
                top:b.top+(b.height-size)/2,width:canvas.measureText(input.value).width,height:size};
            return {title:title.innerText,value:input.value,notice:note.innerText,
                titleHits:lines(title),noticeHits:lines(note),fieldHits:[test(input,b)],amountHits:[test(input,digits)]};
        }""")
        data.setdefault('correctionText',{})[label]=measured
        assert '主张自产扣除金额' in measured['title'] and measured['value']=='600000',measured
        assert '本行上限 ¥500,000。 本行扣除 ¥0。' in measured['notice'],measured
        for key in ('titleHits','fieldHits','amountHits','noticeHits'):
            lines=measured[key]
            assert lines and all(all(row) for area in lines for row in area),(label,key,lines)
    def screen(label):
        p.screenshot(path=folder/(label+'.png'),animations='disabled')
    def check_menu(label,target):
        menu.scroll_into_view_if_needed()
        menu.click()
        links=p.locator('[data-order-bar] nav a')
        expect(links.first).to_be_visible()
        for index in range(links.count()):
            link=links.nth(index)
            readable(link,label+'-'+link.inner_text(),False)
        screen(label)
        p.locator('[data-order-bar] nav a[href$="#'+target+'"]').click()
        p.wait_for_url('**/desk.html*#'+target)
    p.goto(BASE+'desk.html#home',wait_until='load')
    p.locator('[data-act="new"]:visible').first.click()
    p.locator('#newName').fill('虚构制品 QA033')
    p.locator('#newCompany').fill('虚构企业')
    p.locator('#newForm button').click()
    p.locator('#liveTax').wait_for(state='attached')
    if not p.locator('[data-bind=sale]').is_visible():
        p.locator('[data-dview=form]:visible').first.click()
    p.locator('[data-bind=sale]').fill('2000000')
    for i in range(2):
        p.locator('[data-act=addMat]').click()
        p.locator(f'[data-bind="materials.{i}.kind"]').wait_for()
    p.locator('[data-bind="materials.0.amount"]').fill('1000000')
    p.locator('[data-bind="materials.1.kind"]').select_option('domestic')
    p.locator('[data-bind="materials.1.taxBasis"]').select_option('net')
    p.locator('[data-bind="materials.1.amount"]').fill('500000')
    error=p.locator('[data-bind="materials.1.localAmount"]')
    error.fill('600000')
    open_helper()
    draft.fill('这条未发送的核对问题保留')
    target='[data-domestic-fix="f-materials-1-localAmount"]'
    expect(p.locator(target)).to_have_count(2)
    local=p.locator('[data-domestic-row="materials.1"] button[data-local-fix]'+target)
    summary=p.locator('#liveTax .domestic-problems button'+target)
    expect(local).to_have_text('更正本行扣除金额 →')
    expect(summary).to_contain_text('料件 2 · 自产扣除金额不能超过本行不含税采购额')
    # 同一个字段有两处纠错入口，分别命中、实点并检查页面自己完成定位。
    for fix,label,field_label in [(local,'本行错误','本行超额输入框'),(summary,'汇总错误','超额输入框')]:
        expect(fix).to_have_count(1)
        readable(fix,label)
        screen('01-'+label)
        fix.click()
        expect(error).to_be_focused()
        expect(error).to_be_in_viewport(ratio=1)
        # 更正时页面平滑滚动，金额进入视口时标题可能还在上沿外。
        expect(error.locator('xpath=../span')).to_be_in_viewport(ratio=1)
        expect(error).to_have_attribute('aria-invalid','true')
        check_correction_text(error,field_label)
        readable(error,field_label,False)
        expect(draft).to_have_value('这条未发送的核对问题保留')
        screen('01-'+field_label)
    screen("01-核对单据")
    expect(draft).to_have_value('这条未发送的核对问题保留')
    error.fill('200000')
    expect(error).to_have_attribute('aria-invalid','false')
    expect(p.locator(target+':visible')).to_have_count(0)
    details=p.locator('summary').filter(has_text='上下游保税累计').first
    readable(details,'累计入口')
    details.click()
    p.locator('[data-bind="cumulative.enabled"]').check()
    readable(p.locator('[data-act="addUp"]'),'上游料件入口')
    p.locator('[data-bind="cumulative.enabled"]').uncheck()
    check_menu('02-明细菜单','routes')
    open_helper()
    draft.fill('成本核对中的草稿，暂不发送')
    p.locator('input[name="routeCompare"][value="island"]').check()
    box=p.locator('[data-cost-query]')
    box.fill('海南这批运费报价1.8万元')
    preview=p.locator('[data-cost-preview]')
    readable(preview,'预览成本')
    preview.click()
    side=p.locator('[data-cost-side]').filter(has_text='海南享惠方案')
    readable(side,'选享惠方案')
    side.click()
    expect(p.locator('[data-cost-result]')).to_contain_text('18,000')
    apply=p.locator('[data-cost-apply]')
    readable(apply,'确认金额')
    screen('03-预览费用')
    expect(draft).to_have_value('成本核对中的草稿，暂不发送')
    reset.click()
    expect(p.locator('#tariff-companion')).to_have_attribute('data-window-sized','true')
    expect(draft).to_have_value('成本核对中的草稿，暂不发送')
    reset.click()
    expect(reset).to_have_text('放大')
    readable(apply,'还原后可确认')
    apply.click()
    expect(draft).to_have_value('成本核对中的草稿，暂不发送')
    toggle.click()
    for key in ('baseMaterial','hMaterial'):
        money=p.locator('[data-bind="route.'+key+'"]')
        if not money.is_visible():
            money.locator('xpath=ancestor::details[1]').locator(':scope > summary').click()
        money.fill('1500000000.99')
        money.press('Tab')
    table=p.locator('#liveRoutes .cost-breakdown')
    expect(table).to_contain_text('1,500,000,000.99')
    table.scroll_into_view_if_needed()
    table.focus()
    def geometry():
        return table.evaluate("""n=>{
          const r=n.getBoundingClientRect(),a=document.getElementById('tariff-companion').getBoundingClientRect();
          const points=[...n.querySelectorAll('tbody th,tbody td:last-child')].map(cell=>{
            const b=cell.getBoundingClientRect();
            return [.1,.5,.9].every(k=>cell.contains(document.elementFromPoint(b.x+k*b.width,b.y+b.height/2)));
          });
          return {points,scroll:n.scrollLeft,max:n.scrollWidth-n.clientWidth,blocked:a.bottom>r.top&&a.top<r.bottom&&a.left<r.right,
            scale:visualViewport.scale,viewport:innerWidth,width:document.documentElement.scrollWidth};
        }""")
    for _ in range(6):p.keyboard.press('ArrowRight')
    p.wait_for_timeout(250)
    right=data['costRight']=geometry()
    assert right['scroll']==right['max'] and all(right['points']) and not right['blocked'],right
    assert right['width']<=right['viewport']+1
    screen('03b-成本表键盘横滚')
    for _ in range(6):p.keyboard.press('ArrowLeft')
    p.wait_for_timeout(250)
    assert geometry()['scroll']==0
    b=table.bounding_box()
    p.mouse.move(b['x']+b['width']/2,b['y']+b['height']/2)
    p.mouse.wheel(600,0)
    p.wait_for_timeout(250)
    wheel=data['costWheel']=geometry()
    assert wheel['scroll']==wheel['max'] and all(wheel['points']),wheel
    session=p.context.new_cdp_session(p)
    session.send('Emulation.setPageScaleFactor',{'pageScaleFactor':1.5})
    p.wait_for_function('visualViewport.scale>1.4')
    zoom=data['costZoom']=geometry()
    assert not zoom['blocked']
    session.send('Emulation.setPageScaleFactor',{'pageScaleFactor':1})
    p.wait_for_function('visualViewport.scale<1.1')
    assert all(geometry()['points'])
    open_helper()
    expect(draft).to_have_value('成本核对中的草稿，暂不发送')
    report=p.locator('#page [data-act="report"]:visible').first
    readable(report,'成本页报告')
    screen('04-成本页报告')
    check_menu('05-成本页菜单','orders')
    open_helper()
    report=p.locator('#page [data-act="report"]:visible').first
    readable(report,'我的测算报告')
    screen('06-测算记录')
    toggle.click()
    expect(draft).to_be_hidden()
    p.goto(BASE+'?journey=new',wait_until='load')
    qa['COMMON']['skip_opening'](p)
    open_helper()
    assert p.locator('body').get_attribute('data-desk-assistant') is None
    toggle.click()
    expect(draft).to_be_hidden()
    qa['Run'](p,folder,data).start()
    entry=p.locator('#work [data-chain-open]').first
    entry.click()
    modal=p.locator('dialog.chain-dialog[open]')
    expect(modal).to_be_visible()
    modal.locator('[data-chain-do="next"]').click()
    expect(modal.locator('header span')).to_contain_text("2 /")
    screen('07-主线累计试算')
    modal.locator('header [data-chain-do="close"]').click()
    expect(modal).to_have_count(0)
    expect(entry).to_be_focused()
    expect(p.locator('#work')).to_contain_text('40%')
    assert p.locator('body').get_attribute('data-desk-assistant') is None
    assert all(check['ok'] for check in data['checks'])


def verify_default_window(p,folder,data):
    """在默认位置检查可见性，不能让自动滚动替用户找回被挡住的控件。"""
    width=p.viewport_size['width']
    if width!=390 and width<960:
        return
    header=p.locator('[data-companion-toggle]')
    field=p.locator('#companion-question')
    text='加工增值达到了30%还要核对什么？'
    def visible_points(loc):
        result=loc.evaluate("""el=>{
            const b=el.getBoundingClientRect();
            const hits=Array.from({length:10},(_,i)=>el.contains(document.elementFromPoint(b.x+b.width*(i+.5)/10,b.y+b.height/2)));
            return {hits,x:b.x+b.width/2,y:b.y+b.height/2,inside:b.top>=0&&b.left>=0&&b.bottom<=innerHeight&&b.right<=innerWidth};
        }""")
        assert result['inside'] and all(result['hits']),result
        return result
    if width==390:
        p.goto(BASE+'desk.html#home',wait_until='load')
        if header.get_attribute('aria-expanded')!='true':
            header.tap()
        field.fill(text)
        header.tap()
        expect(header).to_have_attribute('aria-expanded','false')
        data['shortWindows']=[]
        for w,h in [(390,460),(390,380),(844,390),(390,650)]:
            p.set_viewport_size(dict(width=w,height=h))
            if header.get_attribute('aria-expanded')!='true':
                header.tap()
            expect(header).to_have_attribute('aria-expanded','true')
            expect(field).to_have_value(text)
            entry=visible_points(field)
            send=visible_points(p.locator('[data-companion-send]'))
            p.touchscreen.tap(entry['x'],entry['y'])
            expect(field).to_be_focused()
            expect(field).to_have_value(text)
            data['shortWindows'].append(dict(width=w,height=h,entry=entry,send=send))
            p.screenshot(path=folder/f'08-输入与发送-{w}-{h}.png',animations='disabled')
        return
    p.goto(BASE+'?policy=processing',wait_until='load')
    consult=p.locator('.pg-consult > summary')
    expect(consult).to_have_text('去哪里问，怎么问？')
    if header.get_attribute('aria-expanded')!='true':
        header.click()
    field.fill(text)
    consult.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    point=data['consultWithHelper']=visible_points(consult)
    p.mouse.click(point['x'],point['y'])
    expect(p.locator('.pg-consult')).to_have_attribute('open','')
    expect(header).to_have_attribute('aria-expanded','true')
    expect(field).to_have_value(text)
    p.screenshot(path=folder/'08-政策咨询与草稿.png',animations='disabled')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--proof-dir',type=Path,required=True)
    parser.add_argument('--widths',type=int,nargs='+',default=[1440,390,1280,960])
    args=parser.parse_args()
    out=args.proof_dir/datetime.now().strftime('layout-%Y%m%d-%H%M%S%f')
    print(out,flush=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        try:
            for width in args.widths:
                folder=out/str(width)
                folder.mkdir(parents=True)
                data=dict(width=width,hits={},steps=[],checks=[],orders=[],errors=[],passed=False)
                p=qa["QUOTE"]["isolated_page"](browser,width,BASE,data["errors"])
                p.context.route("**/*",helper["local"])
                p.set_default_timeout(6500)
                try:
                    verify(p,folder,data)
                    verify_default_window(p,folder,data)
                    data["passed"]=True
                except Exception:
                    p.screenshot(path=folder/'failure.png')
                    raise
                finally:
                    close_isolated_context(p.context,data['errors'])
                    data['passed']=data['passed'] and not data['errors']
                    (folder/'checks.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),'utf-8')
                assert data['passed'],data['errors']
                print(width,len(data['hits']),"passed",flush=True)
        finally:
            browser.close()


if __name__=='__main__':
    main()
