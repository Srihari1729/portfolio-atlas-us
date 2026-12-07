"""Interactive read-only Robinhood equity sync. Python 3.9+, no dependencies."""

import argparse
import base64
from collections import Counter
from datetime import date, datetime, timedelta, timezone
import hashlib
import hmac
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import math
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
import webbrowser
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

RESOURCE = "https://agent.robinhood.com/mcp/trading"
METADATA = "https://agent.robinhood.com/.well-known/oauth-authorization-server"
PROTECTED = "https://agent.robinhood.com/.well-known/oauth-protected-resource/mcp/trading"
AUTH = "https://robinhood.com/oauth"
REGISTER = "https://agent.robinhood.com/oauth/trading/register"
TOKEN = "https://api.robinhood.com/oauth2/token/"
CALLBACK_PORT = 53746
CALLBACK_HOST = f"127.0.0.1:{CALLBACK_PORT}"
CALLBACK = f"http://{CALLBACK_HOST}/callback"
SNAPSHOTS = "broker-accounts"
ACTIVE_ACCOUNT = "broker-active.json"
READS = frozenset({
    "get_accounts", "get_equity_positions", "get_portfolio", "get_equity_quotes",
    "get_equity_orders", "get_equity_tradability", "get_equity_fundamentals",
    "get_equity_tax_lots", "get_pnl_trade_history", "get_realized_pnl",
})
VERSIONS = {"2025-03-26", "2025-06-18", "2025-11-25"}
SIZE_LIMIT = 16 * 1024 * 1024


