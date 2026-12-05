from io import BytesIO
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch, MagicMock
from http.client import IncompleteRead
from hashlib import sha256
import trade_sync


class GatewayCompletenessTests(TestCase):
    file_url='https://xkzj.mofcom.gov.cn/api-gateway/download'
    def response(self,body,length=None):
        r=BytesIO(body)
        r.headers={} if length is None else {'Content-Length':str(length)}
        return r

    def test_actual_incomplete_import_pdf_is_retried_without_recording_a_new_edition(self):
        full=(Path(__file__).parent/'trade_sources'/'licence-import-2026.pdf').read_bytes()
        short=full[:227316]
        self.assertEqual(sha256(short).hexdigest(),'79fe2073ae1b184b5840f6c51fd78d901d1e8f187e8849e1e2379fc1d30f5881')
        opener=MagicMock()
        opener.open.side_effect=(self.response(short),self.response(full,len(full)))
        with patch.object(trade_sync,'build_opener',return_value=opener),patch.object(trade_sync.time,'sleep'):
            self.assertEqual(trade_sync.fetch(self.file_url),full)
        self.assertEqual(opener.open.call_count,2)

    def test_short_declared_length_is_transport_failure_even_when_previous_eof_present(self):
        data=b'%PDF-1.7\n%%EOF\n'
        with patch.object(trade_sync,'build_opener') as op:
            op.return_value.open.return_value=self.response(data,len(data)+540)
            with self.assertRaises(IncompleteRead):trade_sync.fetch_once(self.file_url)

