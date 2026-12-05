"""Exercise the floating chat window with real mouse, keyboard and emulated touch input."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def rectangle(locator):
    assert locator.is_visible()
    return {k:round(v,1) for k,v in locator.bounding_box().items()}


def same(actual, expected):
    assert all(abs(actual[k]-expected[k]) < 2 for k in expected), (actual,expected)


def shown(page):
    window = page.locator('#tariff-companion')
    header = window.locator('[data-companion-toggle]')
    if header.get_attribute('aria-expanded') != 'true':
        header.click()
    expect(header).to_have_attribute('aria-expanded','true')
    return window, header


def within_view(page, window):
    viewport = page.evaluate('''() => {
        const {offsetLeft:x, offsetTop:y, width, height} = visualViewport;
        return {x,y,width,height};
    }''')
    box = rectangle(window)
    for coordinate, extent in [('x','width'),('y','height')]:
        assert box[coordinate] >= viewport[coordinate]-1, (box,viewport)
        assert box[coordinate]+box[extent] <= viewport[coordinate]+viewport[extent]+1, (box,viewport)
    return box


def mouse_drag(page, control, dx, dy):
    r = rectangle(control)
    x, y = r['x']+r['width']/2, r['y']+r['height']/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+dx,y+dy,steps=8)
    page.mouse.up()


def touch_drag(session, control, dx, dy):
    r = rectangle(control)
    x, y = int(r['x']+r['width']/2), int(r['y']+r['height']/2)
    def touch(event, points):
        session.send('Input.dispatchTouchEvent', {'type':event,'touchPoints':points})
    touch('touchStart',[{'x':x,'y':y}])
    for i in range(1,7):
        touch('touchMove',[{'x':x+dx*i/6,'y':y+dy*i/6}])
    touch('touchEnd',[])


def screen(page, proof, name):
    if proof:
        page.screenshot(path=str(proof/(name+'.png')),animations='disabled')


def desktop(browser, base, proof):
    ctx=browser.new_context(viewport={'width':1440,'height':900},reduced_motion='reduce')
    page=ctx.new_page()
    errors=[]
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base)
    panel,header=shown(page)
    start=rectangle(panel)
    mouse_drag(page,panel.locator('[data-resize=nw]'),-190,-90)
    large=within_view(page,panel)
    assert large['width'] > start['width']+180 and large['height'] > start['height']+80, (start,large)
    mouse_drag(page,header,-240,-78)
    moved=within_view(page,panel)
    assert moved['x'] < large['x']-220 and moved['y'] < large['y']-60, (large,moved)
    same({'width':moved['width'],'height':moved['height']},{'width':large['width'],'height':large['height']})
    expect(header).to_have_attribute('aria-expanded','true')
    field=panel.locator('textarea')
    field.fill('采购金托是什么意思')
    field.press('Home')
    field.press('ArrowRight')
    same(rectangle(panel),moved)
    header.click()
    expect(field).to_be_hidden()
    header.click()
    same(rectangle(panel),moved)
    expect(field).to_have_value('采购金托是什么意思')
    screen(page,proof,'桌面拖放后')
    for suffix,scene in [('?lookup=1','trade'),('?classroom=1','classroom'),('desk.html','desk')]:
        page.goto(base+suffix)
        panel,header=shown(page)
        expect(panel).to_have_attribute('data-scene',scene)
        same(rectangle(panel),moved)
    page.reload()
    panel,header=shown(page)
    same(rectangle(panel),moved)
    panel.locator('[data-resize=nw]').focus()
    page.keyboard.press('ArrowLeft')
    assert rectangle(panel)['width'] > moved['width']+10
    header.focus()
    shifted=rectangle(panel)
    page.keyboard.press('ArrowLeft')
    assert rectangle(panel)['x'] < shifted['x']-10
    page.keyboard.press('Home')
    expect(panel).not_to_have_attribute('data-window-sized','true')
    panel.get_by_role('button',name='放大聊天窗口',exact=False).click()
    assert rectangle(panel)['width'] > 1300
    page.set_viewport_size({'width':750,'height':440})
    within_view(page,panel)
    panel.get_by_role('button',name='恢复默认大小和位置').click()
    expect(panel).not_to_have_attribute('data-window-sized','true')
    assert not errors,errors
    ctx.close()
    return {'initial':start,'resized':large,'moved':moved,'branchAndReload':True,'keyboardAndReset':True}


def mobile(browser, base, proof):
    ctx=browser.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    page=ctx.new_page()
    page.goto(base)
    panel,header=shown(page)
    start=rectangle(panel)
    session=ctx.new_cdp_session(page)
    touch_drag(session,panel.locator('[data-resize=nw]'),62,-74)
    resized=within_view(page,panel)
    assert resized['width'] < start['width']-55 and resized['height'] > start['height']+65, (start,resized)
    touch_drag(session,header,-36,-55)
    moved=within_view(page,panel)
    assert moved['x'] < resized['x']-30 and moved['y'] < resized['y']-45
    field=panel.locator('textarea')
    field.fill('我这批货卖到内地')
    page.set_viewport_size({'width':390,'height':380})
    small=within_view(page,panel)
    within_view(page,field)
    expect(field).to_have_value('我这批货卖到内地')
    screen(page,proof,'手机可用高度缩小后')
    page.set_viewport_size({'width':390,'height':844})
    same(rectangle(panel),moved)
    session.send('Emulation.setPageScaleFactor',{'pageScaleFactor':1.5})
    page.wait_for_function('visualViewport.scale>1.4')
    page.wait_for_timeout(80)
    within_view(page,panel)
    within_view(page,field)
    session.send('Emulation.setPageScaleFactor',{'pageScaleFactor':1})
    page.wait_for_function('visualViewport.scale<1.1')
    page.wait_for_function('width => Math.abs(document.querySelector("#tariff-companion").getBoundingClientRect().width - width) < 2', arg=moved['width'])
    same(rectangle(panel),moved)
    screen(page,proof,'手机拖放后')
    ctx.close()
    return {'initial':start,'resized':resized,'reducedViewport':small,'zoomAndInput':True}


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('url')
    p.add_argument('--proof',type=Path)
    args=p.parse_args()
    if args.proof:args.proof.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge')
        result={'desktop':desktop(browser,args.url.rstrip('/')+'/',args.proof),
                'mobile':mobile(browser,args.url.rstrip('/')+'/',args.proof)}
        browser.close()
    if args.proof:
        (args.proof/'窗口实测.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(result))

