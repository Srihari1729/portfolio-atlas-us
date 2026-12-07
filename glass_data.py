"""Translate local US account and quote records into Portfolio Atlas Glass III views."""
import calendar
import math
from bisect import bisect_left, bisect_right
from collections import defaultdict, deque
from datetime import date, timedelta

import analytics as ledger
from market_catalog import ETF_CATALOG, INDEX_MUTUAL_FUNDS, PULSE


def security_id(symbol):
    """Glass uses the ticker as the US security key; it is not an ISIN."""
    return symbol.upper()


def _fund_type(symbol, kind):
    if symbol in INDEX_MUTUAL_FUNDS or kind == "fund":
        return "Mutual fund"
    if symbol in ETF_CATALOG or kind == "etf":
        return "ETF"
    return "Index fund" if kind == "index_fund" else None


def _account_no(symbol, positions, assets, overrides):
    row = positions.get(symbol, {})
    if overrides.get(symbol) == "stocks":
        return 1
    if row.get("sleeve") == "index_funds" or overrides.get(symbol) == "index_funds":
        return 2
    kind = row.get("asset_type") or assets.get(symbol, {}).get("asset_type")
    return 2 if _fund_type(symbol, kind) else 1


def _benchmarks(market):
    assets = market.get("assets", {})
    result, indices = {}, []
    for sym, label in PULSE.items():
        rows = sorted(ledger._prices(assets.get(sym, {}), "close", "9999-12-31").items())
        result[label] = {"symbol": sym, "points": rows, "source": "Yahoo Finance",
                         "sourceUrl": "https://finance.yahoo.com/quote/" + sym.replace("^", "%5E") + "/",
                         "assetClass": "Index", "pulseOnly": sym == "^VIX"}
        indices.append({"name": label, "level": rows[-1][1] if rows else None,
                        "date": rows[-1][0] if rows else None, "prev_close": rows[-2][1] if len(rows) > 1 else None})
    for label, series in (market.get("pulse_series") or {}).items():
        result[label] = dict(series)
        if series.get("assetClass") == "Index":
            # The Glass diagnostics contract uses an explicit unit only for
            # non-index instruments with a non-equity sampling cadence.
            result[label].pop("unit", None)
    return result, indices


def _xirr(flows, end, value):
    """Unique money-weighted annual rate with actual days, in percent."""
    if value is None or value <= 0 or not flows:
        return None
    grouped = defaultdict(float)
    for day, amount in flows:
        if day <= end:
            grouped[day] += amount
    grouped[end] -= value
    terms = [(date.fromisoformat(d), v) for d, v in sorted(grouped.items()) if abs(v) > 1e-9]
    if len(terms) < 2 or terms[0][1] <= 0 or not any(v < 0 for _, v in terms):
        return None
    years = [((d - terms[0][0]).days / 365, v) for d, v in terms]
    def npv(lograte):
        anchor = years[-1][0] if lograte < 0 else 0
        return sum(v * math.exp(-lograte * (t - anchor)) for t, v in years)
    left, right = -10., 15.
    signs = [v > 0 for _, v in years]
    if sum(a != b for a, b in zip(signs, signs[1:])) > 1:
        # An intervening withdrawal can produce multiple roots. Search across
        # discount rates in log space; report only a single crossing.
        roots = []
        lo = left
        f_lo = npv(lo)
        for i in range(1, 257):
            hi = left + (right - left) * i / 256
            f_hi = npv(hi)
            if f_lo == 0 or f_lo * f_hi < 0:
                roots.append((lo, hi))
            lo, f_lo = hi, f_hi
        if len(roots) != 1:
            return None
        left, right = roots[0]
    direction = 1 if npv(left) <= npv(right) else -1
    if direction * npv(left) > 0 or direction * npv(right) < 0:
        return None
    for _ in range(65):
        mid = (left + right) / 2
        if direction * npv(mid) < 0:
            left = mid
        else:
            right = mid
    return math.expm1((left + right) / 2) * 100


