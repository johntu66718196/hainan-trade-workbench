import unittest
from unittest.mock import patch
from io import BytesIO
import quote_rates


class QuoteRateTests(unittest.TestCase):
    rates = b"<rates><day time='2026-12-04'><v currency='CNY' rate='7.8'/><v currency='USD' rate='1.08'/></day></rates>"

    def test_direction_and_date(self):
        result = quote_rates.parse_rates(self.rates)
        self.assertEqual(result["rates"]["EUR"], "7.800000")
        self.assertEqual(result["rates"]["USD"], "7.222222")
        self.assertEqual(result["rates"]["CNY"], "1.000000")
        self.assertEqual(result["date"], "2026-12-04")

    def test_unavailable_until_real_publication_then_cache(self):
        with patch.object(quote_rates, "_cached", None), patch.object(quote_rates, "_refresh_at", 0), patch.object(quote_rates, "urlopen") as get:
            get.side_effect = OSError("unavailable")
            self.assertFalse(quote_rates.latest_rates()["ok"])
            quote_rates._refresh_at = 0
            get.side_effect = None
            get.return_value = BytesIO(self.rates)
            self.assertTrue(quote_rates.latest_rates()["ok"])
            get.side_effect = OSError("offline")
            quote_rates._refresh_at = 0
            saved = quote_rates.latest_rates()
            self.assertTrue(saved["cached"])
            self.assertEqual(saved["date"], "2026-12-04")


if __name__ == "__main__":
    unittest.main()
