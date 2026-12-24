"""出口回价、单据口径及回款对账的本机用户流程。只操作隔离白名单中的虚构单。"""
import argparse
from datetime import datetime
from hashlib import sha256
from pathlib import Path
import runpy
from urllib.parse import unquote
from playwright.sync_api import expect, sync_playwright

OPS = Path(__file__).resolve().parent
UNIT = runpy.run_path(str(OPS / 'test-export-unit-browser.py'))
TEST = UNIT['TEST']
step, field = UNIT['step'], UNIT['letter']
REF = 'RF-027-DEMO-ORANGE'
QUERY = '尾款逾期了，还有多少钱没收？'
FUNDS = dict(deposit="25",funds="60000")


def begin(run):
    UNIT['prepare'](run)
    run.fill(**FUNDS)
    run.page.context.on('request', lambda req: run.data.update(privateAttempts=run.data['privateAttempts'] + 1)
                        if REF in unquote(req.url + (req.post_data or '')) else None)
    UNIT['open_letter'](run)


def quote(run):
    begin(run)
    step(run, 'cargo')
    field(run, 'item').fill(UNIT['ITEM'])
    field(run, 'place').fill(UNIT['PLACE'])
    step(run, 'offer')
    field(run, 'via').select_option('B')
    field(run, 'offer').fill('400')
    field(run, 'until').fill('2033-01-02')
    step(run, 'terms')
    field(run, 'basis').fill(UNIT['BOX_BASIS'])
    field(run, 'start').fill('收到预付款并签图')
    field(run, 'payment').fill('预付20%，验收后45天付清尾款')
    step(run, 'preview')
    expect(field(run, 'warning')).to_contain_text('按箱')
    for key in ['result', 'copy', 'download']:
        expect(field(run, key)).to_be_hidden()
    run.capture('只价栏误填箱价', message=field(run, 'warning').inner_text())
    step(run, 'terms', back=True)
    step(run, 'offer', back=True)
    UNIT['first_box'](run)
    field(run, 'offer').fill('400')
    step(run, 'terms')
    step(run, 'preview')
    internal = field(run, 'warning').inner_text()
    run.contains('正文预付二成重新核对现金', internal, 20, 25, 62580, 2580)
    UNIT['preview'](run, '确认箱价和实填预付', ['12,000.00', '400.00', '20%', '16'], ['2,580', '62,580', '25%'])
    for target in ['terms', 'offer', 'pricing', 'cargo']:
        step(run, target, back=True)
    field(run, 'place').fill('樟宜验收仓')
    for target in ['pricing', 'offer', 'terms', 'preview']:
        step(run, target)
    expect(field(run, 'review')).to_be_visible()
    expect(field(run, 'copy')).to_be_hidden()
    expect(field(run, 'download')).to_be_hidden()
    run.contains('新地点核实原路线费用与天数', field(run, 'warning').inner_text(), 6900, 16)
    run.capture('改址阻止沿用旧稿', message=field(run, 'warning').inner_text())
    field(run, 'review').click()
    UNIT['preview'](run, '已向货代复核', ['樟宜验收仓', '12,000.00', '20%'], ['裕廊仓', '25%', '2,580'])
    for name in ['price', 'qty', 'deposit', 'funds', 'daysB', 'feeB']:
        run.check('保留原始' + name, run.field(name).input_value(), (UNIT['QUOTE']|FUNDS)[name])