def _tape(profile, broker, positions, assets, overrides):
    """Use one trade source. Never count a fill twice by combining broker and CSV."""
    activity = profile.get("activity") or {}
    events = activity.get("events", [])
    report_ok = bool(events and not activity.get("issues"))
    fills_ok = bool(broker and broker.get("fills_complete"))
    last_fill = max((f["date"] for f in (broker or {}).get("fills", [])), default="")
    report_trades = report_ok and (not fills_ok or (profile.get("complete") and (profile.get("through") or "") >= last_fill))
    tape = []
    def add(day, kind, sym, amount, qty, rate, source):
        account = _account_no(sym, positions, assets, overrides) if sym else 0
        tape.append({"date": day, "kind": kind, "symbol": sym, "label": sym or ("Bank transfer" if kind in ("deposit","withdrawal") else "Account cash activity"),
                     "amount": amount, "quantity": qty, "rate": rate, "account": account,
                     "source": source, "venue": "Robinhood"})
    for payment in ledger.cash_income(profile)["entries"]:
        if payment["source"] == "Entered locally" and not payment.get("covered_by_report"):
            kind = payment["kind"]
            add(payment["date"], kind, payment.get("symbol") or "", payment["amount"], None, None, "Entered locally")
            tape[-1]["label"] = ("Cash interest" if kind == "interest" else
                                 (payment.get("symbol") or "Unassigned security") + " dividend")
    # The report uniquely establishes bank flows and non-trade cash events.
    if report_ok:
        for e in events:
            kind, amount, qty, sym = e["kind"], e["amount"], e["quantity"], e["symbol"]
            if kind == "trade":
                if report_trades:
                    source = "Activity report" if e.get("unit_price") else "Activity report · net unit rate"
                    add(e["date"], "buy" if qty > 0 else "sell", sym, abs(amount), abs(qty), e.get("unit_price") or abs(amount / qty), source)
            elif kind == "flow":
                add(e["date"], "deposit" if amount >= 0 else "withdrawal", "", abs(amount), None, None, "Activity report")
            elif kind == "split":
                add(e["date"], "action", sym, None, qty, None, "Reported split")
            elif e.get("code") in ("CDIV", "DIV"):
                add(e["date"], "dividend", e.get("instrument") or "", amount, None, None, "Activity report")
                tape[-1]["label"] = (e.get("instrument") or "Unassigned security") + " dividend"
            elif e.get("code") == "INT":
                add(e["date"], "interest", "", amount, None, None, "Activity report")
                tape[-1]["label"] = "Cash interest"
            else:
                add(e["date"], "cash", "", amount, None, None, "Activity report")
        if report_trades:
            return sorted(tape, key=lambda r: r["date"]), bool(profile.get("complete")), "report"
    if fills_ok:
        for f in broker.get("fills", []):
            price, qty = f["price"], f["quantity"]
            add(f["date"], f["side"], f["symbol"], price * qty, qty, price, "Broker execution")
            if f.get("fees") is not None:
                tape[-1]["fees"] = f["fees"]
        return sorted(tape, key=lambda r: r["date"]), True, "broker"
    return sorted(tape, key=lambda r: r["date"]), False, None


