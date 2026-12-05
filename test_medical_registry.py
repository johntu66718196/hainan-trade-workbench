import unittest
import medical_registry as registry

INDEX=registry.INDEX
COMPANY="海南南湾示例医疗有限公司"
OTHER="海南北岭示例医疗有限公司"
PRODUCT="示例矫形支具"
CERT1="琼械注准20262190001"
CERT2="琼械注准20262190002"
NOTICE="海南省药品监督管理局关于批准注册2个境内第二类医疗器械产品的公告"
CANCEL="海南省药品监督管理局关于注销示例医疗器械注册证书的公告"
RENEW="海南省药品监督管理局关于变更医疗器械注册信息的公告"
APP=INDEX+"202611/t20261101_4100001.html"
REM=INDEX+"202611/t20261103_4100002.html"
CHANGE=INDEX+"202611/t20261104_4100003.html"


def page(title,body):
    return ('<title>'+title+' -- 医疗器械公示公告</title><meta name="pubdate" content="2026-11-03 09:00:00">'
            '<div class="TRS_UEDITOR">'+body+'</div>').encode()


def table(records):
    header=["序号","注册证编号","产品名称","注册人名称"]
    return "<table>"+"".join("<tr>"+"".join("<td>"+cell+"</td>" for cell in row)+"</tr>" for row in [header,*records])+"</table>"


def listing(pairs):
    return "".join('<a href="'+url+'">'+title+'</a>' for url,title in pairs).encode()


def getter(pages):
    requested=[]
    def fetch(url):
        requested.append(url)
        value=pages[url]
        if isinstance(value,Exception):raise value
        return value
    return fetch,requested


def data():
    records=[["1",CERT1,PRODUCT,COMPANY],["2",CERT2,"样品采集管",OTHER]]
    return {INDEX:listing([(APP,NOTICE),(REM,CANCEL)]),APP:page(NOTICE,table(records)),
            REM:page(CANCEL,"<p>现注销"+COMPANY+PRODUCT+"医疗器械注册证，注册证编号："+CERT1+"。</p>")}


class MedicalRegistryTest(unittest.TestCase):
    def test_expected_window_checked_once_and_partial_scope_visible(self):
        docs=data()
        pairs=[(APP,NOTICE)]
        for n in range(1,6):
            url=INDEX+"202611/t2026110"+str(n)+"_430000"+str(n)+".html"
            pairs.append((url,CANCEL))
            docs[url]=docs[REM]
        docs[INDEX]=listing(pairs)
        read,requests=getter(docs)
        s=registry.collect(read)
        self.assertEqual(len(requests),5)
        self.assertEqual(len(set(requests)),5)
        self.assertTrue(s["coverage"]["windowComplete"])
        self.assertEqual(s["coverage"]["state"],"partial")
        self.assertEqual(len(s["unreadChanges"]),2)
        self.assertEqual(s["coverage"]["pageLimit"],1)
        self.assertIn("海关",s["scope"])

    def test_exact_subject_and_product_match_and_reference(self):
        docs=data(); docs[INDEX]=listing([(APP,NOTICE)])
        s=registry.collect(getter(docs)[0])
        good=registry.match(s,COMPANY,PRODUCT)
        self.assertEqual(good["status"],"registration_published")
        e=good["records"][0]
        self.assertEqual(e["cells"][e["header"].index("注册证编号")],CERT1)
        self.assertEqual(e["source"]["url"],APP)
        self.assertEqual(len(e["source"]["sha256"]),64)
        self.assertTrue(e["source"]["checkedAt"])
        for company,product in [(COMPANY[:-4],PRODUCT),(OTHER,PRODUCT),(COMPANY,"样品采集管"),(COMPANY,PRODUCT+"配件")]:
            self.assertEqual(registry.match(s,company,product)["status"],"no_exact_record")

    def test_earlier_cancellation_does_not_disappear_on_new_window(self):
        docs=data();initial=registry.collect(getter(docs)[0])
        docs[INDEX]=listing([(APP,NOTICE)])
        updated=registry.collect(getter(docs)[0],previous=initial)
        self.assertTrue(any(r["event"]=="cancelled" and r["certificate"]==CERT1 for r in updated["events"]))
        self.assertNotEqual(registry.match(updated,COMPANY,PRODUCT)["status"],"registration_published")

    def test_network_failure_and_count_mismatch_keep_previous_events(self):
        docs=data();initial=registry.collect(getter(docs)[0])
        for url,failed in [(INDEX,OSError("failure")),(REM,OSError("failure")),(APP,page(NOTICE,table([["1",CERT1,PRODUCT,COMPANY]])))]:
            with self.subTest(url=url):
                current=registry.collect(getter({**docs,url:failed})[0],previous=initial)
                self.assertFalse(current["coverage"]["windowComplete"])
                self.assertTrue(current["coverage"]["failedDocuments"])
                self.assertTrue(any(e["event"]=="cancelled" for e in current["events"]))
                self.assertFalse(registry.match(current,COMPANY,PRODUCT)["status"]=="registration_published")

    def test_detect_same_code_conflicts_and_unsupported_change(self):
        docs=data()
        docs[INDEX]=listing([(APP,NOTICE),(CHANGE,RENEW)])
        docs[CHANGE]=page(RENEW,"<p>本次变更涉及"+CERT1+"。</p>")
        s=registry.collect(getter(docs)[0])
        r=registry.match(s,COMPANY,PRODUCT)
        self.assertEqual(r["status"],"review_original")
        self.assertEqual(r["reviewSources"][0]["source"]["url"],CHANGE)
        copy={**s["events"][0],"company":OTHER}
        s={**s,"events":[*s["events"],copy],"review":[]}
        self.assertTrue(registry.match(s,COMPANY,PRODUCT)["conflictingRecords"])

    def test_correction_removing_older_event_cannot_drop_evidence(self):
        old=registry.collect(getter(data())[0])
        docs=data()
        docs[REM]=page(CANCEL,"<p>现注销"+OTHER+"其他产品医疗器械注册证，注册证编号："+CERT2+"。</p>")
        new=registry.collect(getter(docs)[0],previous=old)
        result=registry.match(new,COMPANY,PRODUCT)
        self.assertEqual(result["status"],"review_original")
        self.assertTrue(any(e["event"]=="cancelled" for e in result["records"]))
        self.assertTrue(any(CERT1 in note["certificates"] for note in result["reviewSources"]))

    def test_only_official_documents_accepted(self):
        self.assertFalse(registry.allowed(INDEX+"../private"))
        self.assertFalse(registry.allowed(APP+"?private=1"))
        self.assertFalse(registry.allowed(APP.replace("amr.hainan.gov.cn","example.org")))
        s=registry.collect(getter({INDEX:b"<p>no article</p>"})[0])
        self.assertFalse(s["coverage"]["windowComplete"]);self.assertFalse(s["coverage"]["usable"])


if __name__=="__main__":unittest.main()
