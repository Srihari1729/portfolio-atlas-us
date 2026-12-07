"""US equity and fund analytics. All currency amounts are USD and weights are fractions."""
import csv
import io
import math
import re
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from markets import MORNINGSTAR_NAMES, SECTORS

BENCHMARKS = {
    "SPY": "S&P 500 · SPY",
    "QQQ": "Nasdaq-100 · QQQ",
    "VTI": "Total US market · VTI",
    "DIA": "Dow Jones Industrial Average · DIA",
}
SLEEVES = ("stocks", "index_funds", "other")
SHARE_EPS = 0.00000005
CASH_CODES = {"CDIV", "DIV", "INT", "SLIP", "GOLD", "GMPC", "AFEE", "DFEE", "DTAX", "TAX", "MTCH"}
SYMBOL = re.compile(r"^[A-Z][A-Z0-9.-]{0,14}$")
HEADER = {"activity date", "trans code", "instrument", "quantity", "amount"}
SECTOR_LABELS = {k.casefold(): k for k in SECTORS | {"Cash", "Fixed income"}}
SECTOR_LABELS.update({k.casefold(): v for k, v in MORNINGSTAR_NAMES.items()})


def _sector_label(name):
    return SECTOR_LABELS.get(str(name).strip().casefold(), "Unclassified")


def _number(cell):
    if cell is None or isinstance(cell, bool):
        return None
    raw = str(cell).strip().replace("$", "").replace(",", "")
    if raw.startswith("(") and raw.endswith(")"):
        raw = "-" + raw[1:-1]
    try:
        value = float(raw)
    except (ValueError, OverflowError):
        return None
    return value if math.isfinite(value) and abs(value) < 1e30 else None


def _day(raw):
    for fmt in ("%m/%d/%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(raw.strip(), fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError("Invalid activity date")


def parse_activity(csv_text):
    """Parse one full replacement, single-account Robinhood activity export.

    Preserve repeated rows (identical fills can be legitimate). Keep only fields
    used by the ledger. Unsupported rows block the historical calculations.
    """
    if isinstance(csv_text, bytes):
        csv_text = csv_text.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(csv_text.lstrip("\ufeff"), newline=""), strict=True)
    for row in reader:
        names = [v.strip().lower() for v in row]
        if HEADER.issubset(names):
            break
    else:
        raise ValueError("Choose a Robinhood account activity CSV with Activity Date, Trans Code, Instrument, Quantity and Amount columns.")
    if len(names) != len(set(names)):
        raise ValueError("The report contains duplicate column names.")
    events, problems, accounts = [], Counter(), set()
    try:
        for row in reader:
            if not any(x.strip() for x in row):
                continue
            fields = dict(zip(names, (v.strip() for v in row)))
            raw_day, code = fields.get("activity date", ""), fields.get("trans code", "").upper()
            if not code and sum(bool(x.strip()) for x in row) == 1:
                footer = "".join(row).strip().lower()
                if footer.startswith(("the data", "disclaimer", "this report", "the information", "this information", "this document", "the contents", "the following", "for informational", "total amount")):
                    continue
            try:
                day = _day(raw_day)
            except ValueError:
                problems["Unrecognized or undated activity row"] += 1
                continue
            for key in ("account number", "account id"):
                if fields.get(key):
                    accounts.add(fields[key])
            symbol = fields.get("instrument", "").upper()
            instrument = symbol if SYMBOL.fullmatch(symbol) else None
            amount = _number(fields.get("amount"))
            quantity = _number(fields.get("quantity"))
            if code in ("BUY", "SELL", "SPL"):
                if not SYMBOL.fullmatch(symbol) or not quantity:
                    problems[f"Invalid symbol or share quantity on {code}"] += 1
                    continue
                if code == "SPL":
                    if amount not in (None, 0) or (amount is None and fields.get("amount")):
                        problems["Split with an unrecognized cash adjustment"] += 1
                        continue
                    kind, amount = "split", 0.0
                else:
                    sign = 1 if code == "BUY" else -1
                    if amount is None or sign * amount > 0:
                        problems[f"Missing or incorrectly signed {code} amount"] += 1
                        continue
                    kind, quantity = "trade", sign * abs(quantity)
            elif code == "ACH" or code in CASH_CODES:
                if amount is None or quantity not in (None, 0):
                    problems[f"Invalid cash amount or unexpected quantity on {code}"] += 1
                    continue
                kind, quantity, symbol = ("flow" if code == "ACH" else "cash"), 0.0, ""
            else:
                label = code if re.fullmatch(r"[A-Z0-9]{1,12}", code) else "unrecognized"
                problems[f"Unsupported activity code {label}"] += 1
                continue
            event = dict(date=day, kind=kind, quantity=quantity, symbol=symbol, amount=amount)
            if kind == "trade":
                execution = _number(fields.get("price"))
                if execution is not None and execution > 0:
                    event["unit_price"] = execution
            elif code in ("DIV", "CDIV"):
                event.update(code=code, instrument=instrument)
            events.append(event)
    except csv.Error as error:
        raise ValueError("The CSV contains an incomplete or malformed record.") from error
    issues = [f"{text} ({count} row{'s' if count != 1 else ''})." for text, count in problems.items()]
    if len(accounts) > 1:
        issues.append("The report contains multiple accounts. Select one account per report.")
    if not events and not issues:
        raise ValueError("The report contains no supported activity.")
    return {"events": sorted(events, key=lambda e: e["date"]), "issues": issues}