def _open_lots(symbol, pos, asset, tape, complete, day):
    # A FIFO estimate can establish remaining purchase dates when all trades
    # and share counts reconcile. Robinhood tax lots take precedence.
    if not complete or not pos["quantity"] or pos["quantity"] < 0:
        return []
    events = [e for e in tape if e["symbol"] == symbol and e["date"] <= day]
    events = [e for e in events if e["kind"] in ("buy","sell")]
    if not events:
        return []
    try:
        days, factors = ledger._split_factors(asset, symbol)
    except ValueError:
        return []
    end_factor = factors[bisect_right(days, day)]
    lots = deque()
    sides = defaultdict(set)
    for e in events:
        sides[e["date"]].add(e["kind"])
    for e in events:
        qty = e["quantity"] * factors[bisect_right(days, e["date"])] / end_factor
        if len(sides[e["date"]]) > 1 and e["source"].startswith("Activity report"):
            return []  # Same-day trade order cannot be inferred from date-only CSV.
        if e["kind"] == "buy":
            basis = e["amount"] + (e.get("fees") or 0)
            lots.append({"date": e["date"], "qty": qty, "rate": basis / qty, "corp": "T",
                         "term": None, "gl": None, "source": e["source"]})
        else:
            while lots and qty > ledger.SHARE_EPS:
                matched = min(qty, lots[0]["qty"])
                qty -= matched
                lots[0]["qty"] -= matched
                if lots[0]["qty"] <= ledger.SHARE_EPS:
                    lots.popleft()
            if qty > ledger.SHARE_EPS:
                return []
    if not math.isclose(sum(l["qty"] for l in lots), pos["quantity"], rel_tol=1e-8, abs_tol=1e-6):
        return []
    if pos["average_cost"] is not None:
        reported = pos["quantity"] * pos["average_cost"]
        if not math.isclose(sum(l["qty"] * l["rate"] for l in lots), reported, abs_tol=.02 + .005 * pos["quantity"]):
            return []
    return list(lots)


def _broker_lots(raw, pos):
    if not raw:
        return []
    lots = []
    for x in raw:
        qty, cost, price = (ledger._number(x.get(k)) for k in ("quantity","cost","price"))
        if not qty or qty <= 0:
            return []
        if cost is None and price is not None:
            cost = price * qty
        if cost is None or cost < 0:
            return []
        lots.append({"date": x.get("date"), "qty": qty, "rate": cost / qty, "corp": "Broker tax lot",
                     "term": x.get("term"), "gl": None, "source": "Robinhood open tax lots"})
    if not math.isclose(sum(l["qty"] for l in lots), pos["quantity"] or 0, abs_tol=1e-6, rel_tol=1e-8):
        return []
    return lots


def _shift_months(day, n):
    yr, mo = divmod(day.year * 12 + day.month - 1 - n, 12)
    return date(yr, mo + 1, min(day.day, calendar.monthrange(yr, mo + 1)[1]))


def _periods(asset, cutoff):
    prices = ledger._prices(asset, "adjusted", cutoff)
    days = sorted(prices)
    if len(days) < 2:
        return {}
    last = days[-1]
    end = date.fromisoformat(last)
    prior = days[-2]
    result = {"1D": [(prices[last] / prices[prior] - 1) * 100, prior, last, "Adjusted close return"]}
    for key, months in (("1W", 0), ("1M", 1), ("3M", 3), ("6M", 6), ("1Y", 12), ("3Y", 36), ("5Y", 60), ("all", None)):
        target = end - timedelta(days=7) if months == 0 else _shift_months(end, months) if months else date.fromisoformat(days[0])
        i = bisect_right(days, target.isoformat()) - 1
        if i < 0 or (target - date.fromisoformat(days[i])).days > 7:
            continue
        first = days[i]
        result[key] = [(prices[last] / prices[first] - 1) * 100, first, last, "Adjusted close return"]
    return result


def _cap_band(cap):
    if cap is None or cap <= 0:
        return None
    if cap >= 10e9:
        return "Large cap"
    if cap >= 2e9:
        return "Mid cap"
    if cap >= 300e6:
        return "Small cap"
    return "Micro cap"


