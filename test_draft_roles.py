"""The transacting company and the producer can be different on the same order."""
import unittest
from unittest.mock import patch

import draft_roles
import draft_service
from test_draft_medical import EVENT, SOURCE, payload


A='中电医疗科技（海南）有限公司'
B='海南麦瑞生物科技有限公司'
BUYER=f'我们是{A}，只负责采购，委托{B}在海南加工成脊柱矫形器，卖到广州。'
SELLER=f'我们是{B}，只负责销售。海南工厂是{A}，在海南加工成医用修护贴敷料，卖到广州。'


class FactoryBindingTests(unittest.TestCase):
    def test_counterparty_and_factory(self):
        for text, expected in ((BUYER,B),(SELLER,A),(f'海南工厂是{A}。我们是{B}，只负责销售。',A),
                (f'{A}是本票实际生产企业，销售方为{B}。',A),
                (f'进口采购方是{A}，加工由{B}负责。',B),
                (f'我们是{B}，只负责销售。实际生产企业为{A}',A)):
            with self.subTest(text=text):
                self.assertEqual(draft_roles.resolve(text)['company'],expected)

    def test_roles_unresolved_never_accept_model_guess(self):
        for text in (f'我们是{A}，仅代理销售，计划在海南加工成脊柱矫形器。',
                     f'我们是{B}，代理销售医用修护贴敷料，计划在海南找一家工厂加工成医用修护贴敷料，卖到广州。',
                     f'我们是{B}，做经销的，计划找代工厂在海南加工成医用修护贴敷料。',
                     f'我们是{A}，只负责采购，委托麦瑞在海南加工成脊柱矫形器。',
                     f'我们是{A}，准备委托{B}或{A}在海南加工，工厂未定。',
                     f'我们是{B}，只负责销售。不再委托{A}在海南加工。',
                     f'采购方是{A}。工厂是待定。',
                     f'购买方是{A}，客户是{B}。本批脊柱矫形器在海南生产。'):
            with self.subTest(text=text):
                fields=draft_service.public_input({'scenario':text,'product':'脊柱矫形器'})
                self.assertEqual(draft_service.retrieval_subject(fields,{'company':A})['company'],'')
                with patch('draft_medical.lookup') as lookup:
                    result=draft_service.draft(None,fields)
                lookup.assert_not_called()
                self.assertEqual(result['companyCandidates'],[])
                self.assertIn('实际',result['evidenceStatus']['companyMessage'])

    def test_explicit_field_survives_ambiguity_but_contradictions_require_review(self):
        ambiguous=f'在{A}或{B}两家工厂中选择，企业仍待定。'
        self.assertEqual(draft_roles.resolve(ambiguous,A)['company'],A)
        self.assertEqual(draft_roles.resolve(SELLER,A)['company'],A)
        for text,chosen in ((SELLER,B),(BUYER,A),(f'海南生产工厂是{B}。',A)):
            result=draft_roles.resolve(text,chosen)
            self.assertEqual((result['state'],result['company']),('conflict',''))
            self.assertIn(chosen,result['message'])
        self.assertEqual(draft_roles.resolve(SELLER,'中电')['company'],A)
        self.assertEqual(draft_roles.resolve(BUYER,'麦瑞')['company'],B)
        self.assertEqual(draft_roles.resolve(BUYER,'阿明')['company'],'')

    def test_no_cross_shipment_registration_even_with_a_matching_buyer_certificate(self):
        for story,expected,product,buyer in ((BUYER,B,'脊柱矫形器',A),(SELLER,A,'医用修护贴敷料',B)):
            fields=draft_service.public_input({'scenario':story})
            event=dict(EVENT,company=buyer,product=product,source=SOURCE)
            with self.subTest(story=story),patch('draft_medical.lookup',return_value=payload(items=[event])) as get:
                result=draft_service.draft(None,fields)
                get.assert_called_once_with(expected,product)
                self.assertEqual((result['subject']['company'],result['subject']['product']),(expected,product))
                self.assertFalse(result['publicFindings'])
                self.assertNotIn(event['certificate'],result['evidenceStatus']['companyMessage'])

    def test_online_model_wrong_principal_does_not_replace_producer(self):
        fields=draft_service.public_input({'scenario':BUYER})
        with patch('draft_medical.lookup',return_value=payload('no_exact_record',[])) as lookup, \
             patch('research.ask_json',side_effect=[{'company':A,'legalSearch':A,'queries':[A+' 公告']},{}]), \
             patch('draft_service.get_pages',return_value=[]) as fetch,patch('draft_service.follow_public_leads'):
            result=draft_service.draft('test',fields)
        self.assertEqual(result['subject']['company'],B)
        lookup.assert_called_once_with(B,'脊柱矫形器')
        self.assertTrue(fetch.called)
        self.assertFalse(any(A in term for term in result['trace']['queries']))

    def test_unequivocal_manufacturer_can_still_hit_its_own_record(self):
        fields=draft_service.public_input({'scenario':f'我们是{B}，只负责销售。海南工厂是{A}，在海南加工成脊柱矫形器，卖到广州。'})
        event=dict(EVENT,company=A,product='脊柱矫形器')
        with patch('draft_medical.lookup',return_value=payload(items=[event])):
            result=draft_service.draft(None,fields)
        self.assertEqual(result['publicFindings'][0]['entity'],A)
        self.assertIn('本票按',result['evidenceStatus']['companyMessage'])
        self.assertIn(event['certificate'],result['evidenceStatus']['companyMessage'])


if __name__=='__main__':
    unittest.main()
