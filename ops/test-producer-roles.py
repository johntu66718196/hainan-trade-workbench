"""Run real order submissions and ask the on-page assistant whose record it used."""
import argparse
import json
import unicodedata
from datetime import datetime,timezone
from pathlib import Path

from playwright.sync_api import expect,sync_playwright


A='中电医疗科技（海南）有限公司'
B='海南麦瑞生物科技有限公司'
CASES=[
    ('采购商有注册、实际生产方未命中',f'我们是{A}，只负责采购，委托{B}在海南加工成脊柱矫形器，卖到广州。',B,'脊柱矫形器',''),
    ('销售商有注销、实际生产方未命中',f'我们是{B}，只负责销售。海南工厂是{A}，在海南加工成医用修护贴敷料，卖到广州。',A,'医用修护贴敷料',''),
    ('委托生产方确有注册',f'海南工厂是{A}。我们是{B}，只负责销售，在海南加工成脊柱矫形器，卖到广州。',A,'脊柱矫形器','琼械注准20262190089'),
    ('经销方尚在找厂',f'我们是{B}，代理销售医用修护贴敷料，计划在海南找一家工厂加工成医用修护贴敷料，卖到广州。','','医用修护贴敷料',''),
]


def verify(browser, base, folder, case):
    label,story,company,product,number=case
    with browser.new_context(locale='zh-CN',viewport={'width':1360,'height':900}) as context:
        page=context.new_page()
        page.goto(base.rstrip('/')+'/?journey=1')
        page.locator('#story').fill(story)
        with page.expect_response(lambda response:response.url.endswith('/api/draft'),timeout=160000) as fetched:
            page.locator('#story').press('Enter')
        response=fetched.value
        assert response.ok
        draft=response.json()
        role=draft['evidenceStatus']['producerRole']
        assert draft['subject']['company']==role['company']
        assert unicodedata.normalize('NFKC',company)==unicodedata.normalize('NFKC',role['company']),(company,draft['subject'],role)
        assert draft['subject']['product']==product
        facts=[f for f in draft['publicFindings'] if f.get('kind','').startswith('medical_')]
        assert [f['recordNo'] for f in facts]==([number] if number else [])
        if not company:
            assert 'medicalLookupStatus' not in draft['evidenceStatus']
        box=page.locator('#company-research')
        expect(box).to_contain_text(role['message'])
        page.locator('[data-companion-toggle]').click()
        field=page.locator('#companion-question')
        field.fill('我们这个产品的注册证有公开记录吗？')
        field.press('Enter')
        answer=page.locator('.companion-answer').last
        expect(answer).to_contain_text(number or role['company'] or '登记全称')
        answer_text=answer.inner_text()
        if not number:
            assert '琼械注准' not in answer_text+box.inner_text()
        evidence=dict(recordedAt=datetime.now(timezone.utc).isoformat(),story=story,subject=draft['subject'],role=role,
                      mode=draft['mode'],providerStatus=draft.get('providerStatus'),findings=facts,
                      research=box.inner_text(),answer=answer_text)
        if folder:
            folder.mkdir(parents=True,exist_ok=True)
            (folder/(label+'.json')).write_text(json.dumps(evidence,ensure_ascii=False,indent=2),'utf-8')
            page.screenshot(path=folder/(label+'.png'))
        print(label,role['state'],company or '未选定',number or '无已归属证号',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--url',required=True)
    parser.add_argument('--proof-dir',type=Path)
    args=parser.parse_args()
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome')
        for case in CASES:
            verify(browser,args.url,args.proof_dir,case)
        browser.close()