def _holding(pos, asset, number, lots, asof, cost_source):
    sym, qty, cmp = pos["symbol"], pos["quantity"], pos["price"]
    marked = (pos.get("price_as_of") or "")[:10] or None
    cost = pos["average_cost"] * qty if pos["average_cost"] is not None and qty is not None else None
    if lots and (cost is None or cost_source == "Robinhood open tax lots"):
        cost = sum(l["qty"] * l["rate"] for l in lots)
    closes = ledger._prices(asset, "close", marked or asof)
    days = sorted(closes)
    prior = move = impact = lo = hi = None
    if marked and cmp is not None:
        try:
            split_days, factors = ledger._split_factors(asset, sym)
            factor = factors[bisect_right(split_days, marked)]
        except ValueError:
            factor = None
        i = bisect_left(days, marked) - 1
        if factor and i >= 0 and ledger._gap(days[i], marked) <= 7:
            prior = closes[days[i]] * factor
            move = 100 * (cmp / prior - 1)
            impact = (cmp - prior) * qty if qty is not None else None
        if factor and len(days) > 1:
            start = (date.fromisoformat(marked) - timedelta(days=364)).isoformat()
            if days[0] <= start and marked in closes:
                recent = [closes[d] * factor for d in days[bisect_left(days, start):]]
                lo, hi = min(recent), max(recent)
    fund_type = _fund_type(sym, pos["asset_type"]) if number == 2 else None
    fv = pos["market_value"]
    fund_xirr = (_xirr([(l["date"], l["qty"] * l["rate"]) for l in lots], marked, fv)
                 if marked and number == 2 and all(l["date"] and l["date"] <= marked for l in lots) else None)
    cap = pos.get("market_cap") or asset.get("market_cap")
    if lo is None or hi is None:
        lo, hi = pos.get("week52_low"), pos.get("week52_high")
    return {"isin": sym, "symbol": sym, "name": pos["name"], "account": number,
            "asset": "Equity" if number == 1 else "MF/ETF", "usFundType": fund_type or ("Fund" if number == 2 else None),
            "usAssetType": pos["asset_type"], "sleeve": pos["sleeve"], "qty": qty, "cmp": cmp, "cur_value": fv,
            "cost_value": cost, "costSource": cost_source, "gain": fv - cost if cost is not None and fv is not None else None, "mf_xirr": fund_xirr,
            "sector": pos["sector"], "live": bool(marked and cmp is not None and marked == asof),
            "snapshotAt": marked, "quoteDate": marked, "quoteSource": pos.get("price_source"),
            "previousClose": prior, "day_chg": impact, "navMove": move if number == 2 else None,
            "pe": pos.get("pe") or asset.get("pe"), "mcap": cap, "mcap_bucket": _cap_band(cap),
            "forwardPE": asset.get("forward_pe"), "issuerDividendRate": asset.get("dividend_rate"),
            "issuerDividendYield": asset.get("dividend_yield"),
            "wk52_low": lo, "wk52_high": hi, "rangeDate": marked if lo is not None else None,
            "fundamentalsDate": pos.get("fundamentals_date") or asset.get("fundamentals_date"), "valuationUnitFactor": 1,
            "sector_as_of": pos.get("sector_as_of"), "sector_source": pos.get("sector_source")}


