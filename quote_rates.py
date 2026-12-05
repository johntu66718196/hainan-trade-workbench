"""Public ECB reference rates for quotation estimates, expressed in CNY per unit."""
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from threading import Lock
from time import monotonic
from urllib.request import Request, urlopen
from xml.etree import ElementTree


SOURCE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
_lock = Lock()
_cached = None
_refresh_at = 0.0


def parse_rates(payload):
    xml = ElementTree.fromstring(payload)
    daily = next(node for node in xml.iter() if node.get("time"))
    day = date.fromisoformat(daily.attrib["time"]).isoformat()
    euro_rates = {"EUR": Decimal(1)}
    for item in daily:
        currency = item.get("currency", "")
        if len(currency) == 3 and currency.isascii() and currency.isupper():
            value = Decimal(item.attrib["rate"])
            if value.is_finite() and value > 0:
                euro_rates[currency] = value
    cny = euro_rates["CNY"]
    rates = {code: str((cny / value).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))
             for code, value in euro_rates.items()}
    return {"ok": True, "date": day, "source": SOURCE, "rates": rates}


def latest_rates():
    global _cached, _refresh_at
    with _lock:
        if monotonic() >= _refresh_at:
            try:
                req = Request(SOURCE, headers={"User-Agent": "HainanTrade/1.0 quotation reference"})
                with urlopen(req, timeout=5) as res:
                    payload = res.read(65537)
                if len(payload) > 65536:
                    raise ValueError("published rate document too large")
                _cached = parse_rates(payload)
                _refresh_at = monotonic() + 3600
            except (OSError, ValueError, InvalidOperation, ArithmeticError, KeyError, StopIteration, ElementTree.ParseError):
                _refresh_at = monotonic() + 60
                if _cached:
                    return {**_cached, "cached": True}
        return _cached or {"ok": False, "message": "暂时取不到参考汇率，可填单据采用的汇率。"}
