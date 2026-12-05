"""Read public evidence through the ordinary order form, its current-page assistant and source links."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import unicodedata
from playwright.sync_api import expect, sync_playwright


CASES=[
    ('注册','中电医疗科技（海南）有限公司','脊柱矫形器','medical_registered','琼械注准20262190089'),
    ('注销','海南麦瑞生物科技有限公司','医用修护贴敷料','medical_cancelled','琼械注准20262140022'),
    ('同企业不同成品','中电医疗科技（海南）有限公司','矫形器包装盒','',''),
]


def check(browser, base, case, folder):
    label,company,product,kind,number=case
    with browser.new_context(locale='zh-CN',viewport={'width':1360,'height':900}) as context:
        page=context.new_page()
        page.goto(base.rstrip('/')+'/?journey=1')
        page.locator('#story').fill(f'我们是{company}，计划进口材料，在海南加工成{product}，卖到广州。')
        with page.expect_response(lambda r:r.url.endswith('/api/draft'),timeout=160000) as fetched:
            page.locator('#story').press('Enter')
        response=fetched.value
        assert response.ok
        draft=response.json()
        assert unicodedata.normalize('NFKC',draft['subject']['company'])==unicodedata.normalize('NFKC',company)
        assert draft['subject']['product']==product, draft['subject']
        status=draft['evidenceStatus']
        box=page.locator('#company-research')
        expect(box).to_contain_text(status['companyMessage'],timeout=12000)
        entries=[f for f in draft['publicFindings'] if f.get('kind','').startswith('medical_')]
        info={'checkedAt':datetime.now(timezone.utc).isoformat(),'page':page.url,'subject':draft['subject'],
              'companyMessage':status['companyMessage'],'registryStatus':status['medicalLookupStatus'],
              'mode':draft['mode'],'providerStatus':draft.get('providerStatus'),
              'bodiesRead':draft['trace']['bodiesRead'],'liveCitations':draft['trace']['liveCitations']}
        if not kind:
            assert not entries and status['medicalLookupStatus']=='no_exact_record'
            assert '琼械注准20262190089' not in box.inner_text()
        else:
            top=entries[0]
            assert (top['kind'],top['recordNo'],top['freshness'])==(kind,number,'archived')
            source=next(s for s in draft['sources'] if s['id'] in top['sourceIds'])
            assert source['url'].startswith('https://amr.hainan.gov.cn/himpa/') and source['detail']
            checked=datetime.fromisoformat(source['checkedAt'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=8)))
            expect(box).to_contain_text(f'取证日期 {checked.date().isoformat()}')
            assert source['publishedAt'] in top['headline'] and company in top['headline']
            box.locator('summary').first.click()
            expect(box.locator(f'a[href="{source["url"]}"]').first).to_be_visible()
            expect(box).to_contain_text('已收录官方原件')
            info['finding']=top
            info['source']=source
            page.locator('[data-companion-toggle]').click()
            for q,words in [('我们这个产品的注册证有公开记录吗？',(number,'取证于','海关备案')),
                            ('我们这票能免吗？',(number,'海关备案','整批'))]:
                field=page.locator('#companion-question')
                field.fill(q);field.press('Enter')
                answer=page.locator('.companion-answer').last
                for token in words:
                    expect(answer).to_contain_text(token)
                info[q]=answer.inner_text()
            if draft.get('providerStatus')=='billing_unavailable' and not draft['trace']['bodiesRead']:
                assert status['companyLiveItems']==0 and draft['trace']['liveCitations']==0
                assert '未能联网' in status['companyMessage']
        if folder:
            folder.mkdir(parents=True,exist_ok=True)
            (folder/(label+'.json')).write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n','utf-8')
            page.screenshot(path=folder/(label+'.png'))
        print(label,info['registryStatus'],info['mode'],info['providerStatus'],flush=True)


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--url',required=True)
    ap.add_argument('--proof-dir',type=Path)
    args=ap.parse_args()
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome')
        for case in CASES:
            check(browser,args.url,case,args.proof_dir)
        browser.close()
