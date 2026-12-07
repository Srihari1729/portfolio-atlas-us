"""Offline integration checks for the local Robinhood connector."""

import hashlib
import io
import json
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import broker
import server


class Reply(io.BytesIO):
    def __init__(self, payload, content_type="application/json"):
        super().__init__(json.dumps(payload).encode())
        self.headers = Message()
        self.headers["Content-Type"] = content_type


class BrokerTests(unittest.TestCase):
    def test_login_pkce_and_private_snapshot(self):
        remote_calls = []
        auth = {}
        chosen = "fixture-B-9876"
        transient = "fixture-ephemeral-access"

        def open_browser(url):
            query = parse_qs(urlsplit(url).query)
            self.assertEqual(broker.AUTH, url.split("?")[0])
            self.assertEqual(["S256"], query["code_challenge_method"])
            self.assertEqual([broker.RESOURCE], query["resource"])
            auth.update(query)
            return True

        class Loopback:
            def __init__(this, endpoint, handler):
                self.assertEqual(endpoint, ("127.0.0.1", broker.CALLBACK_PORT))
                this.handler = handler

            def __enter__(this):
                return this

            def __exit__(this, *unused):
                pass

            def handle_request(this):
                obj = this.handler.__new__(this.handler)
                query = {"state": auth["state"][0], "code": "fixture-authorization-code", "iss": broker.RESOURCE}
                obj.path = "/callback?" + urlencode(query)
                obj.headers = {"Host": broker.CALLBACK_HOST}
                obj.wfile = io.BytesIO()
                obj.send_response = lambda status: self.assertEqual(200, status)
                obj.send_header = obj.end_headers = lambda *args: None
                obj.do_GET()

        def request(url, data=None, headers=None):
            if url == broker.PROTECTED:
                return Reply({"resource": broker.RESOURCE, "authorization_servers": [broker.RESOURCE],
                              "scopes_supported": ["internal"]})
            if url == broker.METADATA:
                return Reply({"issuer": broker.RESOURCE, "authorization_endpoint": broker.AUTH,
                              "registration_endpoint": broker.REGISTER, "token_endpoint": broker.TOKEN,
                              "token_endpoint_auth_methods_supported": ["none"], "scopes_supported": ["internal"],
                              "code_challenge_methods_supported": ["S256"]})
            if url == broker.REGISTER:
                self.assertEqual(json.loads(data)["redirect_uris"], [broker.CALLBACK])
                return Reply({"client_id": "fixture-public-id"})
            if url == broker.TOKEN:
                form = parse_qs(data.decode())
                self.assertEqual(form["code"], ["fixture-authorization-code"])
                digest = hashlib.sha256(form["code_verifier"][0].encode()).digest()
                self.assertEqual(auth["code_challenge"], [broker.base64.urlsafe_b64encode(digest).decode().rstrip("=")])
                return Reply({"access_token": transient, "token_type": "Bearer", "refresh_token": "fixture-refresh"})
            self.assertEqual(broker.RESOURCE, url)
            self.assertEqual("Bearer " + transient, headers["Authorization"])
            message = json.loads(data)
            method = message["method"]
            if method == "initialize":
                result = {"protocolVersion": "2025-06-18"}
            elif method == "notifications/initialized":
                return Reply({})
            elif method == "tools/list":
                tools = [{"name": name, "annotations": {"readOnlyHint": True}} for name in broker.READS]
                tools.append({"name": "unrequested_action", "annotations": {"readOnlyHint": True}})
                result = {"tools": tools}
            else:
                self.assertEqual(method, "tools/call")
                name, args = message["params"]["name"], message["params"]["arguments"]
                remote_calls.append(name)
                if name in {"get_portfolio", "get_equity_positions", "get_equity_orders", "get_equity_tradability", "get_equity_tax_lots"}:
                    self.assertEqual(chosen, args["account_number"])
                if name == "get_accounts":
                    values = {"accounts": [{"account_number": "fixture-A-1234"}, {"account_number": chosen, "rhs_account_number": "fixture-rhs"}]}
                elif name == "get_equity_positions":
                    if args.get("cursor") == "second":
                        values = {"positions": [{"symbol": "FUND", "quantity": "2", "average_buy_price": None}]}
                    else:
                        values = {"positions": [{"symbol": "TEST", "quantity": "0.5", "average_buy_price": "80"}],
                                  "next": "second"}
                elif name == "get_equity_quotes":
                    values = {"results": [{"quote": {"symbol": "TEST", "last_trade_price": "100",
                                                     "venue_last_trade_time": "2025-08-04T14:00:00Z"}}]}
                elif name == "get_equity_fundamentals":
                    values = {"results": [{"symbol": "TEST", "sector": "Technology Services"}]}
                elif name == "get_equity_tradability":
                    values = {"results": [{"symbol": "FUND", "name": "Synthetic Fixture ETF"}]}
                elif name == "get_equity_tax_lots":
                    values = {"symbol": args["symbol"], "tax_lots": [{"open_lot_id": "fixture-lot",
                        "quantity": "0.5", "cost_per_share": "80", "tax_cost_basis": "40", "open_date": "2025-08-04",
                        "order_id":"fixture-order", "open_tran_type":"buy", "term":"st"}]}
                elif name == "get_realized_pnl":
                    self.assertEqual(["equity"], args["asset_classes"])
                    self.assertEqual("fixture-rhs", args["account_number"])
                    values = {"account_number": "fixture-rhs", "display_currency":"USD", "total_returns":"0"}
                elif name == "get_pnl_trade_history":
                    self.assertEqual("fixture-rhs", args["account_number"])
                    values = {"trades": [{"symbol":"TEST", "side":"buy", "timestamp":"2025-08-04T14:00:00Z",
                                         "quantity":"0.5", "price":"80", "realized_gain":"1.5"},
                                        {"symbol":"CASH", "side":"buy", "asset_class":"crypto"}]}
                elif name == "get_portfolio":
                    values = {"currency": "USD", "cash": "12.50", "equity_value": "150", "total_value": "162.50"}
                elif name == "get_equity_orders":
                    values = {"orders": [{"symbol": "TEST", "side": "buy", "placed_agent": "recurring",
                                           "executions": [{"id": "sample", "timestamp": "2025-08-04T14:00:00Z",
                                                           "quantity": "0.5", "price": "80", "fees": "0"}]}]}
                else:
                    self.fail("Unexpected operation")
                result = {"structuredContent": {"data": values}}
            return Reply({"jsonrpc": "2.0", "id": message["id"], "result": result})

        with tempfile.TemporaryDirectory() as tmp, patch.object(broker, "request", request), \
                patch.object(broker, "HTTPServer", Loopback), patch.object(broker.webbrowser, "open", open_browser), \
                patch("builtins.input", return_value="2"), patch("sys.stdout", new_callable=io.StringIO) as output:
            directory = Path(tmp)
            broker.sync(directory)
            snapshot_path, = (directory / broker.SNAPSHOTS).glob("*.json")
            data = json.loads(snapshot_path.read_text())
            active = json.loads((directory / broker.ACTIVE_ACCOUNT).read_text())
            self.assertEqual(data["account_key"], active["account_key"])
            self.assertEqual(data["account"], "••••9876")
            self.assertEqual(data["cash"], 12.5)
            self.assertEqual(50, data["positions"][0]["market_value"])
            self.assertIsNone(data["positions"][1]["market_value"])
            self.assertEqual("ETF", data["positions"][1]["security_type"])
            self.assertTrue(data["fills"][0]["recurring"])
            self.assertTrue(data["fills_complete"])
            self.assertEqual([], data["warnings"])
            self.assertEqual(0, data["realized_equity_total"])
            self.assertTrue(data["realized_complete"])
            self.assertEqual(1.5, data["realized"][0]["gain"])
            self.assertEqual(40, data["tax_lots"]["TEST"][0]["cost"])
            self.assertEqual(2, remote_calls.count("get_equity_positions"))
            contents = "".join(f.read_text() for f in directory.rglob("*.json")) + output.getvalue()
            for secret in (chosen, "fixture-A-1234", transient, "fixture-refresh", "fixture-authorization-code", "fixture-rhs", "fixture-lot"):
                self.assertNotIn(secret, contents)
            if broker.os.name == "posix":
                self.assertEqual(0o600, snapshot_path.stat().st_mode & 0o777)

    def test_one_sign_in_syncs_both_accounts_and_switches_profiles(self):
        accounts = [{"account_number": "fixture-A-1234"}, {"account_number": "fixture-B-9876"}]
        session = SimpleNamespace(initialize=lambda: None, read=lambda _: {"accounts": accounts})
        keys = {"fixture-A-1234": "accountA", "fixture-B-9876": "accountB"}

        def snapshot(_, number, salt, rhs):
            return {"account_key": keys[number], "account": broker.masked(number),
                    "as_of": "2025-08-04T14:00:00Z", "positions": [], "warnings": [],
                    "cash": 10 if number == "fixture-A-1234" else 20}

        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            legacy = snapshot(None, "fixture-A-1234", None, None)
            broker.private_json(directory / "broker.json", {**legacy, "cash": 5})
            with patch.object(broker, "authorize", return_value=("fixture-token", "salt")) as login, \
                    patch.object(broker, "Session", return_value=session), patch.object(broker, "snapshot", side_effect=snapshot), \
                    patch("builtins.input", return_value="all"), patch("sys.stdout", new_callable=io.StringIO):
                broker.sync(directory)
            login.assert_called_once_with(directory.resolve(), False)

            with patch.object(server, "DATA", directory):
                state = server.state()
                self.assertEqual("accountA", state["account_key"])
                self.assertEqual(10, state["broker"]["cash"])
                self.assertEqual(["accountA", "accountB"], [a["key"] for a in state["accounts"]])
                server.change("/api/plan", {"account_key": "accountA", "symbol": "SPY",
                                            "amount": 10, "frequency": "Monthly"})
                server.change("/api/income", {"account_key": "accountA", "action": "rate", "rate": 3.25})
                server.change("/api/income", {"account_key": "accountA", "action": "payment", "date": "2025-08-04",
                                              "kind": "interest", "amount": 2.35})
                self.assertEqual(2.35, server.state()["income"]["totals"]["interest"])
                server.change("/api/account", {"account_key": "accountA", "selected_account": "accountB"})
                state = server.state()
                self.assertEqual("accountB", state["account_key"])
                self.assertEqual(20, state["broker"]["cash"])
                self.assertEqual({}, state["plans"])
                self.assertEqual({"apy": None, "rate_observed": None, "entries": [], "totals": {}}, state["income"])
                with self.assertRaises(server.AccountChanged):
                    server.core("accountA")
                self.assertNotIn("accounts", server.state(include_accounts=False))

    def test_write_and_unmarked_tool_refused(self):
        session = broker.Session("fixture")
        session.tools = {"unrequested_action": {}}
        with self.assertRaises(broker.BrokerError):
            session.read("unrequested_action")
        with self.assertRaises(broker.BrokerError):
            session.read("get_accounts")

    def test_stream_only_accepts_matching_rpc_reply(self):
        stream = io.BytesIO(b': keepalive\n\ndata: {"method":"notification"}\n\n'
                            b'data: {"id":3,"result":{"tools":[]}}\n\n')
        response = broker.stream_reply(stream, 3)
        self.assertEqual(response["result"]["tools"], [])
        with self.assertRaises(broker.BrokerError):
            broker.stream_reply(io.BytesIO(b'data: {"id":2}\n\n'), 3)

    def test_invalid_pagination_blocks_partial_holdings_snapshot(self):
        session = SimpleNamespace(read=lambda *a, **kw: {"positions": [], "next": "repeated"})
        with self.assertRaises(broker.BrokerError):
            list(broker.pages(session, "get_equity_positions", "positions", "fixture"))

    def test_untyped_realized_record_requires_equity_execution(self):
        observed = "2025-11-01T18:00:00+00:00"
        authenticated_fill = {"symbol": "TEST", "side": "sell", "timestamp": observed,
                              "quantity": 1.0, "price": 40.0}
        close = {**authenticated_fill, "realized_gain": "8"}
        calls = []
        def read(name, **args):
            calls.append((name, args["account_number"]))
            if name == "get_realized_pnl":
                return {"account_number": "fixture-rhs", "display_currency": "USD", "total_returns": "8"}
            return {"account_number": "fixture-rhs", "trades": [close, close]}
        session = SimpleNamespace(read=read, tools={"get_realized_pnl", "get_pnl_trade_history"})
        warnings = []
        result = broker.realized_records(session, "fixture-rhs", [authenticated_fill], warnings)
        self.assertEqual(1, len(result["realized"]))
        self.assertEqual(1, result["realized_unclassified"])
        self.assertFalse(result["realized_complete"])
        self.assertEqual(8.0, result["realized_equity_total"])
        self.assertEqual([("get_realized_pnl", "fixture-rhs"), ("get_pnl_trade_history", "fixture-rhs")], calls)
        self.assertTrue(warnings)

    def test_trade_date_before_midnight_in_new_york(self):
        cases = [("2025-03-11T01:30:00+00:00", "2025-03-10"),
                 ("2025-11-05T04:30:00+00:00", "2025-11-04"),
                 ("2025-03-11T04:30:00+00:00", "2025-03-11")]
        for stamp, expected in cases:
            instant = broker.datetime.fromisoformat(stamp)
            with self.subTest(stamp=stamp):
                self.assertEqual(expected, broker.fill_date({}, instant))
                with patch.object(broker, "ZoneInfo", side_effect=broker.ZoneInfoNotFoundError):
                    self.assertEqual(expected, broker.fill_date({}, instant))
        self.assertEqual("2025-03-12", broker.fill_date({"trade_date": "2025-03-12"}, instant))

    def test_private_data_cannot_be_written_in_repository(self):
        with patch.object(broker, "authorize") as authorize, self.assertRaises(broker.BrokerError):
            broker.sync(Path(broker.__file__).resolve().parent / "output")
        authorize.assert_not_called()


if __name__ == "__main__":
    unittest.main()
