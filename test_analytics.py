import json
import unittest

from analytics import BENCHMARKS, analyze, cash_income, parse_activity, purchase_comparison, trade_replay


HEADER = "Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n"


def report(*rows):
    return parse_activity(HEADER + "\n".join(rows))


def market_data():
    # Synthetic values; Monday's deposit buys at the Monday close.
    days = ("2024-01-05", "2024-01-08", "2024-01-09")
    def history(prices):
        return [{"date": day, "close": p, "adjusted": p} for day, p in zip(days, prices)]
    assets = {s: {"price": 30, "history": history([10, 15, 30])} for s in BENCHMARKS}
    assets["UNIT"] = {"asset_type": "stock", "sector": "Technology", "price": 14,
                      "history": history([10, 12, 14])}
    assets["FUND"] = {"asset_type": "index_fund", "price": 20, "sector_weights": {"Technology": .25, "Energy": .6}}
    assets["ACTIVE"] = {"asset_type": "etf", "price": 10, "sector_weights": {"Energy": 1.0}}
    return {"assets": assets}


class PortfolioTests(unittest.TestCase):
    def test_trade_replay_matches_sale_proceeds_and_accounts_for_a_funding_gap(self):
        fills = [{"date": "2024-01-05", "symbol": "UNIT", "side": "buy", "quantity": 10, "price": 10, "fees": 1},
                 {"date": "2024-01-08", "symbol": "UNIT", "side": "sell", "quantity": 5, "price": 40, "fees": 2}]
        result = trade_replay(fills, market_data(), "2024-01-09", fills_complete=True)
        actual, spy, committed = (row["points"] for row in result["series"])
        self.assertEqual([100, 60, 70], [row[1] for row in actual])
        self.assertEqual([101, -46.5, -46.5], [row[1] for row in spy])
        self.assertEqual([101, -97, -97], [row[1] for row in committed])
        self.assertEqual(46.5, result["shortfall"])
        self.assertEqual(2, result["trades"])

    def test_trade_replay_seeds_both_paths_when_the_snapshot_implies_opening_shares(self):
        fills = [{"date": "2024-01-05", "symbol": "UNIT", "side": "sell", "quantity": 2, "price": 10}]
        result = trade_replay(fills, market_data(), "2024-01-09", fills_complete=True,
                              positions=[{"symbol": "UNIT", "quantity": 3}])
        self.assertEqual(1, result["opening_positions"])
        self.assertEqual(50, result["opening_value"])
        self.assertEqual([30, 36, 42], [row[1] for row in result["series"][0]["points"]])
        self.assertEqual([30, 45, 90], [row[1] for row in result["series"][1]["points"]])

    def test_cash_income_uses_recorded_payments_and_avoids_a_matching_import_twice(self):
        activity = report("01/05/2024,,,UNIT,Dividend,CDIV,,,2.30", "01/08/2024,,,,Interest,INT,,,1.10")
        local = {"id": "local-div", "date": "2024-01-05", "kind": "dividend", "symbol": "UNIT", "amount": 2.3}
        data = cash_income({"activity": activity, "income": {"apy": 3.25, "entries": [local]}})
        self.assertEqual({"interest": 1.1, "dividend": 2.3}, data["totals"])
        self.assertEqual(3.25, data["apy"])
        self.assertTrue(next(row for row in data["entries"] if row.get("id") == "local-div")["covered_by_report"])
    def setUp(self):
        self.market = market_data()
        self.events = report(
            '1/5/2024,,,UNIT,"Example\nCUSIP: fictional",Buy,5,$10,($50.00)',
            '1/5/2024,,,,Funding,ACH,,,$100.00',
            '1/6/2024,,,,Funding,ACH,,,$30.00',
            '1/8/2024,,,UNIT,Dividend,CDIV,,,$2',
            '1/9/2024,,,,Withdrawal,ACH,,,($20)',
            '1/9/2024,,,UNIT,Sale,Sell,1,$14,$14',
            '"The data provided in this report is for informational purposes."',
        )

    def run_report(self, data=None, **kwargs):
        return analyze(kwargs.pop("positions", None), kwargs.pop("cash", None),
                       data if data is not None else self.events, self.market, **{"history_complete": True, "as_of": "2024-01-09", **kwargs})

    def test_deposits_weekend_and_withdrawal_vs_sales_and_dividends(self):
        data = self.run_report()
        self.assertFalse(data["issues"])
        self.assertEqual(data["cash"], 76)
        self.assertEqual(data["total"], 132)
        self.assertEqual(data["sleeves"]["stocks"], 56)
        self.assertEqual(data["comparison"]["issues"], [])
        series = {s["symbol"]: [v for _, v in s["points"]] for s in data["comparison"]["series"]}
        self.assertEqual(series["PORTFOLIO"], [100, 142, 132])
        self.assertEqual(series["SPY"], [100, 180, 340])
        self.assertEqual(len(data["comparison"]["flows"]), 3)

    def test_repeated_identical_fills_are_preserved(self):
        row = "1/5/2024,,,UNIT,Buy,Buy,0.25,$10,($2.50)"
        data = self.run_report(report("1/5/2024,,,,Funding,ACH,,,$10", row, row))
        self.assertEqual(data["positions"][0]["quantity"], .5)
        self.assertEqual(data["cash"], 5)

    def test_sector_weights_reconcile_all_dollars_and_active_etf_separate(self):
        positions = [{"symbol": s, "market_value": v, "quantity": 1} for s, v in
                     [("UNIT", 200), ("FUND", 400), ("ACTIVE", 100)]]
        data = analyze(positions, 300, None, self.market)
        self.assertEqual(data["sleeves"], {"stocks": 200, "index_funds": 400, "other": 100})
        sectors = {r["sector"]: r for r in data["sectors"]}
        self.assertAlmostEqual(sectors["Information Technology"]["weight"], .30)
        self.assertEqual(sectors["Information Technology"]["direct"], 200)
        self.assertEqual(sectors["Information Technology"]["fund"], 100)
        self.assertAlmostEqual(sectors["Unclassified"]["weight"], .06)
        self.assertEqual(sectors["Cash"]["weight"], .30)
        self.assertAlmostEqual(sum(r["weight"] for r in sectors.values()), 1)

    def test_bad_or_missing_lookthrough_never_invents_sector_weights(self):
        self.market["assets"]["FUND"]["sector_weights"] = {"Technology": 1.0, "Energy": .02}
        data = analyze([{"symbol": "FUND", "quantity": 2}], None, None, self.market)
        self.assertEqual(data["sectors"][0]["sector"], "Unclassified")
        self.assertEqual(data["sectors"][0]["weight"], None)
        self.assertEqual(data["sectors"][0]["invested_weight"], 1)

    def test_broker_and_issuer_sector_names_combine(self):
        pos = {"symbol": "BROKER", "quantity": 2, "price": 50, "security_type": "stock",
               "broker_sector": "Healthcare", "price_as_of": "2024-01-09"}
        self.market["assets"]["FUND"]["sector_weights"] = {"Health Care": .8}
        data = analyze([pos, {"symbol": "FUND", "quantity": 5}], 0, None, self.market)
        sector = next(r for r in data["sectors"] if r["sector"] == "Health Care")
        self.assertEqual(sector["weight"], .9)
        self.assertEqual(sector["direct"], 100)
        self.assertEqual(sector["fund"], 80)

    def test_missing_price_prevents_whole_portfolio_percentages(self):
        positions = [{"symbol": "UNIT", "quantity": 2}, {"symbol": "UNKNOWN", "quantity": 2}]
        data = analyze(positions, 5, None, self.market)
        self.assertIsNone(data["total"])
        self.assertIsNone(data["positions"][0]["weight"])
        self.assertIsNone(data["sectors"][0]["invested_weight"])
        self.assertEqual(data["coverage"]["priced_positions"], 1)

    def test_unsupported_activity_blocks_import_but_preserves_snapshot(self):
        events = report("1/5/2024,,,,Funding,ACH,,,$10", "1/8/2024,,,UNIT,Transfer,ACATI,1,,")
        data = self.run_report(events)
        self.assertFalse(data["coverage"]["holdings_available"])
        self.assertEqual(data["comparison"]["series"], [])
        self.assertIn("ACATI", data["issues"][0])
        self.assertEqual(self.run_report(events, positions=[{"symbol": "UNIT", "quantity": 1}], cash=5)["total"], 19)

    def test_confirmed_completeness_and_cash_or_share_reconciliation(self):
        self.assertFalse(self.run_report(history_complete=False)["coverage"]["holdings_available"])
        mismatch = self.run_report(positions=[{"symbol": "UNIT", "quantity": 3}], cash=76)
        self.assertNotIn("PORTFOLIO", [s["symbol"] for s in mismatch["comparison"]["series"]])
        self.assertIn("differ", mismatch["issues"][0])
        cash_mismatch = self.run_report(positions=[{"symbol": "UNIT", "quantity": 4}], cash=70)
        self.assertIn("ending cash", cash_mismatch["issues"][0])

    def test_untracked_broker_assets_suppress_actual_account_line(self):
        data = self.run_report(positions=[{"symbol": "UNIT", "quantity": 4}], cash=76, broker_total=500)
        self.assertEqual(data["total"], 132)
        self.assertNotIn("PORTFOLIO", [s["symbol"] for s in data["comparison"]["series"]])
        self.assertTrue(any("broker account total" in i for i in data["issues"]))

    def test_api_purchase_scenario_uses_gross_buys_and_has_no_actual_line(self):
        fills = [{"date": "2024-01-05", "side": "buy", "quantity": .5, "price": 100, "fees": 5},
                 {"date": "2024-01-06", "side": "buy", "quantity": 2, "price": 15, "fees": 0}]
        data = purchase_comparison(fills, self.market, as_of="2024-01-09", fills_complete=True)
        self.assertEqual(data["issues"], [])
        self.assertEqual(data["flows"], [["2024-01-05", 50], ["2024-01-06", 30]])
        self.assertEqual([s["symbol"] for s in data["series"]], list(BENCHMARKS))
        self.assertEqual(data["series"][0]["points"], [["2024-01-05",50], ["2024-01-08",105], ["2024-01-09",210]])
        self.assertFalse(purchase_comparison(fills, self.market)["series"])
        fills.append({"date": "2024-01-09", "side": "sell", "quantity": 1, "price": 50})
        self.assertIn("sales", purchase_comparison(fills, self.market, fills_complete=True)["issues"][0])

    def test_buys_are_never_mistaken_for_deposits(self):
        data = self.run_report(report("1/5/2024,,,UNIT,Purchase,Buy,2,10,($20)"))
        self.assertIsNone(data["total"])
        self.assertEqual(data["comparison"]["series"], [])

    def test_split_adjustment_reconciles_historical_prices_and_current_shares(self):
        self.market["assets"]["UNIT"]["splits"] = {"2024-01-08": 2}
        # The first close resides on the post-split price scale.
        self.market["assets"]["UNIT"]["history"][0]["close"] = 5
        events = report("1/5/2024,,,,Funding,ACH,,,$20", "1/5/2024,,,UNIT,Buy,Buy,2,10,($20)",
                        "1/8/2024,,,UNIT,Split,SPL,2,,")
        data = self.run_report(events)
        self.assertEqual(data["positions"][0]["quantity"], 4)
        actual = data["comparison"]["series"][0]
        self.assertEqual([v for _, v in actual["points"]], [20, 48, 56])
        # A missing corporate-action row must not quietly halve the portfolio.
        data = self.run_report({**events, "events": events["events"][:2]})
        self.assertIsNone(data["total"])
        self.assertIn("split", data["issues"][0])

    def test_report_round_trip_prices_shares_at_cutoff_before_later_splits(self):
        # The report ends on a Saturday. Both actions occur after its cutoff.
        asset = self.market["assets"]["UNIT"]
        asset["splits"] = {"2024-01-08": 4, "2024-01-09": .5}
        asset["history"][0]["close"] = 5  # post-action scale; contemporaneous close $10
        exported = report("1/5/2024,,,,Funding,ACH,,,$100", "1/5/2024,,,UNIT,Buy,Buy,5,10,($50)",
                          "1/6/2024,,,,Funding,ACH,,,$30")
        data = self.run_report(json.loads(json.dumps(exported)), as_of="2024-01-06")
        row = data["positions"][0]
        self.assertEqual((row["quantity"], row["price"], row["price_as_of"]), (5, 10, "2024-01-05"))
        self.assertEqual((row["market_value"], data["cash"], data["total"]), (50, 80, 130))
        self.assertAlmostEqual(row["weight"], 50 / 130)
        self.assertEqual(data["comparison"]["series"][0]["points"], [["2024-01-05", 100]])

    def test_report_mode_does_not_substitute_later_or_stale_market_prices(self):
        data_file = report("1/5/2024,,,,Funding,ACH,,,$100", "1/5/2024,,,UNIT,Buy,Buy,5,10,($50)")
        del self.market["assets"]["UNIT"]["history"][1]
        data = self.run_report(data_file, as_of="2024-01-08")
        self.assertEqual(data["positions"][0]["quantity"], 5)
        self.assertIsNone(data["positions"][0]["price"])
        self.assertIsNone(data["total"])
        self.assertIsNone(data["sectors"][0]["weight"])
        self.assertIn("2024-01-08", data["issues"][0])
        data = self.run_report(data_file, as_of="2024-01-10")
        self.assertIsNone(data["positions"][0]["market_value"])
        self.assertEqual(data["cash"], 50)

    def test_adjusted_benchmark_and_raw_portfolio_closes_are_distinct(self):
        self.market["assets"]["SPY"]["history"][0]["close"] = 20
        self.market["assets"]["UNIT"]["history"][0]["adjusted"] = 5
        data = self.run_report()
        self.assertEqual(data["comparison"]["series"][0]["points"][0][1], 100)
        spy = next(s for s in data["comparison"]["series"] if s["symbol"] == "SPY")
        self.assertEqual(spy["points"][-1][1], 340)

    def test_missing_price_block_only_affected_lines(self):
        del self.market["assets"]["UNIT"]["history"][1]
        del self.market["assets"]["QQQ"]["history"][1]
        data = self.run_report()
        self.assertEqual([s["symbol"] for s in data["comparison"]["series"]], ["SPY", "VTI", "DIA"])
        self.assertTrue(any("closing price" in issue for issue in data["comparison"]["issues"]))

    def test_unknown_instrument_and_override(self):
        data = analyze([{"symbol": "UNKNOWN", "price": 10, "quantity": .5}], 0, None, self.market)
        self.assertEqual(data["sleeves"]["other"], 5)
        data = analyze([{"symbol": "UNKNOWN", "price": 10, "quantity": .5}], 0, None, self.market,
                       {"UNKNOWN": "index_funds"})
        self.assertEqual(data["sleeves"]["index_funds"], 5)
        self.assertEqual(data["sectors"][0]["fund"], 5)

    def test_bad_input_and_malformed_amounts(self):
        with self.assertRaises(ValueError):
            parse_activity("A,B,C\n1,2,3")
        for amount in ["NaN", "Infinity", "12.00"]:
            with self.subTest(amount=amount):
                bad = report(f"1/9/2024,,,UNIT,Purchase,Buy,1,12,{amount}")
                self.assertTrue(bad["issues"])
        data = self.run_report(report("1/9/2025,,,,Funding,ACH,,,$150"))
        self.assertIsNone(data["total"])

    def test_unsourced_positions_and_funded_empty_accounts(self):
        self.assertFalse(analyze(None, None, None, self.market)["coverage"]["holdings_available"])
        connected = analyze([], 0, None, self.market)
        self.assertEqual(connected["total"], 0)
        self.assertTrue(connected["coverage"]["holdings_available"])


if __name__ == "__main__":
    unittest.main()
