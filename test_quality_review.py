import unittest
from server import quality_originals


class QualityOriginalsTest(unittest.TestCase):
    def test_amendment_without_current_row_has_a_readable_official_source(self):
        src={'url':'https://amr.hainan.gov.cn/zjfwcs/zlcc/202605/t20260508_4071081.html','title':'更正公告','publishedAt':'2026-05-08'}
        result=quality_originals({'activeDigest':'a'*64,'status':'review_original','reviewSources':[{'source':src}], 'records':[]})
        self.assertEqual(result['sources'],[src])
        self.assertNotIn('runId',result)

    def test_many_rows_link_all_files_and_small_inputs_go_to_the_tool(self):
        rows=[{'source':{'url':'https://amr.hainan.gov.cn/first'}}, {'source':{'url':'https://amr.hainan.gov.cn/second'}}]*7
        result=quality_originals({'activeDigest':'b'*64,'status':'matched','records':rows})
        self.assertEqual(len(result['sources']),2)
        self.assertIn('14',result['message'])
        self.assertIsNone(quality_originals({'status':'matched','records':rows[:2]}))
        self.assertIsNone(quality_originals({'status':'no_exact_record','records':[]}))
