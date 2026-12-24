"""模拟专业台三种口径、逐行错误与问卷合计回传。仅静态白名单和虚构订单。"""
from pathlib import Path
from datetime import datetime
import runpy
import argparse
import json
from playwright.sync_api import expect, sync_playwright
from isolated_browser_cleanup import close_isolated_context

helper=runpy.run_path(str(Path(__file__).with_name("test-companion-edit-review.py")))
qa=helper["qa"]
BASE=qa["BASE"]


def check(p,folder,results):
    def field(key):
        return p.locator(f'[data-bind="{key}"]')
    def row(key):
        return field('materials.1.'+key)
    target='[data-domestic-fix="f-materials-1-localAmount"]'
    def check_fixes(label):
        material=p.locator('[data-domestic-row="materials.1"]')
        local=material.locator('button[data-local-fix]'+target)
        summary=p.locator('#liveTax .domestic-problems button'+target)
        issue=material.locator('[data-deduction-issue]')
        expect(p.locator(target)).to_have_count(2)
        expect(local).to_have_text('更正本行扣除金额 →')
        expect(summary).to_contain_text('料件 2 · 换另一虚构料件 · 自产扣除金额不能超过本行不含税采购额')
        expect(issue).to_contain_text('本行上限 ¥500,000。 本行扣除 ¥0。')
        expect(row('localAmount')).to_have_attribute('aria-describedby',issue.get_attribute('id'))
        for source,button in [('本行',local),('汇总',summary)]:
            expect(button).to_have_count(1)
            expect(button).to_be_visible()
            button.scroll_into_view_if_needed()
            goal={'07-超一元':645,'07a-超十万元':604}.get(label) if source=='本行' and p.viewport_size['width']==390 else None
            if goal:
                # 分别覆盖提示正文和可点击的头像栏。保留金额焦点，真实按下后才会触发失焦。
                box=button.bounding_box()
                p.mouse.move(170,390)
                p.mouse.wheel(0,round(box['y']+box['height']/2-goal))
                p.wait_for_function("""([el,y])=>{const r=el.getBoundingClientRect();
                    return Math.abs(r.y+r.height/2-y)<4 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                }""",arg=[button.element_handle(),goal])
                expect(row('localAmount')).to_be_focused()
            button.click(delay=120 if goal else 0)
            expect(row('localAmount')).to_be_focused()
            expect(row('localAmount')).to_be_in_viewport(ratio=1)
            expect(row('localAmount')).to_have_attribute('aria-invalid','true')
            # 不再手动滚动，直接核对纠正按钮实际定位后的可操作区域。
            hits=row('localAmount').evaluate("""field=>{
                const b=field.getBoundingClientRect();
                return [.1,.3,.5,.7,.9].map(k=>field.contains(document.elementFromPoint(b.x+b.width*k,b.y+b.height/2)));
            }""")
            assert all(hits),(label,source,hits)
            results.setdefault('fixes',[]).append(dict(label=label,source=source,field=row('localAmount').get_attribute('id'),hits=hits))
            p.screenshot(path=folder/(label+'-'+source+'定位.png'),animations='disabled')
    def stage(label,rate,amount="¥0",shot=False):
        live=p.locator('#liveTax')
        expect(live.get_by_text('加工增值率',exact=True).locator('xpath=following-sibling::dd[1]')).to_have_text(rate)
        expect(live.get_by_text('已计入的自产扣除',exact=True).locator('xpath=following-sibling::dd[1]')).to_have_text(amount)
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        box=p.locator('[data-domestic-row="materials.1"]')
        if shot:
            row('localAmount').scroll_into_view_if_needed()
            p.screenshot(path=folder/(label+'.png'),animations='disabled')
        results['steps'].append(dict(label=label,rate=rate,amount=amount,row=box.inner_text(),summary=live.inner_text()))
    p.goto(BASE+"desk.html#home", wait_until="load")
    p.locator('[data-act="new"]:visible').first.click()
    p.locator('#newName').fill("虚构包装制品测试")
    p.locator('#newCompany').fill("虚构企业")
    p.locator('#newForm button').click()
    expect(p.locator('#liveTax')).to_be_attached()
    if not field('sale').is_visible():
        p.locator('[data-dview="form"]:visible').first.click()
    field('sale').fill('2000000')
    for index in range(2):
        p.locator('[data-act="addMat"]:visible').first.click()
        field(f'materials.{index}.kind').wait_for()
    row('kind').select_option('domestic')
    field('materials.0.amount').fill('1000000')
    row('amount').fill('565000')
    expect(row('taxBasis')).to_have_value('unknown')
    stage("01-未知","待核算")
    row('taxBasis').select_option('gross')
    stage("02-缺税率","待核算")
    row('vatRate').fill('13')
    row('localAmount').fill('200000')
    row('batch').fill('虚构批次-QA')
    row('proof').fill('虚构凭证-QA')
    row('registryStatus').select_option('notFound')
    stage("03-未自核","33.33%")
    row('recognized').check()
    stage("04-查无有另证","53.85%","¥200,000",True)
    field('sale').fill('1850000')
    row('vatRate').fill('13.0')
    row('amount').fill('565000.00')
    row('localAmount').fill('200000.00')
    row('batch').fill(' 虚构批次-QA ')
    expect(row('recognized')).to_be_checked()
    stage("04a-改售价与等值输入","42.31%","¥200,000")
    row('name').fill('换另一虚构料件')
    expect(row('recognized')).not_to_be_checked()
    expect(row('proof')).to_have_value('虚构凭证-QA')
    stage("04b-新料件须重核","23.33%",shot=True)
    row('recognized').check()
    row('batch').fill('新批次-QA')
    expect(row('recognized')).not_to_be_checked()
    stage("04c-新批次须重核","23.33%")
    row('recognized').check()
    new_date='2026-11-17' if field('businessDate').input_value()!='2026-11-17' else '2026-11-18'
    field('businessDate').fill(new_date)
    expect(row('recognized')).not_to_be_checked()
    stage("04d-新日期须重核","23.33%")
    row('recognized').check()
    row('amount').fill('678000')
    expect(row('recognized')).not_to_be_checked()
    stage("04e-新金额须重核","15.63%")
    row('amount').fill('565000')
    expect(row('recognized')).not_to_be_checked()
    field('sale').fill('2000000')
    row('recognized').check()
    row('kind').select_option('import')
    expect(row('proof')).to_have_value('')
    row('proof').fill('虚构进口依据')
    row('kind').select_option('domestic')
    expect(row('proof')).to_have_value('虚构凭证-QA')
    expect(row('recognized')).not_to_be_checked()
    stage("04f-切换来源","33.33%")
    row('recognized').check()
    row('proof').fill('未查询到有效认定码')
    expect(row('recognized')).not_to_be_checked()
    stage("05-仅查无不得扣","33.33%")
    row('proof').fill('虚构认定码-QA')
    row('recognized').check()
    row('localAmount').fill('500000')
    expect(row('recognized')).not_to_be_checked()
    stage("05a-改扣除额须重核","33.33%")
    row('recognized').check()
    stage("06-全额扣","100.00%","¥500,000")
    row('localAmount').fill('500001')
    stage("07-超一元","待核算",shot=True)
    expect(row('localAmount')).to_have_attribute('aria-invalid','true')
    check_fixes('07-超一元')
    row('localAmount').fill('600000')
    stage("07a-超十万元","待核算")
    check_fixes('07a-超十万元')
    row('localAmount').fill('200000')
    expect(row('localAmount')).to_have_attribute('aria-invalid','false')
    # 金额纠正后旧的自核已失效，留给用户的重新核对提示仍指向同一字段。
    expect(p.locator('[data-domestic-row="materials.1"] [data-local-fix]')).to_be_hidden()
    expect(row('recognized')).not_to_be_checked()
    review=p.locator('#liveTax .domestic-problems button'+target)
    expect(review).to_have_count(1)
    expect(review).to_have_text('料件 2 · 换另一虚构料件 · 自产扣除待重新核对 →')
    stage('07b-纠正后待重新自核','33.33%')
    review.click()
    expect(row('localAmount')).to_be_focused()
    expect(row('localAmount')).to_be_in_viewport(ratio=1)
    row('recognized').check()
    expect(p.locator(target+':visible')).to_have_count(0)
    stage("08-纠正","53.85%","¥200,000")
    p.reload(wait_until='load')
    if not field('sale').is_visible():
        p.locator('[data-dview="form"]:visible').first.click()
    expect(row('recognized')).to_be_checked()
    stage("08a-原单重载保留","53.85%","¥200,000")
    row('vatRate').fill('')
    expect(row('recognized')).not_to_be_checked()
    stage("09-清税率","待核算")
    expect(row('vatRate')).to_have_attribute('aria-invalid','true')
    p.locator('[data-domestic-fix="f-materials-1-vatRate"]').click()
    expect(row('vatRate')).to_be_focused()
    row('taxBasis').select_option('net')
    expect(row('recognized')).not_to_be_checked()
    row('amount').fill('500000')
    stage("10-切换未税","33.33%")
    row('recognized').check()
    stage("11-未税自核","53.85%","¥200,000")
    row('taxBasis').select_option('gross')
    expect(row('vatRate')).to_have_value('')
    stage("12-转回含税","待核算")
    p.reload(wait_until='load')
    if not field('sale').is_visible():
        p.locator('[data-dview="form"]:visible').first.click()
    expect(row('taxBasis')).to_have_value('gross')
    stage("13-刷新保留","待核算")
    run=qa['Run'](p,folder,results)
    oid=run.start()
    original=p.url
    p.goto(BASE+'desk.html?order='+oid+'#calc',wait_until='load')
    expect(p.locator('#liveTax')).to_be_attached()
    if not field('sale').is_visible():
        p.locator('[data-dview="form"]:visible').first.click()
    aggregate=p.locator('[data-domestic-row]').filter(has_text='问卷带入')
    expect(aggregate).to_be_visible()
    expect(aggregate.locator('[data-bind$=".taxBasis"]')).to_have_count(0)
    expect(aggregate.locator('[data-bind$=".vatRate"]')).to_have_count(0)
    expect(aggregate).to_contain_text('100,000')
    p.goto(original,wait_until='load')
    expect(qa['COMMON']['main_value'](p,3,'domestic')).to_have_value('100000')
    results['steps'].append(dict(label='14-问卷合计往返',net='100000'))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--proof-dir',type=Path,required=True)
    parser.add_argument('--widths',type=int,nargs='+',default=[1440,390])
    args=parser.parse_args()
    out=args.proof_dir/datetime.now().strftime('desk-%Y%m%d-%H%M%S%f')
    print(out,flush=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        try:
            for width in args.widths:
                folder=out/str(width)
                folder.mkdir(parents=True)
                data=dict(width=width,steps=[],errors=[],orders=[],checks=[],passed=False)
                p=qa["QUOTE"]["isolated_page"](browser,width,BASE,data["errors"])
                p.context.route("**/*",helper["local"])
                p.set_default_timeout(7000)
                try:
                    check(p,folder,data)
                    assert all(item['ok'] for item in data['checks'])
                    data["passed"]=True
                except Exception:
                    p.screenshot(path=folder/'failure.png')
                    raise
                finally:
                    close_isolated_context(p.context,data['errors'])
                    data['passed']=data['passed'] and not data['errors']
                    (folder/'checks.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),'utf-8')
                assert data['passed'],data['errors']
                print(width,len(data['steps']),"passed",flush=True)
        finally:
            browser.close()


if __name__=='__main__':
    main()