def _asset_type(position, asset):
    kind = (asset.get("asset_type") or "").lower()
    if kind in ("stock", "index_fund", "fund", "etf", "bond"):
        return kind
    broker_type = (position.get("security_type") or position.get("asset_type") or "").lower()
    if broker_type in ("stock", "adr", "cs", "common_stock", "common stock"):
        return "stock"
    if broker_type in ("etf", "fund", "index_fund"):
        return broker_type
    return "other"


def _sector_parts(position, asset):
    kind, value = position["asset_type"], position["market_value"]
    if kind in ("etf", "fund", "index_fund") or position["sleeve"] == "index_funds":
        weights = asset.get("sector_weights") or {}
        pairs = [(str(k), _number(v)) for k, v in weights.items()] if isinstance(weights, dict) else []
        valid = all(k and w is not None and 0 <= w <= 1 for k, w in pairs)
        total = sum(w for _, w in pairs) if valid else 0
        # Issuer percentages rounded to two decimal places can add to 100.01%.
        if not valid or total > 1.005:
            return [("Unclassified", "fund", value)]
        parts = [(_sector_label(k), "fund", value * w / max(1, total)) for k, w in pairs if w]
        if total < 1 - 1e-12:
            parts.append(("Unclassified", "fund", value * (1 - total)))
        return parts
    sector = position["sector"] or "Unclassified"
    return [(sector, "direct" if kind == "stock" else "other", value)]


def _group_events(events):
    grouped = defaultdict(list)
    for event in events:
        grouped[event["date"]].append(event)
    return grouped


def _split_data(events, assets):
    by_day = defaultdict(dict)
    for symbol in {e["symbol"] for e in events if e["symbol"]}:
        for day, raw_ratio in (assets.get(symbol, {}).get("splits") or {}).items():
            ratio = _number(raw_ratio)
            if ratio is not None and ratio > 0:
                by_day[day][symbol] = ratio
    return by_day


def _advance(positions, cash, day, events, splits):
    """Advance a same-day batch. Apply confirmed corporate actions before trades."""
    declared = defaultdict(float)
    for event in events:
        if event["kind"] == "split":
            declared[event["symbol"]] += event["quantity"]
    for sym in set(splits) | set(declared):
        current = positions.get(sym, 0)
        delta = declared.get(sym, 0)
        ratio = splits.get(sym)
        if not delta and abs(current) <= SHARE_EPS:
            continue
        if ratio is None or not math.isclose(delta, current * (ratio - 1), abs_tol=1e-6, rel_tol=1e-7):
            raise ValueError(f"The {sym} split on {day} could not be reconciled to reported shares.")
        positions[sym] = current + delta
    for event in events:
        cash += event["amount"]
        if event["kind"] == "trade":
            positions[event["symbol"]] += event["quantity"]
    for sym, quantity in list(positions.items()):
        if quantity < -SHARE_EPS:
            raise ValueError(f"{sym} has a sale without sufficient prior shares on {day}. Check the start date and transfers.")
        if abs(quantity) <= SHARE_EPS:
            del positions[sym]
    if cash < -0.011:
        raise ValueError(f"The cash ledger falls below zero on {day}. Check funding history or margin activity.")
    return cash


def _replay(events, assets, as_of):
    positions, cash = defaultdict(float), 0.0
    grouped, splits = _group_events(events), _split_data(events, assets)
    for day in sorted(set(grouped) | {d for d in splits if d <= as_of}):
        cash = _advance(positions, cash, day, grouped[day], splits[day])
    return dict(positions), round(cash, 2)


def _prices(asset, field, until):
    return {row["date"]: value for row in asset.get("history", []) if row.get("date", "") <= until
            and (value := _number(row.get(field))) is not None and value > 0}


