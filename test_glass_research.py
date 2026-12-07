import datetime as dt
import tempfile
import unittest
from unittest.mock import patch

import glass_research as g
import markets


class GlassResearchTests(unittest.TestCase):
    def test_completed_us_session_and_crypto_weekend_are_independent(self):
        def data(day, close):
            return {"price":close,"date":day,"history":[{"date":day,"close":close,"adjusted":close}]}
        cache = {"assets":{"^GSPC":data("2026-01-02",4000),"BTC-USD":data("2026-01-04",100)}, "errors":[]}
        market=markets._snapshot(cache)
        self.assertEqual(market["as_of"],"2026-01-02")
        self.assertEqual(market["pulse_series"]["Bitcoin"]["points"],[["2026-01-04",100]])
        self.assertEqual(market["pulse_series"]["Silver"]["points"],[])
        self.assertTrue(market["pulse_series"]["Cboe Volatility Index"]["pulseOnly"])
        self.assertEqual(g._base_session(market)["date"],"2026-01-02")

    def test_exchange_map_filters_wrong_dates_and_prices(self):
        stamp=int(dt.datetime(2026,1,5,14,30,tzinfo=dt.timezone.utc).timestamp())
        row=["TEST","Example","NYSE","stock","Technology",20,18,21,17,2,200,40000,1000,10,None,stamp,"USD"]
        previous=row.copy();previous[0]="OLD";previous[-2]=stamp-3*86400
        other_currency=row.copy();other_currency[-1]="CAD"
        with patch.object(g,"_scan",side_effect=[[row,previous,other_currency],[["TEST"],["NOTQUOTED"]]]):
            session=g._universe("2026-01-05")
        self.assertEqual(session["breadth"]["total"],1)
        self.assertEqual(session["venues"]["NYSE"]["turnover"],4000)
        self.assertEqual(session["sp500"]["members"]["TEST"],["Technology",20000])
        self.assertEqual(session["sp500"]["members"]["NOTQUOTED"],["Unclassified",None])

    def test_offline_research_has_no_network_and_rejects_unknown_id(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(markets,"_get",side_effect=AssertionError("network")):
            market=markets.load_market(directory)
            self.assertIn("error",g.cached_research(directory,market,"AAPL","news"))
            self.assertIn("error",g.cached_research(directory,market,"SPY","chart"))
            with self.assertRaises(ValueError):
                g.cached_research(directory,market,"../AAPL","financials")

    def test_ici_uses_first_dated_column_and_converts_millions(self):
        source="<table><tr><th></th><th>11/24/2026</th><th>11/18/2026</th></tr><tr><td>Equity</td><td>-8,633</td><td>56,105</td></tr></table>"
        with patch.object(markets,"_get",return_value=source):
            result=g._fund_flows("2026-12-04")
        self.assertEqual(result["date"],"2026-11-24")
        self.assertEqual(result["rows"][0]["netValue"],-8_633_000_000)