class BrokerError(Exception):
    """Safe to show in the terminal, with no sensitive broker payloads."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request(url, data=None, headers=None):
    # Prevent a redirected POST from transferring a token or query to another host.
    if url not in {RESOURCE, METADATA, PROTECTED, REGISTER, TOKEN}:
        raise BrokerError("Unknown Robinhood endpoint.")
    req = Request(url, data, {"User-Agent": "Portfolio-Atlas-US/1.0", **(headers or {})})
    try:
        return build_opener(NoRedirect()).open(req, timeout=30)
    except HTTPError as error:
        error.close()
        raise BrokerError(f"Robinhood returned HTTP {error.code} for {urlsplit(url).path}.") from None
    except (URLError, TimeoutError, OSError):
        raise BrokerError("Could not reach Robinhood over HTTPS. Check the connection and try again.") from None


def parse_json(data):
    try:
        result = json.loads(data)
    except (UnicodeError, ValueError):
        raise BrokerError("Robinhood returned unreadable JSON.") from None
    if not isinstance(result, dict):
        raise BrokerError("Unexpected Robinhood response format.")
    return result


def read_json(response):
    body = response.read(SIZE_LIMIT + 1)
    if len(body) > SIZE_LIMIT:
        raise BrokerError("Robinhood response exceeded the allowed page size.")
    return parse_json(body)


def check_metadata():
    with request(PROTECTED) as response:
        resource = read_json(response)
    with request(METADATA) as response:
        auth = read_json(response)
    endpoints = {"issuer": RESOURCE, "authorization_endpoint": AUTH,
                 "registration_endpoint": REGISTER, "token_endpoint": TOKEN}
    if (resource.get("resource") != RESOURCE or RESOURCE not in resource.get("authorization_servers", [])
            or any(auth.get(k) != v for k, v in endpoints.items())
            or "S256" not in auth.get("code_challenge_methods_supported", [])
            or "none" not in auth.get("token_endpoint_auth_methods_supported", [])):
        raise BrokerError("Robinhood's authorization configuration changed. Update Atlas before connecting.")
    offered = set(auth.get("scopes_supported", [])) & set(resource.get("scopes_supported", []))
    if "internal" not in offered:
        raise BrokerError("Robinhood's OAuth scopes have changed. Update Atlas before connecting.")


def private_json(path, value):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False,
                                     prefix=".atlas-", encoding="utf-8") as temp:
        tmp = Path(temp.name)
        try:
            json.dump(value, temp, allow_nan=False, ensure_ascii=False, separators=(",", ":"))
            temp.flush()
            os.fsync(temp.fileno())
            temp.close()
            os.replace(tmp, path)
        finally:
            if tmp.exists():
                tmp.unlink()


def registration(directory, renew):
    path = directory / "broker-client.json"
    if path.exists():
        stored = parse_json(path.read_bytes())
    else:
        stored = {}
    if not renew and stored.get("client_id") and stored.get("salt"):
        return stored
    body = {"client_name": "Portfolio Atlas US", "redirect_uris": [CALLBACK],
            "grant_types": ["authorization_code"], "response_types": ["code"],
            "token_endpoint_auth_method": "none"}
    with request(REGISTER, json.dumps(body).encode(), {"Content-Type": "application/json"}) as response:
        result = read_json(response)
    if not isinstance(result.get("client_id"), str) or not result["client_id"]:
        raise BrokerError("Robinhood did not register this local client.")
    stored = {"client_id": result["client_id"], "salt": stored.get("salt") or secrets.token_hex(32)}
    private_json(path, stored)
    return stored


def callback_handler(state, outcome):
    class Callback(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # The callback URL contains the authorization code.

        def do_GET(self):
            url = urlsplit(self.path)
            params = parse_qs(url.query)
            valid = (self.headers.get("Host") == CALLBACK_HOST and url.path.rstrip("/") == "/callback"
                     and len(params.get("state", [])) == 1
                     and hmac.compare_digest(params["state"][0].encode(), state.encode()))
            status, message = HTTPStatus.BAD_REQUEST, "Unrecognized sign-in response."
            if valid:
                issuer = params.get("iss", [RESOURCE])
                if issuer != [RESOURCE]:
                    outcome["error"] = "Robinhood sign-in returned an unexpected issuer."
                elif params.get("error") or len(params.get("code", [])) != 1:
                    outcome["error"] = "Robinhood sign-in was declined or incomplete."
                else:
                    outcome["code"] = params["code"][0]
                    status, message = HTTPStatus.OK, "Sign-in received. Return to Portfolio Atlas in your terminal."
            self.send_response(status)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(message.encode())
    return Callback


def authorize(directory, renew=False):
    check_metadata()
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state, outcome = secrets.token_urlsafe(32), {}
    try:
        callback = HTTPServer(("127.0.0.1", CALLBACK_PORT), callback_handler(state, outcome))
    except OSError:
        raise BrokerError(f"The local sign-in port {CALLBACK_PORT} is unavailable. Close other sync windows and retry.") from None
    with callback:
        callback.timeout = 0.5
        client = registration(directory, renew)
        params = {"response_type": "code", "client_id": client["client_id"], "redirect_uri": CALLBACK,
                  "scope": "internal", "state": state, "code_challenge": challenge,
                  "code_challenge_method": "S256", "resource": RESOURCE}
        url = AUTH + "?" + urlencode(params)
        print("Sign in on Robinhood in your browser. You have five minutes to finish.")
        if not webbrowser.open(url):
            print("Open this one-time link on this computer:\n" + url)
        deadline = time.monotonic() + 300
        while not outcome and time.monotonic() < deadline:
            callback.handle_request()
    if "code" not in outcome:
        raise BrokerError(outcome.get("error", "Robinhood sign-in timed out. Start sync again."))
    form = {"grant_type": "authorization_code", "code": outcome["code"], "redirect_uri": CALLBACK,
            "client_id": client["client_id"], "code_verifier": verifier, "resource": RESOURCE}
    with request(TOKEN, urlencode(form).encode(), {"Content-Type": "application/x-www-form-urlencoded"}) as response:
        token = read_json(response)
    if not token.get("access_token") or token.get("token_type", "").lower() != "bearer":
        raise BrokerError("Robinhood did not return a bearer access token.")
    return token["access_token"], client["salt"]


def stream_reply(response, request_id):
    chunks, size = [], 0
    # A Streamable HTTP response may be an open SSE stream. Stop at our own reply.
    while True:
        line = response.readline(SIZE_LIMIT + 1)
        size += len(line)
        if size > SIZE_LIMIT:
            raise BrokerError("Robinhood stream exceeded the allowed page size.")
        if (not line or not line.strip()) and chunks:
            message = parse_json(b"\n".join(chunks))
            if message.get("id") == request_id:
                return message
            chunks.clear()
        elif line.startswith(b"data:"):
            chunks.append(line[5:].strip())
        if not line:
            raise BrokerError("Robinhood closed its stream before returning a response.")


class Session:
    def __init__(self, token):
        self.headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
                        "Accept": "application/json, text/event-stream"}
        self.next_id = 0
        self.tools = {}

    def rpc(self, method, params=None, notify=False):
        self.next_id += 1
        msg = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            msg["params"] = params
        if not notify:
            msg["id"] = self.next_id
        with request(RESOURCE, json.dumps(msg).encode(), self.headers) as response:
            session_id = response.headers.get("Mcp-Session-Id")
            if session_id:
                self.headers["Mcp-Session-Id"] = session_id
            if notify:
                return {}
            if response.headers.get_content_type() == "text/event-stream":
                reply = stream_reply(response, self.next_id)
            else:
                reply = read_json(response)
        if reply.get("id") != self.next_id or "error" in reply or not isinstance(reply.get("result"), dict):
            raise BrokerError(f"Robinhood could not complete {method}.")
        return reply["result"]

    def initialize(self):
        info = self.rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {},
                                      "clientInfo": {"name": "portfolio-atlas-us", "version": "1.0"}})
        version = info.get("protocolVersion")
        if version not in VERSIONS:
            raise BrokerError("Unsupported Robinhood MCP protocol version.")
        self.headers["MCP-Protocol-Version"] = version
        self.rpc("notifications/initialized", notify=True)
        cursor, seen = None, set()
        while True:
            result = self.rpc("tools/list", {"cursor": cursor} if cursor else {})
            for tool in result.get("tools", []):
                if tool.get("name") in READS and tool.get("annotations", {}).get("readOnlyHint") is True:
                    self.tools[tool["name"]] = tool
            cursor = result.get("nextCursor")
            if not cursor:
                break
            if cursor in seen:
                raise BrokerError("Incomplete Robinhood tool list.")
            seen.add(cursor)
        if not {"get_accounts", "get_equity_positions"} <= self.tools.keys():
            raise BrokerError("The required account and position tools were not advertised as read-only.")

    def read(self, name, **args):
        if name not in READS or name not in self.tools:
            raise BrokerError("The requested read-only Robinhood tool is unavailable.")
        result = self.rpc("tools/call", {"name": name, "arguments": args})
        if result.get("isError"):
            raise BrokerError("Robinhood could not complete " + name + ".")
        data = result.get("structuredContent")
        if data is None:
            texts = [item["text"] for item in result.get("content", []) if item.get("type") == "text"]
            data = parse_json("\n".join(texts))
        data = data.get("data", data) if isinstance(data, dict) else None
        if not isinstance(data, dict):
            raise BrokerError("Unexpected data from " + name + ".")
        return data


def rows_of(data, key):
    rows = data.get(key)
    if key in data and rows is None:
        return []
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise BrokerError("Unexpected Robinhood " + key + " list.")
    return rows


def pages(session, tool, field, account, *, cursor_field="next", **filters):
    cursor, seen = None, set()
    while True:
        args = {"account_number": account, **filters}
        if cursor:
            args["cursor"] = cursor
        page = session.read(tool, **args)
        if "account_number" in page and str(page["account_number"]) != account:
            raise BrokerError("Robinhood returned records for a different account.")
        if "symbol" in filters and page.get("symbol", filters["symbol"]) != filters["symbol"]:
            raise BrokerError("Robinhood returned records for a different security.")
        yield from rows_of(page, field)
        cursor = page.get(cursor_field)
        if not cursor:
            return
        if not isinstance(cursor, str) or cursor in seen:
            raise BrokerError("Robinhood returned an invalid pagination cursor.")
        seen.add(cursor)


def number(value):
    if value is None or value == "":
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        raise BrokerError("Robinhood returned an invalid numeric field.") from None
    if not math.isfinite(parsed):
        raise BrokerError("Robinhood returned a non-finite numeric field.")
    return parsed


def symbol(row):
    value = row.get("symbol")
    if not isinstance(value, str) or not re.fullmatch(r"[A-Z0-9][A-Z0-9.\-/]{0,19}", value):
        raise BrokerError("Robinhood returned an unsupported ticker. The prior snapshot was preserved.")
    return value


def security_type(row):
    kinds = {"equity": "stock", "stock": "stock", "common_stock": "stock", "cs": "stock",
             "adr": "stock", "reit": "stock", "etf": "ETF", "exchange_traded_fund": "ETF",
             "mutual_fund": "fund", "mutualfund": "fund", "fund": "fund"}
    for key in ("security_type", "instrument_type", "type"):
        if kind := kinds.get(str(row.get(key) or "").strip().lower().replace(" ", "_")):
            return kind
    return None


def fill_date(fill, stamp):
    if fill.get("trade_date"):
        return date.fromisoformat(fill["trade_date"]).isoformat()
    try:
        return stamp.astimezone(ZoneInfo("America/New_York")).date().isoformat()
    except ZoneInfoNotFoundError:
        # Windows may not have the IANA database. These US rules have covered
        # every Robinhood trading year: second Sunday in March to first in November.
        utc = stamp.astimezone(timezone.utc)
        spring = datetime(utc.year, 3, 8, 7, tzinfo=timezone.utc)
        autumn = datetime(utc.year, 11, 1, 6, tzinfo=timezone.utc)
        spring += timedelta(days=(6 - spring.weekday()) % 7)
        autumn += timedelta(days=(6 - autumn.weekday()) % 7)
        offset = timedelta(hours=-4 if spring <= utc < autumn else -5)
        return utc.astimezone(timezone(offset)).date().isoformat()


def fills(session, account):
    result, seen = [], set()
    for order in pages(session, "get_equity_orders", "orders", account):
        executions = order.get("executions") or []
        if not executions and number(order.get("cumulative_quantity")):
            raise BrokerError("Robinhood omitted execution details for a filled order.")
        for fill in executions:
            identity = fill.get("id")
            if not identity:
                raise BrokerError("Robinhood returned a fill without an identifier.")
            if identity in seen:
                continue
            seen.add(identity)
            stamp = datetime.fromisoformat(fill["timestamp"].replace("Z", "+00:00"))
            quantity, price, fees = (number(fill.get(k)) for k in ("quantity", "price", "fees"))
            if (order.get("side") not in {"buy", "sell"} or stamp.tzinfo is None or quantity is None
                    or quantity <= 0 or price is None or price <= 0):
                raise BrokerError("Robinhood returned an incomplete fill.")
            result.append({"timestamp": stamp.isoformat(), "date": fill_date(fill, stamp),
                           "symbol": symbol(order), "side": order["side"], "quantity": quantity,
                           "price": price, "fees": fees, "recurring": order.get("placed_agent") == "recurring"})
    return sorted(result, key=lambda fill: fill["timestamp"])


def masked(account):
    return "••••" + account[-4:]


def select_accounts(session, all_accounts=False):
    accounts = rows_of(session.read("get_accounts"), "accounts")
    if not accounts or any(not isinstance(a.get("account_number"), str) or len(a["account_number"]) <= 4 for a in accounts):
        raise BrokerError("No selectable brokerage accounts were returned.")
    if all_accounts:
        return accounts, True
    for i, account in enumerate(accounts, 1):
        kind = re.sub("[^a-zA-Z0-9_ -]", "", str(account.get("brokerage_account_type", "")))[:32]
        print(f"  {i}. {kind or 'Brokerage'} {masked(account['account_number'])}")
    selection = input("Choose an account number from the list, or type all: ").strip().lower()
    if selection == "all":
        return accounts, True
    if selection.isdecimal() and 1 <= int(selection) <= len(accounts):
        return [accounts[int(selection) - 1]], False
    raise BrokerError("No account selected. Run sync again when ready.")


def quote_marks(rows):
    marks = {}
    for row in rows:
        quote, close = row.get("quote") or {}, row.get("close") or {}
        if not quote and not close:
            continue
        ticker = symbol(quote or close)
        if quote.get("has_traded") is False:
            continue
        price = number(quote.get("last_trade_price"))
        when = quote.get("venue_last_trade_time")
        if price is None or price <= 0:
            price, when = number(close.get("price")), close.get("date")
        if price is not None and price > 0:
            marks[ticker] = price, when
    return marks


def tax_lots(session, account, symbols, warnings):
    result = {}
    if not symbols:
        return result
    if "get_equity_tax_lots" not in session.tools:
        warnings.append("Open tax lots unavailable.")
        return result
    print(f"Reading open tax lots for {len(symbols)} holdings.")
    for ticker in symbols:
        lots, seen = [], set()
        try:
            for lot in pages(session, "get_equity_tax_lots", "tax_lots", account, symbol=ticker):
                identity = lot.get("open_lot_id")
                if not identity or identity in seen:
                    raise BrokerError("Incomplete or duplicate tax lot.")
                seen.add(identity)
                opened = lot.get("open_date")
                quantity = number(lot.get("quantity"))
                if quantity is None:
                    raise BrokerError("Incomplete tax lot quantity.")
                lots.append({"date": date.fromisoformat(opened).isoformat() if opened else None,
                             "quantity": quantity, "price": number(lot.get("cost_per_share")),
                             "cost": number(lot.get("tax_cost_basis")), "term": lot.get("term") or None,
                             "type": lot.get("open_tran_type") or None, "trade": bool(lot.get("order_id"))})
        except (BrokerError, ValueError):
            continue
        result[ticker] = lots
    if len(result) < len(symbols):
        warnings.append(f"Open tax lots unavailable for {len(symbols)-len(result)} holdings.")
    return result


def realized_records(session, rhs, history, warnings):
    result = {"realized": [], "realized_equity_total": None, "realized_complete": False,
              "realized_unclassified": 0}
    if not rhs:
        warnings.append("Robinhood did not supply the selected account's realized P&L identifier.")
        return result
    if "get_realized_pnl" in session.tools:
        try:
            summary = session.read("get_realized_pnl", account_number=rhs, span="all",
                                   asset_classes=["equity"], display_currency="USD")
            if summary.get("display_currency") != "USD" or str(summary.get("account_number")) != rhs:
                raise BrokerError("Could not verify the equity P&L total.")
            result["realized_equity_total"] = number(summary.get("total_returns"))
        except BrokerError:
            warnings.append("Account-level realized equity P&L unavailable.")
    if "get_pnl_trade_history" not in session.tools:
        return result
    # This feed includes multiple asset classes. An untyped close must match
    # an actual equity execution on the selected account before we retain it.
    def identity(ticker, side, stamp, qty, price):
        return ticker, side, stamp.astimezone(timezone.utc), qty, price
    candidates = Counter(identity(f["symbol"], f["side"], datetime.fromisoformat(f["timestamp"]),
                                  f["quantity"], f["price"]) for f in history)
    records = []
    try:
        for row in pages(session, "get_pnl_trade_history", "trades", rhs, cursor_field="next_cursor", span="all"):
            asset_class = str(row.get("asset_class") or "").casefold()
            if asset_class and asset_class != "equity":
                continue
            ticker = row.get("symbol")
            stamp = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                raise BrokerError("Realized record lacks a timezone.")
            side = row.get("side")
            qty, price, gain = [number(row.get(k)) for k in ("quantity", "price", "realized_gain")]
            key = identity(ticker, side, stamp, qty, price)
            if not asset_class and candidates[key] < 1:
                result["realized_unclassified"] += 1
                continue
            if candidates[key]:
                candidates[key] -= 1
            records.append({"symbol": symbol(row), "date": fill_date(row, stamp), "quantity": qty,
                            "price": price, "side": side, "gain": gain, "asset_class": "equity",
                            "match_source": "Broker asset class" if asset_class else "Matched equity execution"})
        result["realized"] = records
        result["realized_complete"] = result["realized_unclassified"] == 0
        if result["realized_unclassified"]:
            warnings.append("Some realized trades had an undetermined asset class and were excluded.")
    except (BrokerError, KeyError, ValueError):
        warnings.append("Individual realized equity trades could not be fully retrieved.")
    return result


def snapshot(session, account, salt, rhs=None):
    positions = {}
    for row in pages(session, "get_equity_positions", "positions", account):
        ticker, qty = symbol(row), number(row.get("quantity"))
        if qty is None or ticker in positions:
            raise BrokerError("Robinhood returned an incomplete or duplicate position.")
        if qty == 0:
            continue
        positions[ticker] = {"symbol": ticker, "name": ticker, "quantity": qty,
                             "average_cost": number(row.get("average_buy_price")),
                             "security_type": security_type(row), "broker_sector": row.get("sector"),
                             "price": None, "price_as_of": None, "market_value": None}
    warnings = []
    symbols = sorted(positions)
    for tool, batch_size in [("get_equity_quotes", 20), ("get_equity_tradability", 10),
                             ("get_equity_fundamentals", 10)]:
        if tool not in session.tools:
            warnings.append(f"{tool} unavailable.")
            continue
        for start in range(0, len(symbols), batch_size):
            args = {"symbols": symbols[start:start + batch_size]}
            if tool == "get_equity_tradability":
                args["account_number"] = account
            try:
                rows = rows_of(session.read(tool, **args), "results")
            except BrokerError:
                warnings.append(f"{tool} returned incomplete data.")
                break
            if tool == "get_equity_quotes":
                for ticker, (price, stamp) in quote_marks(rows).items():
                    if ticker in positions:
                        pos = positions[ticker]
                        pos.update(price=price, price_as_of=stamp, market_value=pos["quantity"] * price)
            else:
                for row in rows:
                    pos = positions.get(row.get("symbol"))
                    if pos and tool == "get_equity_tradability":
                        name = row.get("name") or row.get("simple_name") or pos["symbol"]
                        pos["name"] = name
                        kind = security_type(row)
                        if kind or re.search(r"\bETF\b|exchange.traded fund", name, re.I):
                            pos["security_type"] = kind or "ETF"
                    elif pos:
                        pos["broker_sector"] = row.get("sector") or pos["broker_sector"]
                        pos["security_type"] = security_type(row) or pos["security_type"]
                        for target, field in (("pe", "pe_ratio"), ("market_cap", "market_cap"),
                                              ("week52_low", "low_52_weeks"), ("week52_high", "high_52_weeks")):
                            try:
                                pos[target] = number(row.get(field))
                            except BrokerError:
                                continue  # Optional data must not prevent the holdings sync.

    totals = {}
    if "get_portfolio" in session.tools:
        try:
            totals = session.read("get_portfolio", account_number=account)
        except BrokerError:
            warnings.append("Broker cash and total unavailable.")
    if totals and totals.get("currency") != "USD":
        raise BrokerError("This edition supports USD brokerage accounts. Choose another account.")
    history = []
    complete = False
    if "get_equity_orders" in session.tools:
        try:
            history = fills(session, account)
            complete = True
        except BrokerError:
            warnings.append("Equity fill history could not be fully retrieved.")
    else:
        warnings.append("Equity fill history unavailable.")
    open_lots = tax_lots(session, account, symbols, warnings)
    realized = realized_records(session, rhs, history, warnings)
    return {"source": "Robinhood", "tax_lots": open_lots, **realized, "as_of": datetime.now(timezone.utc).isoformat(), "currency": "USD",
            "account": masked(account), "account_key": hmac.new(bytes.fromhex(salt), account.encode(), hashlib.sha256).hexdigest(),
            "cash": number(totals.get("cash")), "equity_value": number(totals.get("equity_value")),
            "total_value": number(totals.get("total_value")), "positions": list(positions.values()),
            "fills": history, "fills_complete": complete, "warnings": list(dict.fromkeys(warnings))}


def sync(directory, renew=False, all_accounts=False):
    directory = directory.expanduser().resolve()
    source = Path(__file__).resolve().parent
    if directory == source or source in directory.parents:
        raise BrokerError("Choose a private data directory outside the project folder.")
    token, salt = authorize(directory, renew)
    session = Session(token)
    session.initialize()
    accounts, batch = select_accounts(session, all_accounts)
    failures = []
    for selected in accounts:
        number = selected["account_number"]
        try:
            data = snapshot(session, number, salt, selected.get("rhs_account_number"))
            key = data["account_key"]
            private_json(directory / SNAPSHOTS / (key + ".json"), data)
            if not batch:
                private_json(directory / ACTIVE_ACCOUNT, {"account_key": key})
        except (BrokerError, OSError) as error:
            if not batch:
                raise
            failures.append(masked(number))
            detail = str(error) if isinstance(error, BrokerError) else "Could not save the snapshot."
            print(f"Account {masked(number)} could not be synced. {detail}", file=sys.stderr)
            continue
        print(f"Saved {len(data['positions'])} positions from {data['account']}. Refresh the dashboard.")
        for warning in data["warnings"]:
            print(warning)
    if failures:
        raise BrokerError(f"Sync did not update {len(failures)} of {len(accounts)} selected accounts. See the messages above.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify public Robinhood OAuth metadata without signing in")
    parser.add_argument("--register-again", action="store_true", help="replace a registration Robinhood no longer recognizes")
    parser.add_argument("--all", action="store_true", help="sync all available Robinhood accounts in one sign-in")
    args = parser.parse_args()
    try:
        if args.check:
            check_metadata()
            print("Robinhood's public OAuth service supports this local client.")
        else:
            path = Path(os.environ.get("ATLAS_DATA_DIR") or "~/.portfolio-atlas-us")
            sync(path, args.register_again, args.all)
    except (BrokerError, OSError, TimeoutError, EOFError, KeyboardInterrupt, ValueError, KeyError) as error:
        print(str(error) if isinstance(error, BrokerError) else "Sync interrupted or data unavailable. No new snapshot saved.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