def accounts(run, lang):
    begin(run)
    p = run.page
    current = lambda: p.locator('#eq-receivable')
    get = lambda key: current().locator('[data-ar-field="' + key + '"]')
    action = lambda key: current().locator('[data-ar-action="' + key + '"]')
    def check(label):
        run.check(label+'最多三栏', p.locator('#export-quote :is(input,select,textarea):visible').count()<=3, True)
        run.check(label+'无溢出', p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), True)
        run.capture(label)
    def ask(label):
        row = run.ask(label, QUERY)
        run.check(label+'本地问答', '本机' in row['source'], True)
        run.close_chat()
        return row['answer']
    unknown = ask('无回款记录')
    run.excludes('不把客户预付比例当作回款', unknown, 57900, 2100, 6600)
    run.check('无实收先问', '实收' in unknown, True)
    field(run, 'lang').select_option(lang)
    field(run, 'kind').select_option('receivable')
    step(run, 'receivable')
    for key in ['total','advance','later']:
        expect(get(key)).to_have_value('')
    get('currency').select_option('EUR')
    get('total').fill('12000')
    get('ref').fill('Tel. 000-00000000')
    action('next').click()
    expect(get('ref')).to_be_focused()
    check('电话不可作为对外参考号')
    get('ref').fill(REF)
    action('next').click()
    get('basis').select_option('acceptance')
    get('days').fill('45')
    action('next').click()
    expect(get('date')).to_be_focused()
    check('待核验收日期')
    get('date').fill('2027-03-20')
    action('next').click()
    get('asOf').fill('2027-05-10')
    get('advance').fill('2400')
    action('next').click()
    expect(get('later')).to_be_focused()
    check('其他到账不能留白当零')
    get('later').fill('3000')
    action('next').click()
    check('按验收而非签收结算')
    summary = current().locator('[data-ar-summary]').inner_text()
    run.contains('截至日、已收、余额和天数', summary, 5400, 6600, 6)
    run.check('验收后四十五天到期', '2027-05-04' in summary, True)
    draft = ask('未保存的当前对账单')
    run.check('明确告知尚未保存', '未保存' in draft, True)
    run.contains('助手按本页核对', draft, 6600, 6)
    action('save').click()
    expect(action('save')).to_be_hidden()
    action('letter').click()
    check('正文未复核')
    expect(action('copy')).to_be_hidden()
    expect(action('download')).to_be_hidden()
    letter = current().locator('[data-ar-letter]').inner_text()
    for token in [REF, '12,000.00', '5,400.00', '6,600.00', '2027-05-04', '2027-05-10',
                  'Payment reconciliation' if lang=='en' else '货款核对']:
        run.check('正文包括'+token, token in letter, True)
    for token in ['2,100', '57,900', '72,000', '25%', '毛利', '资金', '4400', '000-00000000']:
        run.check('正文排除'+token, token in letter, False)
    action('review').click()
    action('copy').click()
    run.check('模拟剪贴板正文一致', p.evaluate('window.copiedForTest'), letter)
    with p.expect_download() as event:
        action('download').click()
    out = run.folder / ('核对尾款-'+lang+'.txt')
    event.value.save_as(out)
    run.check('下载逐字一致', out.read_text(encoding='utf-8-sig'), letter)
    action('exit').click()
    saved = ask('离开后问已存对账单')
    run.contains('同号助手引用已保存记录', saved, 6600, 6)
    run.check('说明采用的核对日', '2027-05-10' in saved and '未保存' not in saved, True)
    field(run, 'kind').select_option('receivable')
    step(run, 'receivable')
    action('next').click()
    action('next').click()
    for amount,status in [('9600','结清'),('9700','多收')]:
        get('later').fill(amount)
        action('next').click()
        expect(current().locator('[data-ar-summary]')).to_contain_text(status)
        expect(action('letter')).to_be_hidden()
        check(status+'不催款')
        action('back').click()


def main():
    cases={'quote':quote,'zh':lambda run:accounts(run,'zh'),'en':lambda run:accounts(run,'en')}
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cases',choices=cases,nargs='+',default=list(cases))
    parser.add_argument('--widths',nargs='+',type=int,default=[390,1440])
    args=parser.parse_args()
    root=OPS.parent/'artifacts'/datetime.now().strftime('task027-commitment-%Y%m%d-%H%M%S%f')
    root.mkdir()
    print(root,flush=True)
    data=dict(script=sha256(Path(__file__).read_bytes()).hexdigest(),assets={},runs=[])
    TEST['preflight'](data['assets'])
    TEST['CASES'].update(cases)
    with sync_playwright() as pw:
        chrome=pw.chromium.launch(channel='chrome',args=['--disable-background-networking','--disable-sync'])
        try:
            for width in args.widths:
                for case in args.cases:
                    data['runs'].append(TEST['exercise'](chrome,root,width,case))
                    TEST['SAVE'](root/'index.json',data)
        finally:
            chrome.close()
    return int(any(r['status']!='PASS' for r in data['runs']))


if __name__=='__main__':
    raise SystemExit(main())
