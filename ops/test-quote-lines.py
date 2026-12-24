"""Exercise incomplete quotes, exact thresholds and individually priced import duties in the public UI."""
import argparse
import json
import runpy
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

from condition_step_ui import reveal_condition
from document_step_ui import show_document_field, show_in_details
from quote_step_ui import reveal_duty_field, reveal_quote_field


def exercise(browser, url, width, folder):
    page = browser.new_page(locale='zh-CN', viewport={'width': width, 'height': 900}, reduced_motion='reduce')
    page.set_default_timeout(10000)
    errors, requests, evidence = [], [], {}
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda req: requests.append(req.post_data or '') if req.method == 'POST' and '/api/' in req.url else None)

    def next_page(index):
        page.locator('button[data-action=next]:visible').first.click()
        expect(page.locator('body')).to_have_attribute('data-page', str(index))

    def go(index):
        page.locator(f'button[data-step="{index}"]').click()
        expect(page.locator('body')).to_have_attribute('data-page', str(index))
        if index == 7:
            page.locator('details.quote-compare:not([open]) > summary').click()

    def amount(key, value):
        field = page.locator(f'[data-value="{key}"]')
        for ancestor in field.locator('xpath=ancestor::details').all():
            if not ancestor.evaluate('el=>el.open'):
                ancestor.locator(':scope > summary').click()
        field.fill(str(value))
        field.press('Tab')

    def row(index, values):
        for key, value in values.items():
            field = show_document_field(page.locator(f'[data-line-num="{index}"][data-line-field="{key}"]'))
            if field.evaluate("el=>el.tagName") == "SELECT":
                field.select_option(str(value))
            else:
                field.fill(str(value))
            field.press('Tab')

    page.goto(url.rstrip('/') + '/?journey=1')
    page.locator('#story').fill('苏州灯具厂拟在海南把进口光源和电源驱动板组装成商用舞台灯，销往苏州。')
    page.locator('#story').press('Enter')
    mainland = page.locator('[data-flow=mainland]')
    if mainland.get_attribute('aria-pressed') != 'true':
        mainland.click()
    next_page(2)
    show_in_details(page.locator('[data-document-mode=unit]')).click()
    row(0, {'unitPrice':500, 'quantity':100, 'freightStatus':'included','insuranceStatus':'included'})
    show_in_details(page.locator('[data-action=use-lines]')).click()
    expect(page.locator('[data-value=imported]')).to_have_value('50000.00')
    show_in_details(page.locator('[data-action=add-line]')).click()
    row(1, {'quantity':100, 'freightStatus':'included','insuranceStatus':'included'})
    show_in_details(page.locator('[data-action=use-lines]')).click()
    expect(page.locator('[data-line-error]')).to_contain_text('第 2 行：请补充或核对单价')
    expect(page.locator('[data-value=imported]')).to_have_value('')
    next_page(3)
    amount('domestic',20000)
    next_page(4)
    amount('sale',130000)
    next_page(5)
    expect(page.locator('#work')).to_contain_text('第 2 行')
    expect(page.locator('#work')).not_to_contain_text('已达到')
    page.reload()
    expect(page.locator('#work')).to_contain_text('第 2 行')
    go(2)
    expect(page.locator('[data-value=imported]')).to_have_value('')
    row(1, {'unitPrice':300})
    show_in_details(page.locator('[data-action=use-lines]')).click()
    expect(page.locator('[data-value=imported]')).to_have_value('80000.00')
    go(5)
    expect(page.locator('#work')).to_contain_text('30%')
    next_page(6)
    # The six conditions share page 6.
    for key, val in [('legal','yes'),('industry','yes'),('filing','yes'),('process','make'),('exceptions','clear'),('regime','bonded')]:
        reveal_condition(page, key)
        page.locator(f'[data-condition="{key}"][data-answer="{val}"]').click()
        expect(page.locator('body')).to_have_attribute('data-page','6')
    next_page(7)
    page.locator('details.quote-compare > summary').click()
    reveal_quote_field(page, "compareMode")
    page.locator('[data-compare-mode]').select_option('mainland')
    reveal_quote_field(page, "rate")
    amount('rate','6')
    reveal_quote_field(page, "dutyMode")
    page.locator('[data-duty-mode]').select_option('lines')
    for i, (name, value, rate, basis) in enumerate([('光源',50000,3,'验收专用报价证据流水A'),('电源驱动板',30000,8,'')]):
        if i: page.locator('[data-action=add-duty]').click()
        for key, val in {'name':name,'amount':value,'rate':rate,'basis':basis}.items():
            reveal_duty_field(page, i, key)
            field=page.locator(f'[data-duty-index="{i}"][data-duty-field="{key}"]')
            field.fill(str(val))
            field.press('Tab')
    expect(page.locator('[data-duty-status]')).to_contain_text('3,900 元')
    reveal_quote_field(page, "extra")
    amount('extra',500)
    reveal_quote_field(page, "baseline")
    amount('baseline',125000)
    next_page(8)
    result=page.locator('#quickConclDoc')
    for text in ['3,900 元','3,400 元','2.72%','1,500 元','2,400 元','验收专用报价证据流水A','企业试算假设']:
        expect(result).to_contain_text(text)
    evidence['mixedRateReport']=result.inner_text()
    if width==1440:
        page.locator('[data-action=workorder]').click()
        page.wait_for_url('**/desk.html?order=*#calc')
        form=page.locator('.duty-form').first
        if not form.count():
            page.goto(url.rstrip('/')+'/desk.html#home')
            form=page.locator('.duty-form').first
        form.locator('summary').first.click()
        expect(form.locator('[data-duty-mode]')).to_have_value('lines')
        expect(form.locator('[data-duty-lines]')).to_contain_text('1,500')
        expect(form.locator('[data-duty-lines]')).to_contain_text('2,400')
        expect(form.locator('[data-duty-live-paid],input[data-duty-field=paid]')).to_have_count(0)
        expect(form.locator('[data-duty-result]')).to_contain_text('3,900')
        page.goto(url.rstrip('/')+'/desk.html#routes')
        duty_cell=page.locator('.cost-breakdown tbody tr').filter(has=page.get_by_role('rowheader',name='进口关税')).locator('td').first
        expect(duty_cell).to_contain_text('3,900')
        evidence['detailedBaselineDuty']=duty_cell.inner_text()
        page.goto(url.rstrip('/')+'/desk.html#orders')
        export=page.locator('[data-act=export]').first
        with page.expect_download() as dl: export.click()
        downloaded=json.loads(Path(dl.value.path()).read_text('utf-8-sig'))
        def stored_trial(node):
            if isinstance(node,dict):
                if 'dutyTrial' in node: return node['dutyTrial']
                for child in node.values():
                    found=stored_trial(child)
                    if found: return found
            if isinstance(node,list):
                for child in node:
                    found=stored_trial(child)
                    if found: return found
        saved=stored_trial(downloaded)
        assert saved['mode']=='lines' and saved['estimate']=='3900' and saved['paid']=='' and len(saved['rows'])==2,saved
        page.goto(url.rstrip('/') + '/?journey=1')
        expect(page.locator('body')).to_have_attribute('data-page','8')
        expect(result).to_contain_text('3,900 元')
        evidence['exportedTariffMode']=saved['mode']

    if folder: page.screenshot(path=folder/f'{width}px-分项税率报告.png')
    go(7)
    reveal_duty_field(page, 1, "amount")
    field=page.locator('[data-duty-index="1"][data-duty-field="amount"]')
    field.fill('29999')
    field.press('Tab')
    next_page(8)
    expect(result).to_contain_text('分项计税金额之和须与本批进口料件总额一致')
    expect(result.locator('.concl-verdict')).not_to_contain_text('少花')
    go(7)
    reveal_quote_field(page, "dutyMode")
    page.locator('[data-duty-mode]').select_option('single')
    expect(page.locator('[data-value=rate]')).to_have_value('6')
    next_page(8)
    expect(result).to_contain_text('4,300 元')
    go(2)
    row(0,{'unitPrice':''})
    go(8)
    expect(result).to_contain_text('明细待核对')
    expect(result.locator('.concl-verdict')).not_to_contain_text('少花')
    page.reload()
    expect(result).to_contain_text('第 1 行')
    page.locator('[data-companion-toggle]').click()
    page.locator('#companion-question').fill('这票的加工增值率是多少？')
    page.locator('#companion-question').press('Enter')
    expect(page.locator('.companion-answer').last).to_contain_text('第 1 行',timeout=15000)
    evidence['incompleteAnswer']=page.locator('.companion-answer').last.inner_text()
    page.locator('[data-companion-toggle]').click()
    go(2)
    show_in_details(page.locator('[data-action=direct-cny]')).click()
    amount('imported',80000)
    expect(page.locator('[data-value=imported]')).to_have_value('80000')
    go(8)
    expect(result).to_contain_text('4,300 元')
    assert not errors,errors
    assert all('验收专用报价证据流水A' not in body and '125000' not in body for body in requests),requests
    evidence['width']=width
    if folder:
        (folder/f'{width}px-复验.json').write_text(json.dumps(evidence,ensure_ascii=False,indent=2),encoding='utf8')
    page.close()


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--url')
    cli.add_argument('--proof-dir',type=Path)
    args=cli.parse_args()
    if args.proof_dir: args.proof_dir.mkdir(parents=True,exist_ok=True)
    with runpy.run_path(str(Path(__file__).with_name('test-harness-coach.py')))['local_site'](order_turns=True) as local, sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        for width in (1440,390):
            exercise(browser,args.url or local,width,args.proof_dir)
    print('PASS: two widths; changed and incomplete lines, persisted reports, mixed duties, supplied/assumed rates, missing amounts and privacy.')

