import http.client
from http.server import HTTPServer
import threading
import unittest

import baseline_server


class LegacyServerTest(unittest.TestCase):
    def test_other_sites_cannot_read_its_responses(self):
        """Run alone, the legacy server must not let another website or a public page read local results."""
        httpd = HTTPServer(("127.0.0.1", 0), baseline_server.Handler)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=5)
        try:
            conn.request("OPTIONS", "/api/lookup", headers={"Origin": "https://example.org",
                                                           "Access-Control-Request-Private-Network": "true"})
            response = conn.getresponse()
            response.read()
            self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
            self.assertIsNone(response.getheader("Access-Control-Allow-Private-Network"))
        finally:
            # The single-threaded server waits on an open keep-alive connection, so close it before shutdown.
            conn.close()
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