def _basket(rows, assets, cutoff, calendar_days):
    # Reprice only the selected securities. Cash and changes in held units are
    # outside this fixed basket. Matched-interval risk excludes missing marks
    # at either endpoint and uses the same share count on both sides.
    basket = []
    for row in rows:
        sym = row["symbol"]
        if row["cur_value"] is None or row["qty"] is None or row["cur_value"] < 0:
            return [], []
        if row["cur_value"] == 0:
            continue
        asset = assets.get(sym, {})
        try:
            split_days, suffix = ledger._split_factors(asset, sym)
        except ValueError:
            return [], []
        qty = row["qty"] * suffix[bisect_right(split_days, cutoff)]
        basket.append((row, qty, ledger._prices(asset, "close", cutoff)))
    total = sum(row["cur_value"] for row, _, _ in basket)
    if not total:
        return [], []
    calendar_days = calendar_days or sorted(set().union(*(prices.keys() for _, _, prices in basket)))
    points, risk = [], []
    previous = {}
    for day in calendar_days:
        direct = funds = covered = before = after = matched = 0
        count = eligible = 0
        marks = {}
        for row, qty, prices in basket:
            sym = row["symbol"]
            if day not in prices:
                continue
            dollars = qty * prices[day]
            marks[sym] = dollars
            count += 1
            covered += row["cur_value"]
            if row["account"] == 1:
                direct += dollars
            else:
                funds += dollars
            if sym in previous:
                before += previous[sym]
                after += dollars
                matched += row["cur_value"]
                eligible += 1
        if count:
            points.append({"date": day, "value": round(direct + funds, 2), "equity": round(direct, 2),
                           "funds": round(funds, 2), "coverage": 100 * covered / total, "missing": len(basket) - count,
                           "fallback": 0, "carried": 0, "official": False, "latest": False})
            risk.append([day, after / before - 1 if before > 0 else None, 100 * matched / total, 0, eligible, []])
        previous = marks
    if points:
        points[-1]["latest"] = True
    return points, risk


def _scope_meta(scope, analysis, positions, assets, account_for):
    available = analysis["coverage"]["holdings_available"]
    rows = [r for r in positions if scope == "all" or str(account_for(r["symbol"])) == scope]
    missing = sum(r["market_value"] is None for r in rows)
    priced = sum(r["market_value"] or 0 for r in rows)
    invested = priced if available and not missing else None
    cash = analysis["cash"] if scope == "all" else None
    total = analysis["total"] if scope == "all" else invested
    if scope == "all":
        sectors = analysis["sectors"]
    else:
        exposure = defaultdict(lambda: {"direct": 0., "fund": 0., "other": 0., "cash": 0.})
        for r in rows:
            if r["market_value"] is not None:
                for name, field, amount in ledger._sector_parts(r, assets.get(r["symbol"], {})):
                    exposure[name][field] += amount
        sectors = []
        for name, columns in exposure.items():
            value = sum(columns.values())
            weight = value / invested if invested and invested > 0 else None
            sectors.append({"sector": name, **columns, "value": value, "weight": weight, "invested_weight": weight})
        sectors.sort(key=lambda s: -s["value"])
    fund_sectors = []
    for row in rows:
        if row["market_value"] is None or (row["asset_type"] not in ("etf", "fund", "index_fund") and row["sleeve"] != "index_funds"):
            continue
        parts = ledger._sector_parts(row, assets.get(row["symbol"], {}))
        fund_sectors.append({"symbol": row["symbol"], "asof": row.get("sector_as_of"),
                             "observed": row.get("sector_observed"), "source": row.get("sector_source"),
                             "parts": [{"sector": name, "value": value} for name, _, value in parts]})
    return {"total": total, "invested": invested, "pricedValue": priced, "available": available, "unpriced": missing,
            "cash": cash, "positions": len(rows), "sectorRows": sectors, "fundSectors": fund_sectors,
            "accountXirr": None, "actualHistory": []}


def _empty_account(n, indices, asof, close_date, stamp):
    return {"number": n, "label": "Direct & other securities" if n == 1 else "Funds", "holdings": [],
            "lots": {}, "trades": [], "indices": indices,
            "meta": {"date": asof, "closeDate": close_date, "live": {"market": "closed", "asof": stamp or asof,
                     "source": "Robinhood and public USD market closes"}},
            "cg": {"realized": {k: [None] * 4 for k in ("lt","st","spec")}, "open": {}},
            "totals": {"mar_total_mv": None}, "archive": {"reconciliation": [], "custody": [], "march": []}}


