"""Gold (XAU) preset in the add-holding search (backlog M-17): Revolut gold priced from Yahoo GC=F x USD/HUF."""
import unittest
from unittest import mock

from analyzer import market

YAHOO_GOLD = [
    {"symbol": "GC=F", "shortname": "Gold Feb 27", "quoteType": "FUTURE", "exchDisp": "COMEX"},
    {"symbol": "GOLD", "longname": "Gold.com, Inc.", "quoteType": "EQUITY", "exchDisp": "NYSE"},
    {"symbol": "MGC=F", "shortname": "Micro Gold Futures,Feb-2027", "quoteType": "FUTURE"},
    {"symbol": "GLD", "longname": "SPDR Gold Shares", "quoteType": "ETF", "exchDisp": "NYSEArca"},
]
YAHOO_XAU = [{"symbol": "XAU=F", "shortname": "E-mini Utilities Select Sector ", "quoteType": "FUTURE"},
             {"symbol": "XAU.TO", "longname": "Goldmoney Inc.", "quoteType": "EQUITY", "exchDisp": "Toronto"}]


class GoldPresetTests(unittest.TestCase):
    def setUp(self):
        market._search_cache.clear()

    def search(self, q, quotes):
        with mock.patch("analyzer.market._yahoo_search", return_value=quotes):
            return market.search_instruments(q)

    def test_gold_words_put_the_preset_first(self):
        for q, quotes in (("gold", YAHOO_GOLD), ("XAU", YAHOO_XAU), ("arany", []), ("Gold price", YAHOO_GOLD),
                          ("xauusd", []), ("arany" + chr(0xE1) + "r", [])):
            with self.subTest(q=q):
                market._search_cache.clear()
                found = self.search(q, quotes)
                self.assertEqual((found[0]["symbol"], found[0]["type"]), ("GC=F", "commodity"))
                self.assertEqual(found[0]["name"], "Gold (XAU)")
                self.assertIn("troy ounce", found[0]["exchange"])
                self.assertEqual([f["symbol"] for f in found].count("GC=F"), 1)  # Yahoo's own GC=F row merged in

    def test_the_misleading_xau_future_is_not_offered(self):
        found = self.search("XAU", YAHOO_XAU)
        self.assertNotIn("XAU=F", [f["symbol"] for f in found])  # E-mini Utilities, nothing to do with gold
        self.assertIn("XAU.TO", [f["symbol"] for f in found])  # a real company stays

    def test_other_gold_results_stay_after_the_preset(self):
        found = self.search("gold", YAHOO_GOLD)
        self.assertEqual([f["symbol"] for f in found], ["GC=F", "GOLD", "MGC=F", "GLD"])

    def test_the_preset_works_when_yahoo_search_is_down(self):
        with mock.patch("analyzer.market._yahoo_search", side_effect=RuntimeError("HTTP 502")):
            found = market.search_instruments("arany")
        self.assertEqual(found[0]["symbol"], "GC=F")

    def test_other_words_are_untouched(self):
        found = self.search("golden ocean", [{"symbol": "GOGL", "longname": "Golden Ocean Group", "quoteType": "EQUITY"}])
        self.assertEqual([f["symbol"] for f in found], ["GOGL"])


if __name__ == "__main__":
    unittest.main()