def _split_factors(asset, symbol):
    # Yahoo restates past closes to its latest share basis. suffix[i] is the
    # multiplier from immediately before split i to that latest share basis.
    splits = asset.get("splits") or {}
    days = sorted(splits)
    suffix = [1.0] * (len(days) + 1)
    for i in reversed(range(len(days))):
        ratio = _number(splits[days[i]])
        if ratio is None or ratio <= 0:
            raise ValueError(f"{symbol} has an invalid split factor.")
        suffix[i] = suffix[i + 1] * ratio
    return days, suffix


def _report_session(assets, cutoff):
    # A reference series extending past a holiday confirms the preceding US
    # session. A stale cache ending before a weekday cannot establish that it
    # was a holiday. In that case require a close on the requested weekday.
    dates = {row["date"] for sym in BENCHMARKS for row in assets.get(sym, {}).get("history", [])
             if _number(row.get("close")) is not None}
    if dates and max(dates) >= cutoff:
        prior = max((d for d in dates if d <= cutoff), default=None)
        if prior and _gap(prior, cutoff) <= 4:
            return prior
    day = date.fromisoformat(cutoff)
    return (day - timedelta(days=max(day.weekday() - 4, 0))).isoformat()


def _report_mark(asset, symbol, session, cutoff):
    historical = _prices(asset, "close", cutoff).get(session)
    if historical is None:
        return None
    try:
        days, suffix = _split_factors(asset, symbol)
    except ValueError:
        return None
    # The ledger contains shares outstanding through cutoff, including any
    # splits on that date. Reverse only the later splits in the quoted close.
    return historical * suffix[bisect_right(days, cutoff)]


def _gap(start, end):
    return (date.fromisoformat(end) - date.fromisoformat(start)).days


def _benchmark_points(symbol, prices, days, flows):
    flow_index, units = 0, 0.0
    points = []
    for day in days:
        price = prices.get(day)
        if price is None:
            raise ValueError(f"{symbol} is missing an adjusted close on {day}.")
        while flow_index < len(flows) and flows[flow_index][0] <= day:
            units += flows[flow_index][1] / price
            flow_index += 1
        if units < -1e-8:
            raise ValueError(f"The withdrawal through {day} exceeds the hypothetical {symbol} balance.")
        points.append([day, round(units * price, 2)])
    return points


def _actual_points(events, assets, days):
    grouped, splits = _group_events(events), _split_data(events, assets)
    last_day, sessions = days[-1], set(days)
    prices, factors = {}, {}
    for symbol in {e["symbol"] for e in events if e["symbol"]}:
        asset = assets.get(symbol, {})
        prices[symbol] = _prices(asset, "close", last_day)
        # Market closes are split adjusted to today's shares. Convert the
        # contemporaneous broker share count to that same unit on each day.
        factors[symbol] = _split_factors(asset, symbol)
    cash, positions, points = 0.0, defaultdict(float), []
    for day in sorted(sessions | {d for d in grouped if d <= last_day} | {d for d in splits if d <= last_day}):
        cash = _advance(positions, cash, day, grouped[day], splits[day])
        if day not in sessions:
            continue
        value = cash
        for sym, quantity in positions.items():
            close = prices[sym].get(day)
            if close is None:
                raise ValueError(f"{sym} has no closing price for {day}. Refresh its price history.")
            split_days, suffix = factors[sym]
            value += quantity * suffix[bisect_right(split_days, day)] * close
        points.append([day, round(value, 2)])
    return points


def _index_lines(flows, assets, as_of, start):
    result = {"series": [], "issues": [], "flows": flows}
    histories = {sym: _prices(assets.get(sym, {}), "adjusted", as_of) for sym in BENCHMARKS}
    days = sorted(set().union(*(p.keys() for p in histories.values())))
    days = [d for d in days if d >= start]
    if not days or _gap(start, days[0]) > 4 or any(_gap(a, b) > 7 for a, b in zip(days, days[1:])):
        result["issues"].append("Daily benchmark history does not cover the activity period. Refresh market data from its start date.")
        return result, []
    if _gap(days[-1], as_of) > 4:
        result["issues"].append(f"Available market history ends on {days[-1]}.")
    if flows[-1][0] > days[-1]:
        result["issues"].append("New activity after the latest market close will appear with the next available session.")
    for sym, name in BENCHMARKS.items():
        try:
            points = _benchmark_points(sym, histories[sym], days, flows)
        except ValueError as error:
            result["issues"].append(str(error))
            continue
        result["series"].append({"symbol": sym, "name": name, "points": points})
    return result, days