def _actual_by_sleeve(actual, events, assets, account_for):
    """Security values at confirmed historical account closes; cash stays unallocated."""
    if not actual:
        return {"1": [], "2": []}
    grouped = ledger._group_events(events)
    split_events = ledger._split_data(events, assets)
    symbols = {e["symbol"] for e in events if e["symbol"]}
    last = actual[-1][0]
    prices = {sym: ledger._prices(assets.get(sym, {}), "close", last) for sym in symbols}
    factors = {sym: ledger._split_factors(assets.get(sym, {}), sym) for sym in symbols}
    sessions = {d for d, _ in actual}
    cash, quantities = 0.0, defaultdict(float)
    out = {"1": [], "2": []}
    for day in sorted(sessions | {d for d in set(grouped) | set(split_events) if d <= last}):
        cash = ledger._advance(quantities, cash, day, grouped[day], split_events[day])
        if day not in sessions:
            continue
        values = {1: 0., 2: 0.}
        for sym, qty in quantities.items():
            days, suffix = factors[sym]
            values[account_for(sym)] += qty * suffix[bisect_right(days, day)] * prices[sym][day]
        for n in (1, 2):
            out[str(n)].append({"date": day, "value": round(values[n], 2)})
    return out


def glass_core(us_state, market, profile, broker):
    public, indices = _benchmarks(market)
    analysis = us_state["analysis"]
    assets = market.get("assets", {})
    positions = {p["symbol"]: p for p in analysis["positions"]}
    overrides = profile.get("overrides") or {}
    def account_for(symbol):
        return _account_no(symbol, positions, assets, overrides)
    broker_day = ((broker or {}).get("as_of") or "")[:10]
    units_day = broker_day or profile.get("through") or market.get("as_of") or date.today().isoformat()
    quote_dates = [(p.get("price_as_of") or "")[:10] for p in positions.values()]
    asof = max((d for d in quote_dates if d and d <= units_day), default=None) or units_day
    close_date = market.get("as_of") or asof
    stamp = (broker or {}).get("as_of") or profile.get("through")
    accounts = {n: _empty_account(n, indices, asof, close_date, stamp) for n in (1, 2)}
    tape, complete, tape_source = _tape(profile, broker, positions, assets, overrides)
    by_symbol = defaultdict(list)
    for e in tape:
        if e["symbol"]:
            by_symbol[e["symbol"]].append(e)
        if e["kind"] in ("buy", "sell"):
            accounts[e["account"]]["trades"].append({"date": e["date"], "isin": e["symbol"], "scrip": e["symbol"],
                "bs": "B" if e["kind"] == "buy" else "S", "qty": e["quantity"], "rate": e["rate"], "value": e["amount"]})
    scopes = {s: _scope_meta(s, analysis, positions.values(), assets, account_for) for s in ("all", "1", "2")}
    period_data, etf_quotes, fund_holdings = {}, {}, {}
    history_rows = []
    for sym, p in positions.items():
        n, asset = account_for(sym), assets.get(sym, {})
        lots = _broker_lots(((broker or {}).get("tax_lots") or {}).get(sym), p)
        if lots:
            cost_source = "Robinhood open tax lots"
        else:
            lots = _open_lots(sym, p, asset, by_symbol[sym], complete, units_day)
            estimated = any(e["kind"] == "sell" for e in by_symbol[sym])
            label = ("FIFO estimate" if estimated else "Dated purchases") + (" · activity report" if tape_source == "report" else " · broker executions")
            if estimated:
                for lot in lots:
                    lot["source"] = label
            if p["average_cost"] is not None:
                cost_source = "Robinhood average acquisition cost"
            else:
                cost_source = label if lots else None
        row = _holding(p, asset, n, lots, asof, cost_source)
        accounts[n]["holdings"].append(row)
        accounts[n]["lots"][sym] = lots
        history_rows.append(row)
        period_data[sym] = _periods(asset, asof)
        if n == 2 and row["cmp"] is not None and row["usFundType"] == "ETF":
            etf_quotes[sym] = {"date": row["quoteDate"], "price": row["cmp"], "move": row["navMove"]}
        if n == 2 and asset.get("fund_holdings"):
            fund_holdings[sym] = asset["fund_holdings"]
    report = us_state.get("report") or {}
    comparison = analysis.get("comparison") or {}
    actual = next((s["points"] for s in comparison.get("series", []) if s["symbol"] == "PORTFOLIO"), [])
    if actual:
        scopes["all"]["actualHistory"] = [{"date": d, "value": v} for d, v in actual]
        for s, marks in _actual_by_sleeve(actual, (profile.get("activity") or {}).get("events", []), assets, account_for).items():
            scopes[s]["actualHistory"] = marks
        end, final = actual[-1]
        scopes["all"]["accountXirr"] = _xirr(comparison["flows"], end, final)
    trade_days = [e["date"] for e in tape if e["kind"] in ("buy", "sell")]
    filtered_days = sorted({p[0] for name in PULSE.values() for p in public[name]["points"] if p[0] <= units_day})
    history = {"asof": close_date, "portfolioAsOf": units_day, "custody": units_day,
               "tradeCoverage": [min(trade_days), max(trade_days)] if trade_days else None,
               "cashCoverage": None, "scopes": {}}
    if tape_source == "report":
        known_start = report.get("from") or (tape[0]["date"] if tape else None)
        known_end = profile.get("through")
        if known_start and known_end:
            history["cashCoverage"] = [known_start, known_end]
    elif trade_days:
        if profile.get("through") and report.get("from") and not report.get("issues"):
            history["cashCoverage"] = [report["from"], profile["through"]]
    for s, meta in scopes.items():
        selected = [r for r in history_rows if s == "all" or str(r["account"]) == s]
        points, risk = _basket(selected, assets, units_day, filtered_days)
        history["scopes"][s] = {"points": points, "risk": risk, "statements": [],
                                "events": [e for e in tape if s == "all" or str(e["account"]) == s],
                                "actualHistory": meta["actualHistory"]}
    dividends = {}
    for account in (0, 1, 2):
        receipts = [e for e in tape if e["kind"] == "dividend" and e["account"] == account]
        if receipts:
            dividends[account] = {"count": len(receipts), "total": round(sum(e["amount"] for e in receipts), 2),
                                  "from": receipts[0]["date"], "through": receipts[-1]["date"], "receipts": receipts}
    realized = defaultdict(list)
    for record in (broker or {}).get("realized", []):
        sym, gain = record.get("symbol"), ledger._number(record.get("gain"))
        if not sym or not record.get("date") or record.get("asset_class") != "equity" or gain is None:
            continue
        n = account_for(sym)
        realized[n].append({"date": record["date"], "isin": sym, "symbol": sym, "gain": gain, "basis": None,
                            "quantity": record.get("quantity"), "price": record.get("price"), "side": record.get("side"),
                            "source": "Robinhood realized performance"})
    scopes["all"]["reportedRealized"] = ledger._number((broker or {}).get("realized_equity_total"))
    scopes["all"]["realizedComplete"] = bool((broker or {}).get("realized_complete"))
    for n in (1, 2):
        scopes[str(n)]["reportedRealized"] = sum(r["gain"] for r in realized[n]) if realized[n] and (broker or {}).get("realized_complete") else None
        scopes[str(n)]["realizedComplete"] = bool((broker or {}).get("realized_complete"))
    return {"snapshot": {"accounts": list(accounts.values()), "usScopes": scopes, "currency": "USD"},
            "release": {"id": "local-us", "custodyDate": units_day if scopes["all"]["available"] else None,
                        "savedCharts": [sym for sym in positions if assets.get(sym, {}).get("history")]},
            "analytics": {"closeDate": close_date, "periods": period_data, "realized": realized,
                          "dividends": dividends, "etfQuotes": etf_quotes, "unitActions": {}, "returnBreaks": {}},
            "benchmarks": public, "history": history, "etfs": {}, "fundholdings": fund_holdings}
