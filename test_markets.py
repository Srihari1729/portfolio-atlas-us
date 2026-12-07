import datetime as dt
import json
from pathlib import Path
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError

import markets as m


class MarketTests(unittest.TestCase):
    def test_yfinance_fallback_after_public_endpoint_rate_limit(self):
        now, start = dt.datetime.now(m.UTC), dt.date(2020, 1, 1)
        limited = threading.Event()
        throttle = HTTPError(m.CHART, 429, "rate limit", None, None)
        with patch.object(m, "_chart", side_effect=throttle) as primary, \
                patch.object(m, "_yf_chart", return_value={"price": 50, "quote_source": "Yahoo Finance via yfinance"}) as fallback:
            self.assertEqual(50, m._price_chart("SPY", start, now, limited)["price"])
            self.assertEqual(50, m._price_chart("VOO", start, now, limited)["price"])
        primary.assert_called_once_with("SPY", start, now)
        self.assertEqual(2, fallback.call_count)

    def test_yfinance_sectors_fund_weights_and_valuation(self):
        holdings = SimpleNamespace(iterrows=lambda: iter([("TEST", {"Name": "Test", "Holding Percent": .25})]))
        fund = SimpleNamespace(asset_classes={"stockPosition": .8, "bondPosition": .1, "cashPosition": .05},
                               sector_weightings={"technology": .5, "financial_services": .5}, top_holdings=holdings)
        ticker = SimpleNamespace(funds_data=fund, get_info=lambda: {
            "symbol": "TEST", "quoteType": "EQUITY", "sector": "Technology", "trailingPE": 23.4,
        })
        with patch.object(m, "_yf_ticker", return_value=ticker):
            profile = m._yf_profile("TEST", "2026-12-04")
            allocation = m._yf_fund_weights("TEST", "2026-12-04", {"TEST": "Information Technology"})
        self.assertEqual(("stock", "Information Technology", 23.4),
                         (profile["profile_type"], profile["profile_sector"], profile["pe"]))
        self.assertAlmostEqual(.4, allocation["sector_weights"]["Information Technology"])
        self.assertAlmostEqual(.95, sum(allocation["sector_weights"].values()))
        self.assertIsNone(allocation["sector_as_of"])
        self.assertEqual(25, allocation["fund_holdings"]["holdings"][0]["weight"])

    def test_close_and_adjusted_returns_use_separate_price_series(self):
        asset = m._base("SPY")
        asset["history"] = [
            {"date": "2025-12-31", "close": 100, "adjusted": 98},
            {"date": "2026-01-02", "close": 101, "adjusted": 100},
            {"date": "2026-01-05", "close": 101, "adjusted": 101},
        ]
        etf = m._summary("SPY", asset, "Market")
        index = m._summary("^GSPC", asset, "Indices")
        self.assertAlmostEqual(etf["returns"]["1D"], 1)
        self.assertAlmostEqual(etf["returns"]["YTD"], (101 / 98 - 1) * 100)
        self.assertEqual(index["returns"]["1D"], 0)
        self.assertIsNone(etf["returns"]["1Y"])
        asset["history"][-1]["adjusted"] = None
        self.assertIsNone(m._summary("SPY", asset, "Market")["returns"]["1D"])

    def test_incomplete_session_and_share_class_symbols(self):
        def ts(text):
            return int(dt.datetime.fromisoformat(text + "+00:00").timestamp())
        now = dt.datetime.fromisoformat("2026-01-05T16:00:00+00:00")
        prior, in_session = ts("2026-01-02T14:30:00"), ts("2026-01-05T14:30:00")
        result = {
            "meta": {"symbol": "BRK-B", "currency": "USD", "instrumentType": "EQUITY",
                     "currentTradingPeriod": {"regular": {"start": in_session, "end": ts("2026-01-05T21:00:00")}}},
            "timestamp": [prior, in_session], "indicators": {"quote": [{"close": [12, 13]}]},
            "events": {"splits": {"event": {"date": prior, "numerator": 2, "denominator": 1}}},
        }
        with patch.object(m, "_get", return_value=json.dumps({"chart": {"result": [result]}})) as get:
            actual = m._chart("BRK.B", dt.date(2025, 1, 1), now)
        self.assertIn("chart/BRK-B?", get.call_args.args[0])
        self.assertEqual(actual["date"], "2026-01-02")
        self.assertEqual(actual["splits"], {"2026-01-02": 2})
        self.assertIsNone(actual["history"][0]["adjusted"])
        self.assertEqual(actual["price"], 12)

    def test_dated_fund_lookthrough_leaves_unknown_residual(self):
        def table(rows):
            return "<table>" + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>"
                                       for row in rows) + "</table>"
        fixture = (
            "<title>Test ETF, TEST:PCQ:USD assets and holdings</title>"
            '<div class="mod-asset-allocation__table">'
            + table([["US stock", "75%", "0%", "75%"], ["Cash", "25%", "0%", "25%"]])
            + 'As of Oct 31 2026<div data-mod-sector-type="Equity">'
            + table([["Technology", "70%", "48%"], ["Other", "30%", "52%"]]) + "As of Oct 31 2026"
        )
        with patch.object(m, "_get", return_value=fixture):
            weights = m._fund_weights("TEST", False, "PCX")
            with self.assertRaises(ValueError):
                m._fund_weights("WRONG", False)
        self.assertEqual(weights["sector_as_of"], "2026-10-31")
        self.assertAlmostEqual(weights["sector_weights"]["Information Technology"], .525)
        self.assertAlmostEqual(weights["sector_weights"]["Cash"], .25)
        self.assertLess(sum(weights["sector_weights"].values()), 1)

    def test_failure_keeps_dated_cache_and_blank_has_public_catalog_only(self):
        with tempfile.TemporaryDirectory() as temp:
            state = m.load_market(temp)
            self.assertEqual(len(state["pulse"]), 9)
            self.assertGreater(len(state["etfs"]), 50)
            self.assertIsNone(state["as_of"])
            asset = m._base("SPY")
            asset.update(date="2026-01-05", price=10, history=[{"date": "2026-01-05", "close": 10, "adjusted": 10}])
            m._write(temp, {"assets": {"SPY": asset}, "errors": [], "refreshed_at": None})
            with patch.object(m, "_get", side_effect=OSError("offline")), \
                    patch.object(m, "_yf_ticker", side_effect=ValueError("offline")):
                updated = m.refresh_market(temp, ["SPY"])
            self.assertEqual(updated["assets"]["SPY"]["price"], 10)
            self.assertIn("SPY: public feed connection failed (using 2026-01-05).", updated["errors"])
            self.assertEqual(m.load_market(temp)["as_of"], "2026-01-05")
            self.assertEqual(list(Path(temp).iterdir()), [m._cache_file(temp)])