def _comparison(events, assets, as_of, blockers, actual_problems):
    if blockers:
        return {"series": [], "issues": list(blockers), "flows": []}
    daily = defaultdict(float)
    for event in events:
        if event["kind"] == "flow":
            daily[event["date"]] += event["amount"]
    flows = [[day, round(amount, 2)] for day, amount in sorted(daily.items()) if abs(amount) >= .005]
    if not flows or flows[0][1] <= 0:
        return {"series": [], "issues": ["The report needs an identifiable opening cash contribution for this comparison."],
                "flows": flows}
    result, days = _index_lines(flows, assets, as_of, min(flows[0][0], events[0]["date"]))
    if actual_problems:
        result["issues"].extend(actual_problems)
    elif days:
        try:
            points = _actual_points(events, assets, days)
        except ValueError as error:
            result["issues"].append(str(error))
        else:
            result["series"].insert(0, {"symbol": "PORTFOLIO", "name": "Your portfolio", "points": points})
    return result


def purchase_comparison(fills, market, as_of=None, *, fills_complete=False):
    """Benchmark the gross executed buys of a buy-only account, including DRIPs.

    The input is a deduplicated execution list from the broker's paginated
    orders API. Each purchase buys fractional units at that day's market close
    (or the next available session). This view excludes fees and has no actual
    account-value line. Purchase dollars may include reinvested income.
    """
    def unavailable(message):
        return {"series": [], "issues": [message], "flows": []}

    if not fills_complete:
        return unavailable("Sync a complete Robinhood equity order history to compare historical purchases.")
    as_of = (as_of or date.today().isoformat())[:10]
    daily = defaultdict(float)
    for fill in fills or []:
        if fill.get("side") == "sell":
            return unavailable("This history includes sales. Use the account activity report to compare deposits and withdrawals without counting reinvested sale proceeds twice.")
        qty, price = _number(fill.get("quantity")), _number(fill.get("price"))
        try:
            day = date.fromisoformat(fill.get("date") or "").isoformat()
        except (ValueError, TypeError):
            return unavailable("A fill has no valid execution date. Sync Robinhood again.")
        if fill.get("side") != "buy" or not qty or qty <= 0 or not price or price <= 0 or day > as_of:
            return unavailable("The order history contains an incomplete or out-of-period execution.")
        daily[day] += qty * price
    if not daily:
        return unavailable("No executed stock or fund purchases are available for this account.")
    flows = [[day, amount] for day, amount in sorted(daily.items())]
    result, _ = _index_lines(flows, (market or {}).get("assets", {}), as_of, flows[0][0])
    return result


