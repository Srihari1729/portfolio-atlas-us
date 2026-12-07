import json
import unittest

import analytics
from glass_data import _xirr, glass_core
from test_analytics import market_data, report


def assemble(market, profile=None, broker=None):
    profile = profile or {}
    act = profile.get("activity")
    pos = (broker or {}).get("positions")
    day = (broker or {}).get("as_of") or profile.get("through")
    analysis = analytics.analyze(pos, (broker or {}).get("cash"), act, market,
                                 history_complete=profile.get("complete", False), as_of=day,
                                 broker_total=(broker or {}).get("total_value"))
    us = {"analysis": analysis, "report": {"from": act["events"][0]["date"] if act and act["events"] else None}}
    return glass_core(us, market, profile, broker)


class GlassDataTests(unittest.TestCase):
    def setUp(self):
        self.market = market_data()
        assets = self.market["assets"]
        self.market["as_of"] = "2024-01-09"
        for symbol in ("^GSPC", "^DJI", "^IXIC", "^RUT", "^VIX"):
            assets[symbol] = {"history": assets["SPY"]["history"]}
        assets["FUND"]["history"] = [{"date": d, "close": x, "adjusted": x} for d,x in
                                        [("2024-01-05",10), ("2024-01-08",15), ("2024-01-09",20)]]
        self.profile = {"complete": True, "through": "2024-01-09",
                        "activity": report("1/5/2024,,,,Funding,ACH,,,$100", "1/5/2024,,,UNIT,Buy,Buy,3,10,($30)",
                                           "1/8/2024,,,FUND,Buy,Buy,2,15,($30)")}

    def test_no_account_never_appears_as_zero_account(self):
        pack = assemble(self.market)
        self.assertEqual(len(pack["snapshot"]["accounts"]), 2)
        for scope in ("all", "1", "2"):
            self.assertIsNone(pack["snapshot"]["usScopes"][scope]["total"])
            self.assertEqual(pack["history"]["scopes"][scope]["points"], [])
        self.assertIn("S&P 500", pack["benchmarks"])
        json.dumps(pack, allow_nan=False)

    def test_separate_sleeves_cash_and_underlying_sector_contribution(self):
        pack = assemble(self.market, self.profile)
        scope = pack["snapshot"]["usScopes"]
        self.assertEqual([scope[k]["total"] for k in ("all","1","2")], [122,42,40])
        self.assertEqual(scope["all"]["cash"], 40)
        self.assertIsNone(scope["2"]["cash"])
        tech = next(r for r in scope["all"]["sectorRows"] if r["sector"] == "Information Technology")
        self.assertAlmostEqual(tech["weight"], 52 / 122)
        self.assertEqual(tech["direct"], 42)
        self.assertEqual(tech["fund"], 10)
        holdings = [a["holdings"][0] for a in pack["snapshot"]["accounts"]]
        self.assertEqual([h["isin"] for h in holdings], ["UNIT", "FUND"])
        self.assertEqual([h["cost_value"] for h in holdings], [30,30])
        self.assertEqual(holdings[0]["day_chg"], 6)
        self.assertEqual(holdings[1]["navMove"], (20 / 15 - 1) * 100)

    def test_fixed_basket_and_real_history_are_distinct(self):
        pack = assemble(self.market, self.profile)
        h = pack["history"]["scopes"]
        self.assertEqual([p["value"] for p in h["all"]["points"]], [50,66,82])
        self.assertEqual([p["value"] for p in h["all"]["actualHistory"]], [100,106,122])
        self.assertEqual([p["value"] for p in h["2"]["actualHistory"]], [0,30,40])
        self.assertAlmostEqual(h["all"]["risk"][1][1], 66/50-1)
        self.assertEqual(h["2"]["events"][0]["symbol"], "FUND")
        self.assertTrue(any(ev["kind"] == "deposit" for ev in h["all"]["events"]))
        self.assertFalse(any(ev["kind"] == "deposit" for ev in h["1"]["events"]))

    def test_split_after_report_cutoff_keeps_contemporaneous_basket_units(self):
        self.market["assets"]["UNIT"]["splits"] = {"2024-01-09": 2}
        self.market["assets"]["UNIT"]["history"][0]["close"] = 5
        self.profile.update(through="2024-01-06", activity=report("1/5/2024,,,,Funding,ACH,,,$100", "1/5/2024,,,UNIT,Buy,Buy,3,10,($30)"))
        pack = assemble(self.market, self.profile)
        self.assertEqual(pack["snapshot"]["accounts"][0]["holdings"][0]["cmp"], 10)
        self.assertEqual(pack["history"]["scopes"]["1"]["points"][0]["value"], 30)

    def test_unknown_pricing_propagates_to_scope(self):
        broker = {"as_of":"2024-01-09","cash":15,"positions":[{"symbol":"MISSING", "quantity":2}]}
        pack = assemble(self.market, broker=broker)
        self.assertIsNone(pack["snapshot"]["usScopes"]["all"]["total"])
        self.assertEqual(pack["snapshot"]["usScopes"]["all"]["unpriced"], 1)
        self.assertEqual(pack["history"]["scopes"]["all"]["risk"], [])
        self.assertIsNone(pack["snapshot"]["accounts"][0]["holdings"][0]["cost_value"])

    def test_api_only_buy_lots_must_match_current_shares(self):
        broker = {"as_of":"2024-01-09","cash":1, "fills_complete":True,
                  "fills":[{"date":"2024-01-05","side":"buy","quantity":3,"price":10,"symbol":"UNIT"}],
                  "positions":[{"symbol":"UNIT","quantity":3,"price":14,"price_as_of":"2024-01-09","average_cost":10}]}
        pack = assemble(self.market, broker=broker)
        self.assertEqual(len(pack["snapshot"]["accounts"][0]["lots"]["UNIT"]), 1)
        self.assertEqual(len(pack["snapshot"]["accounts"][0]["trades"]), 1)
        self.assertFalse(pack["snapshot"]["usScopes"]["all"]["actualHistory"])
        broker["positions"][0]["quantity"] = 4
        pack = assemble(self.market, broker=broker)
        self.assertFalse(pack["snapshot"]["accounts"][0]["lots"]["UNIT"])

    def test_money_weighted_return_handles_withdrawals_and_ambiguous_roots(self):
        self.assertAlmostEqual(_xirr([("2023-01-01",100)], "2024-01-01", 110), 10)
        self.assertAlmostEqual(_xirr([("2023-01-01",100), ("2023-04-01",-20), ("2023-05-01",40)],"2024-01-01",120),0)
        # This cash-flow pattern admits +10% and +20% roots on equal annual intervals.
        self.assertIsNone(_xirr([("2021-01-01",100), ("2022-01-01",-230), ("2023-01-01",142)],
                                "2023-01-01",10))

    def test_dividends_fees_and_fifo_reconstruct_open_cost(self):
        self.profile["activity"] = report("1/5/2024,,,,Funding,ACH,,,$200",
            "1/5/2024,,,UNIT,First buy,Buy,3,10,($30.30)", "1/8/2024,,,UNIT,Second buy,Buy,1,12,($12)",
            "1/8/2024,,,UNIT,Dividend,CDIV,,,$5", "1/9/2024,,,UNIT,Tax,DTAX,,,($1)",
            "1/9/2024,,,UNIT,Sale,Sell,2,14,$27.90", "1/9/2024,,,UNIT,Correction,CDIV,,,($1)")
        pack = assemble(self.market, self.profile)
        row = pack["snapshot"]["accounts"][0]["holdings"][0]
        self.assertAlmostEqual(row["cost_value"], 22.1)  # 1 × $10.10 plus 1 × $12
        self.assertIn("FIFO", row["costSource"])
        self.assertEqual(pack["snapshot"]["accounts"][0]["trades"][0]["rate"], 10)
        self.assertEqual(pack["analytics"]["dividends"][1]["total"], 4)
        self.assertEqual(pack["analytics"]["dividends"][1]["count"], 2)
        self.assertEqual(sum(e["kind"] == "deposit" for e in pack["history"]["scopes"]["all"]["events"]), 1)

    def test_broker_tax_lots_and_equity_only_realized_records(self):
        broker = {"as_of":"2024-01-09", "cash":0, "positions":[{"symbol":"UNIT","quantity":3,"price":14,
            "price_as_of":"2024-01-09","average_cost":9}], "tax_lots":{"UNIT":[
            {"date":"2024-01-05","quantity":2,"price":10,"cost":21,"term":"short","trade":True},
            {"date":None,"quantity":1,"cost":11,"term":None,"trade":False}]},
            "realized":[{"date":"2024-01-08","symbol":"UNIT","quantity":1,"gain":7,"asset_class":"equity"},
                        {"date":"2024-01-08","symbol":"UNIT","quantity":1,"gain":999,"asset_class":"option"}],
            "realized_equity_total":10, "realized_complete":False}
        pack = assemble(self.market, broker=broker)
        row = pack["snapshot"]["accounts"][0]["holdings"][0]
        self.assertEqual(row["cost_value"], 32)
        self.assertIn("tax lots", row["costSource"])
        self.assertEqual(pack["analytics"]["realized"][1][0]["gain"], 7)
        self.assertEqual(len(pack["analytics"]["realized"][1]), 1)
        self.assertIsNone(pack["snapshot"]["usScopes"]["1"]["reportedRealized"])
        self.assertEqual(pack["snapshot"]["usScopes"]["all"]["reportedRealized"], 10)


if __name__ == "__main__":
    unittest.main()