def analyze(positions, cash, activity, market, overrides=None, history_complete=False, as_of=None, broker_total=None):
    """Analyze an optional single-account snapshot and an optional activity report.

    Pass positions=None for report-only mode, [] for a connected, empty account.
    as_of is the activity cutoff and is normally today (a ledger can have weekend
    activity). The chart ends at the last available trading session.
    """
    as_of = (as_of or date.today().isoformat())[:10]
    assets = (market or {}).get("assets", {})
    overrides = overrides or {}
    activity = activity or {}
    events = sorted(activity.get("events", []), key=lambda e: e["date"])
    blockers = list(activity.get("issues", []))
    if any(e["date"] > as_of for e in events):
        blockers.append("Activity extends beyond the selected account date.")
    if not events:
        blockers.append("Import a Robinhood activity report to compare the same deposits and withdrawals.")
    elif not history_complete:
        blockers.append("Confirm that the report covers this account from opening through the snapshot date.")
    issues = list(activity.get("issues", []))
    ledger_issues, balance, ledger_cash = [], {}, None
    if not blockers:
        try:
            balance, ledger_cash = _replay(events, assets, as_of)
        except ValueError as error:
            ledger_issues.append(str(error))
    cash = _number(cash)
    snapshot = positions is not None
    if snapshot and not blockers and not ledger_issues:
        quantities = defaultdict(float)
        for p in positions:
            quantities[p["symbol"].upper()] += _number(p.get("quantity")) or 0
        missing = sorted(k for k in set(balance) | set(quantities) if not math.isclose(balance.get(k, 0), quantities[k], abs_tol=1e-6, rel_tol=1e-8))
        if missing:
            ledger_issues.append("Report shares differ from the connected account for " + ", ".join(missing) + ".")
        if cash is not None and abs(cash - ledger_cash) > 0.02:
            ledger_issues.append("Report ending cash differs from brokerage cash. Check the account and report end date.")
    if not snapshot:
        positions = []
        if not blockers and not ledger_issues:
            positions = [{"symbol": sym, "quantity": qty} for sym, qty in balance.items()]
            cash = ledger_cash
        else:
            cash = None
            if events or blockers != ["Import a Robinhood activity report to compare the same deposits and withdrawals."]:
                issues.extend(blockers)
    issues.extend(ledger_issues)
    sleeve_values = dict.fromkeys(SLEEVES, 0.0)
    sectors = defaultdict(lambda: {"direct": 0.0, "fund": 0.0, "other": 0.0, "cash": 0.0})
    rows = []
    report_session = _report_session(assets, as_of) if not snapshot and positions else None
    for p in positions:
        sym = p["symbol"].upper()
        asset = assets.get(sym, {})
        kind = _asset_type(p, asset)
        sleeve = {"stock": "stocks", "index_fund": "index_funds"}.get(kind, "other")
        if overrides.get(sym) in SLEEVES:
            sleeve = overrides[sym]
        value, qty, price = (_number(p.get(k)) for k in ("market_value", "quantity", "price"))
        mark_from_broker = value is not None or price is not None
        price_date = p.get("price_as_of") if mark_from_broker else asset.get("date")
        if price is None and value is not None and qty:
            price = value / qty
        if not snapshot:
            price = _report_mark(asset, sym, report_session, as_of)
            price_date = report_session if price is not None else None
        elif price is None:
            price = _number(asset.get("price"))
        if value is None and price is not None and qty is not None:
            value = qty * price
        row = {
            "symbol": sym, "name": p.get("name") if p.get("name") and p["name"] != sym else asset.get("name") or sym,
            "asset_type": kind, "sleeve": sleeve, "quantity": qty, "price": price,
            "market_value": value, "sector": _sector_label(asset.get("sector") or p.get("sector") or p.get("broker_sector")),
            "price_as_of": price_date,
            "price_source": ("Robinhood" if mark_from_broker else "Market close") if value is not None else None,
            "average_cost": _number(p.get("average_cost")), "sector_as_of": asset.get("sector_as_of"),
            "sector_source": asset.get("sector_source"), "sector_weights": asset.get("sector_weights") or {},
        }
        rows.append(row)
        if value is not None:
            sleeve_values[sleeve] += value
            for name, source, exposure in _sector_parts(row, asset):
                sectors[name][source] += exposure
    priced = sum(r["market_value"] is not None for r in rows)
    holdings_available = snapshot or (not blockers and not ledger_issues)
    invested = sum(sleeve_values.values())
    invested_value = invested if holdings_available and priced == len(rows) else None
    total = invested_value + cash if cash is not None and invested_value is not None else None
    reported_total = _number(broker_total)
    if snapshot and reported_total is not None and (total is None or not math.isclose(
            total, reported_total, rel_tol=.0001, abs_tol=.02 + .01 * len(rows))):
        mismatch = "Securities and cash do not reconcile to the broker account total. An account-wide historical value line is unavailable."
        ledger_issues.append(mismatch)
        issues.append(mismatch)
    if holdings_available and cash is None:
        issues.append("Brokerage cash is unavailable. Invested weights cover priced securities.")
    if priced < len(rows):
        if snapshot:
            issues.append("Some holdings have no market value. Portfolio weights require a price for every holding.")
        else:
            issues.append(f"Some holdings lack a usable closing price for {report_session}. Refresh price history to value the report.")
    if cash:
        sectors["Cash"]["cash"] += cash
    sector_rows = []
    classified = 0.0
    for name, columns in sectors.items():
        value = sum(columns.values())
        if name.casefold() not in ("unclassified", "unknown"):
            classified += value - columns["cash"]
        sector_rows.append({"sector": name, **columns, "value": value,
                            "weight": value / total if total and total > 0 else None,
                            "invested_weight": (value - columns["cash"]) / invested_value if invested_value and invested_value > 0 else None})
    for r in rows:
        value = r["market_value"]
        r["weight"] = value / total if value is not None and total and total > 0 else None
        r["invested_weight"] = value / invested_value if value is not None and invested_value and invested_value > 0 else None
    return {
        "positions": sorted(rows, key=lambda r: (r["market_value"] is None, -(r["market_value"] or 0), r["symbol"])),
        "cash": cash, "sleeves": sleeve_values, "total": total, "priced_total": invested + (cash or 0),
        "sectors": sorted(sector_rows, key=lambda r: (-r["value"], r["sector"])),
        "coverage": {"positions": len(rows), "priced_positions": priced, "cash_known": cash is not None,
                     "holdings_available": holdings_available, "invested_value": invested_value, "sector_classified_value": classified},
        "comparison": _comparison(events, assets, as_of, blockers, ledger_issues),
        "issues": list(dict.fromkeys(issues)),
    }
