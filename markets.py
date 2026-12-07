"""US closing prices, ETF discovery, and sourced sector look-through."""
import bisect
import calendar
import concurrent.futures
import csv
import datetime as dt
import html
import io
import json
import math
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from market_catalog import BENCHMARKS, ETF_CATALOG, INDEX_MUTUAL_FUNDS, NON_INDEX_ETFS, PULSE
from market_holdings import ISHARES, SPDR, issuer_composition

CHART = "https://query1.finance.yahoo.com/v8/finance/chart/"
ITOT = "https://www.ishares.com/us/products/239724/ishares-core-sp-total-us-stock-market-etf/latest-holdings.csv"
FT = "https://markets.ft.com/data/{kind}/tearsheet/holdings?s={symbol}"
CROSS_ASSETS = {"GC=F": ("Gold", "Bullion", "USD / troy oz · futures"),
                "SI=F": ("Silver", "Bullion", "USD / troy oz · futures"),
                "BTC-USD": ("Bitcoin", "Crypto", "USD / BTC"),
                "ETH-USD": ("Ethereum", "Crypto", "USD / ETH")}
CRYPTO = {"BTC-USD", "ETH-USD"}
HORIZONS = ("1D", "1M", "3M", "6M", "YTD", "1Y", "3Y", "5Y")
SYMBOL = re.compile(r"[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)?\Z")
UTC = dt.timezone.utc
REFRESH_LOCK = threading.Lock()
SECTORS = {"Information Technology", "Financials", "Health Care", "Consumer Discretionary",
           "Communication Services", "Industrials", "Consumer Staples", "Energy",
           "Materials", "Real Estate", "Utilities"}
MORNINGSTAR_NAMES = {"Technology": "Information Technology", "Financial Services": "Financials",
                     "Healthcare": "Health Care", "Consumer Cyclical": "Consumer Discretionary",
                     "Consumer Defensive": "Consumer Staples", "Basic Materials": "Materials",
                     "Communication": "Communication Services"}
YAHOO_SECTORS = {"technology": "Information Technology", "financial_services": "Financials",
                 "healthcare": "Health Care", "consumer_cyclical": "Consumer Discretionary",
                 "consumer_defensive": "Consumer Staples", "basic_materials": "Materials",
                 "communication_services": "Communication Services", "industrials": "Industrials",
                 "energy": "Energy", "realestate": "Real Estate", "utilities": "Utilities"}
FEED_ERRORS = (OSError, ValueError, KeyError, TypeError, IndexError, OverflowError, csv.Error, ParseError, BadZipFile)


def _get(url):
    req = Request(url, headers={"User-Agent": "Mozilla/5.0 (Portfolio Atlas; personal finance dashboard)",
                                "Accept": "*/*"})
    with urlopen(req, timeout=15) as response:
        data = response.read(16_000_001)
        if len(data) > 16_000_000:
            raise ValueError("public response exceeded size limit")
        return data.decode("utf-8-sig")


def _kind(symbol, instrument=None):
    if symbol in PULSE:
        return "index"
    if symbol in INDEX_MUTUAL_FUNDS:
        return "index_fund"
    if symbol in ETF_CATALOG:
        return "etf" if symbol in NON_INDEX_ETFS else "index_fund"
    return {"EQUITY": "stock", "ETF": "etf", "MUTUALFUND": "fund"}.get(instrument, "unknown")


def _base(symbol):
    return {"name": PULSE.get(symbol) or ETF_CATALOG.get(symbol, (symbol,))[0],
            "asset_type": _kind(symbol), "sector": None, "sector_weights": {},
            "sector_as_of": None, "sector_source": None, "price": None, "date": None,
            "history": [], "splits": {}}


def _day(timestamp):
    return dt.datetime.fromtimestamp(timestamp, UTC).date().isoformat()


def _crypto_chart(symbol, first_day, now, prior):
    """Keep an entire crypto series on one venue and exclude the open UTC day."""
    today = now.date()
    keep = prior.get("quote_source") == "Coinbase Exchange" and prior.get("requested_from","9999") <= first_day.isoformat()
    saved = {row["date"]:row for row in prior.get("history",[])} if keep else {}
    start = max(first_day, dt.date.fromisoformat(max(saved))-dt.timedelta(days=1)) if saved else first_day
    try:
        while start<today:
            end = min(today,start+dt.timedelta(days=280))
            params = urlencode({"start":start.isoformat()+"T00:00:00Z", "end":end.isoformat()+"T00:00:00Z", "granularity":86400})
            candles=json.loads(_get("https://api.exchange.coinbase.com/products/"+symbol+"/candles?"+params))
            for stamp,low,high,open_,close,volume in candles:
                day = _day(stamp)
                if first_day.isoformat()<=day<today.isoformat() and _positive(close):
                    saved[day] = {"date":day,"close":close,"adjusted":close,"open":open_,
                                  "high":high,"low":low,"volume":volume}
            start=end
            if end<today:
                time.sleep(.25)
        if not saved:
            raise ValueError("No completed UTC crypto closes.")
        history=[saved[key] for key in sorted(saved)]
        return {"name":CROSS_ASSETS[symbol][0],"asset_type":"other","splits":{},"history":history,
                "price":history[-1]["close"],"date":history[-1]["date"],"quote_source":"Coinbase Exchange",
                "source_url":"https://exchange.coinbase.com/trade/"+symbol,"requested_from":first_day.isoformat()}
    except FEED_ERRORS:
        if keep:
            raise
        return _price_chart(symbol, first_day, now)


def _positive(number):
    return isinstance(number, (float, int)) and math.isfinite(number) and number > 0


def _yf_ticker(symbol):
    try:
        import yfinance as yf
    except ImportError as error:
        raise ValueError("Install the optional yfinance package to enable the Yahoo fallback.") from error
    return yf.Ticker(symbol.replace(".", "-"))


def _yf_chart(symbol, first_day, now):
    try:
        ticker = _yf_ticker(symbol)
        frame = ticker.history(start=first_day.isoformat(), end=(now.date() + dt.timedelta(days=1)).isoformat(),
                               interval="1d", auto_adjust=False, actions=True, timeout=10)
        meta = ticker.history_metadata
        if meta.get("currency") != "USD" or meta.get("symbol", "").upper() != symbol.replace(".", "-"):
            raise ValueError("no matching USD price series")
        session = meta.get("currentTradingPeriod", {}).get("regular", {})
        pending = (_day(session["start"]) if session.get("start") and session.get("end")
                   and now.timestamp() < session["end"] else None)
        rows, splits, dividends = [], {}, {}
        for stamp, item in frame.iterrows():
            day = stamp.date().isoformat()
            close = item.get("Close")
            if not _positive(close) or day == pending or (symbol in CRYPTO and day >= now.date().isoformat()):
                continue
            row = {"date": day, "close": float(close), "adjusted": None}
            for target, column in (("open", "Open"), ("high", "High"), ("low", "Low"),
                                   ("volume", "Volume"), ("adjusted", "Adj Close")):
                if _positive(value := item.get(column)):
                    row[target] = float(value)
            rows.append(row)
            if _positive(ratio := item.get("Stock Splits")):
                splits[day] = float(ratio)
            if _positive(amount := item.get("Dividends")):
                dividends[day] = float(amount)
        if not rows:
            raise ValueError("no completed USD sessions")
        return {"name": PULSE.get(symbol) or meta.get("longName") or meta.get("shortName") or symbol,
                "asset_type": _kind(symbol, meta.get("instrumentType")), "exchange": meta.get("exchangeName"),
                "history": rows, "splits": splits, "dividends": dividends, "price": rows[-1]["close"],
                "date": rows[-1]["date"], "requested_from": first_day.isoformat(),
                "quote_source": "Yahoo Finance via yfinance"}
    except Exception as error:
        raise ValueError("yfinance returned no usable price history") from error


def _price_chart(symbol, first_day, now, limited=None):
    original = None
    if limited is None or not limited.is_set():
        try:
            return {**_chart(symbol, first_day, now), "quote_source": "Yahoo Finance"}
        except FEED_ERRORS as error:
            original = error
            if limited is not None and isinstance(error, HTTPError) and error.code == 429:
                limited.set()
    try:
        return _yf_chart(symbol, first_day, now)
    except ValueError:
        if original is not None:
            raise original
        raise


def _chart(symbol, first_day, now):
    # Each refresh refetches the full requested span. Splits and distributions can
    # rebase every prior price, making partial appends unsafe.
    start = int(dt.datetime.combine(first_day, dt.time(), UTC).timestamp())
    params = urlencode({"period1": start, "period2": int(now.timestamp()) + 1,
                        "interval": "1d", "events": "div,splits", "includeAdjustedClose": "true"})
    provider_symbol = symbol.replace(".", "-")
    body = json.loads(_get(CHART + quote(provider_symbol, safe="") + "?" + params))["chart"]
    if not body.get("result"):
        raise ValueError("price provider returned no chart")
    chart = body["result"][0]
    meta = chart["meta"]
    if meta.get("symbol", "").upper() != provider_symbol or meta.get("currency") != "USD":
        raise ValueError("no matching USD price series")
    quotes = chart["indicators"]["quote"][0]
    prices = quotes["close"]
    adjusted = (chart["indicators"].get("adjclose") or [{}])[0].get("adjclose") or []
    session = meta.get("currentTradingPeriod", {}).get("regular", {})
    # Some providers include a still-changing daily candle before the closing bell.
    pending = (_day(session["start"]) if session.get("start") and session.get("end")
               and now.timestamp() < session["end"] else None)
    history = {}
    for i, (stamp, close) in enumerate(zip(chart["timestamp"], prices)):
        day = _day(stamp)
        if not _positive(close) or day == pending or (symbol in CRYPTO and day >= now.date().isoformat()):
            continue
        adj = adjusted[i] if i < len(adjusted) else None
        history[day] = {"date": day, "close": close, "adjusted": adj if _positive(adj) else None}
        for key in ("open", "high", "low", "volume"):
            values = quotes.get(key) or []
            if i < len(values) and _positive(values[i]):
                history[day][key] = values[i]
    if not history:
        raise ValueError("no completed USD sessions")
    rows = [history[day] for day in sorted(history)]
    splits = {}
    for event in chart.get("events", {}).get("splits", {}).values():
        num, den = event.get("numerator"), event.get("denominator")
        if not (_positive(num) and _positive(den)):
            raise ValueError("unusable split ratio")
        day = _day(event["date"])
        if day <= rows[-1]["date"]:
            splits[day] = splits.get(day, 1.0) * num / den
    dividends = {_day(event["date"]): event["amount"] for event in chart.get("events", {}).get("dividends", {}).values()
                 if _positive(event.get("amount")) and _day(event["date"]) <= rows[-1]["date"]}
    return {"name": PULSE.get(symbol) or meta.get("longName") or meta.get("shortName") or symbol,
            "asset_type": _kind(symbol, meta.get("instrumentType")), "splits": splits,
            "dividends": dividends,
            "exchange": meta.get("exchangeName"),
            "history": rows, "price": rows[-1]["close"], "date": rows[-1]["date"],
            "requested_from": first_day.isoformat()}


def _months_before(date, months):
    year, month = divmod(date.year * 12 + date.month - 1 - months, 12)
    return dt.date(year, month + 1, min(date.day, calendar.monthrange(year, month + 1)[1]))


def _summary(symbol, asset, category):
    rows = asset["history"]
    field = "close" if symbol in PULSE or symbol in CROSS_ASSETS else "adjusted"
    returns = dict.fromkeys(HORIZONS)
    if rows and _positive(rows[-1].get(field)):
        last = rows[-1][field]
        as_of = dt.date.fromisoformat(rows[-1]["date"])
        days = [p["date"] for p in rows]
        targets = {"1M": _months_before(as_of, 1), "3M": _months_before(as_of, 3), "6M": _months_before(as_of, 6),
                   "YTD": dt.date(as_of.year, 1, 1) - dt.timedelta(days=1),
                   "1Y": _months_before(as_of, 12), "3Y": _months_before(as_of, 36), "5Y": _months_before(as_of, 60)}
        for horizon, target in targets.items():
            j = bisect.bisect_right(days, target.isoformat()) - 1
            if j < 0 or (target - dt.date.fromisoformat(days[j])).days > 7:
                continue
            previous = rows[j].get(field)
            if _positive(previous):
                returns[horizon] = 100 * (last / previous - 1)
        if len(rows) >= 2 and _positive(rows[-2].get(field)):
            returns["1D"] = 100 * (last / rows[-2][field] - 1)
    spark = [p[field] for p in rows[-63:] if _positive(p.get(field))]
    cross = CROSS_ASSETS.get(symbol)
    return {"symbol": symbol, "name": cross[0] if cross else asset["name"], "category": category,
            "price": asset["price"], "date": asset["date"], "returns": returns,
            "sparkline": spark, "source": asset.get("quote_source", "Yahoo Finance"),
            "unit": cross[2] if cross else "points" if symbol in PULSE else "USD"}


def _sector_name(name):
    name = YAHOO_SECTORS.get(name, MORNINGSTAR_NAMES.get(name, name))
    return name if name in SECTORS else None


def _yf_profile(symbol, observed):
    try:
        info = _yf_ticker(symbol).get_info()
        if not info or info.get("symbol", symbol).upper() != symbol.replace(".", "-"):
            raise ValueError("public issuer profile unavailable")
        fields = {"pe": "trailingPE", "forward_pe": "forwardPE", "market_cap": "marketCap",
                  "week52_low": "fiftyTwoWeekLow", "week52_high": "fiftyTwoWeekHigh",
                  "dividend_yield": "dividendYield", "dividend_rate": "dividendRate"}
        result = {target: float(value) for target, field in fields.items() if _positive(value := info.get(field))}
        result.update(fundamentals_date=observed, fundamentals_source="Yahoo Finance via yfinance")
        if sector := _sector_name(info.get("sector")):
            result["profile_sector"] = sector
        if kind := info.get("quoteType"):
            result["profile_type"] = _kind(symbol, kind)
        if name := info.get("longName") or info.get("shortName"):
            result["profile_name"] = name
        return result
    except Exception as error:
        raise ValueError("yfinance returned no usable issuer profile") from error


def _yf_fund_weights(symbol, observed, mapping):
    try:
        data = _yf_ticker(symbol).funds_data
        assets, sectors = data.asset_classes, data.sector_weightings
        # Yahoo sector weights are percentages of equities. Scale them to
        # fund assets and leave any unexplained asset mix unclassified.
        stock, bond, cash = (assets.get(key, 0) for key in ("stockPosition", "bondPosition", "cashPosition"))
        if any(not isinstance(w, (float, int)) or not math.isfinite(w) or w < 0 or w > 1 for w in (stock, bond, cash)):
            raise ValueError("no comparable long-only asset mix")
        valid = {name: weight for key, weight in sectors.items()
                 if (name := _sector_name(key)) and _positive(weight) and weight <= 1}
        gross = sum(valid.values())
        weights = {name: value * stock / max(1, gross) for name, value in valid.items()}
        weights.update({name: weight for name, weight in (("Fixed income", bond), ("Cash", cash)) if weight})
        total = sum(weights.values())
        if not 0 < total <= 1.005:
            raise ValueError("no usable sector weights")
        url = "https://finance.yahoo.com/quote/" + quote(symbol.replace(".", "-"), safe="") + "/holdings/"
        result = {"sector_weights": {k: w / max(1, total) for k, w in weights.items()}, "sector_as_of": None,
                  "sector_observed": observed, "sector_source": url}
        holdings = []
        for ticker, row in data.top_holdings.iterrows():
            ticker = str(ticker).upper()
            weight = row.get("Holding Percent")
            if not SYMBOL.fullmatch(ticker) or not _positive(weight) or weight > 1:
                continue
            sector = mapping.get(ticker.replace(".", "-"), "Unclassified")
            holdings.append({"symbol": ticker, "isin": ticker, "name": str(row.get("Name") or ticker),
                             "sector": sector, "weight": float(weight) * 100})
        if holdings:
            result["fund_holdings"] = {"asof": None, "observed": observed, "source": url,
                                       "sourceLabel": "Yahoo Finance via yfinance", "holdings": holdings,
                                       "sourceNote": "Published top holdings. Yahoo does not supply a disclosure date for these rows."}
        return result
    except Exception as error:
        raise ValueError("yfinance returned no usable fund disclosure") from error


def _ishares_classifications():
    lines = _get(ITOT).splitlines()
    header = next((i for i, line in enumerate(lines) if line.startswith("Ticker,Name,Sector,")), None)
    if header is None:
        raise ValueError("iShares holdings header unavailable")
    date_text = next((r[1] for r in csv.reader(lines[:header])
                      if len(r) >= 2 and r[0].strip() == "Fund Holdings as of"), "")
    as_of = dt.datetime.strptime(date_text, "%b %d, %Y").date().isoformat()
    classifications = {}
    for row in csv.DictReader(lines[header:]):
        ticker = row["Ticker"].strip().replace(" ", "-").replace(".", "-")
        sector = _sector_name(row.get("Sector"))
        if row.get("Asset Class") == "Equity" and sector and SYMBOL.fullmatch(ticker):
            classifications[ticker] = sector
    if not classifications:
        raise ValueError("iShares sector classifications unavailable")
    return as_of, classifications


def _table_after(text, marker):
    pos = text.find(marker)
    if pos == -1:
        return {}
    table = re.search(r"<table\b.*?</table>", text[pos:], re.S | re.I)
    if not table:
        return {}
    result = {}
    for row in re.findall(r"<tr\b.*?</tr>", table[0], re.S | re.I):
        cells = [html.unescape(re.sub(r"<[^>]*>", "", s)).strip()
                 for s in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S | re.I)]
        if len(cells) >= 2:
            try:
                result[cells[0]] = [float(s.removesuffix("%").replace(",", "")) / 100 for s in cells[1:]]
            except ValueError:
                continue
    return result


def _fund_weights(symbol, is_mutual, exchange=None):
    ft_exchange = {"PCX": "PCQ", "NMS": "NMQ", "NGM": "NMQ", "NCM": "NMQ",
                   "BTS": "BTQ", "NYQ": "NYQ"}.get(exchange)
    lookup = f"{symbol}:{ft_exchange}:USD" if ft_exchange and not is_mutual else symbol
    url = FT.format(kind="funds" if is_mutual else "etfs", symbol=quote(lookup, safe=":"))
    page = _get(url)
    title = re.search(r"<title>(.*?)</title>", page, re.I | re.S)
    suffix = r"(?:,|\s+assets)" if is_mutual else r":[A-Z0-9]+:USD\b"
    if not title or not re.search(r",\s*" + re.escape(symbol) + suffix, title[1], re.I):
        raise ValueError("no matching USD fund tear sheet")
    allocation = _table_after(page, 'class="mod-asset-allocation__table"')
    # FT exposes net, short and long asset weights. Material short positions make
    # a long-only sector breakdown unsuitable for a net market-value allocation.
    if (not allocation or any(len(v) < 3 or v[0] < -0.005 for v in allocation.values())
            or any(abs(v[1]) > 0.005 for k, v in allocation.items() if k.endswith("stock"))):
        raise ValueError("no comparable long-only asset mix")
    begin = page.find('class="mod-asset-allocation__table"')
    day = re.search(r'As of ([A-Za-z]{3} \d{1,2} \d{4})', page[begin:])
    as_of = dt.datetime.strptime(day[1], "%b %d %Y").date().isoformat() if day else None
    if not as_of:
        raise ValueError("sector data date unavailable")
    weights = {}
    bond = sum(allocation.get(k, [0])[0] for k in ("US bond", "Non-US bond"))
    cash = allocation.get("Cash", [0])[0]
    if bond > 0:
        weights["Fixed income"] = bond
    if cash > 0:
        weights["Cash"] = cash
    equity = sum(allocation.get(k, [0])[0] for k in ("US stock", "Non-US stock"))
    if equity > 0:
        marker = 'data-mod-sector-type="Equity"'
        sector_rows = _table_after(page, marker)
        sector_date = re.search(r'As of ([A-Za-z]{3} \d{1,2} \d{4})', page[page.find(marker):])
        if sector_rows and sector_date and sector_date[1] == day[1]:
            # Some products normalize the sector breakdown to 100% equity; cap at
            # the reported equity allocation. An issuer's "Other" stays uncovered.
            gross = sum(v[0] for v in sector_rows.values())
            scale = min(1, equity / gross) if gross > 0 else 0
            for key, values in sector_rows.items():
                name = _sector_name(key)
                if name and values[0] > 0:
                    weights[name] = values[0] * scale
    total = sum(weights.values())
    if total <= 0 or total > 1.005:
        raise ValueError("sector breakdown unavailable or inconsistent")
    if total > 1:
        weights = {k: v / total for k, v in weights.items()}
    result = {"sector_weights": weights, "sector_source": url, "sector_as_of": as_of}
    holdings = _fund_constituents(page)
    if holdings:
        result["fund_holdings"] = {"asof": as_of, "source": url, "sourceLabel": "Morningstar via FT",
                                   "sourceNote": "Published top positions only. Date follows the tear sheet’s portfolio allocation. Unlisted assets remain outside issuer overlap.",
                                   "holdings": holdings}
    return result


def _fund_constituents(page):
    header = page.find("Portfolio weight</th>")
    if header < 0:
        return []
    holdings = []
    for row in re.findall(r"<tr\b.*?</tr>", page[header:].split("</table>", 1)[0], re.I | re.S):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.I | re.S)
        if len(cells) < 3 or not (weight := re.fullmatch(r"\s*([0-9.]+)%\s*", cells[2])):
            continue
        name = html.unescape(re.sub(r"<[^>]+>", "", re.split(r"<br\s*/?>", cells[0], flags=re.I)[0])).strip()
        ticker_match = re.search(r"[?&]s=([A-Z0-9.-]+):([A-Z]+)", cells[0])
        ticker = ticker_match[1] if ticker_match and ticker_match[2] in {"NSQ", "NYQ", "NMQ", "PCQ", "ASE"} else None
        if name:
            holdings.append({"isin": ticker, "name": name, "quantity": None, "sector": "—",
                             "weight": float(weight[1])})
    return sorted(holdings, key=lambda h: -h["weight"])


def _cache_file(cache_dir):
    return Path(cache_dir) / "us-market-v1.json"


def _read(cache_dir):
    try:
        cache = json.loads(_cache_file(cache_dir).read_text(encoding="utf-8"))
        if isinstance(cache.get("assets"), dict):
            return cache
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    return {"assets": {}, "errors": [], "refreshed_at": None}


def _snapshot(cache):
    assets = {symbol: _base(symbol) for symbol in (*PULSE, *CROSS_ASSETS, *ETF_CATALOG)}
    for symbol, values in cache["assets"].items():
        assets[symbol] = {**_base(symbol), **values}
    pulse = [_summary(s, assets[s], "US indices") for s in PULSE]
    etfs = [_summary(s, assets[s], info[1]) for s, info in ETF_CATALOG.items()]
    pulse_series = {}
    for symbol in (*PULSE, *CROSS_ASSETS):
        name, kind, unit = CROSS_ASSETS.get(symbol, (PULSE.get(symbol), "Index", "points"))
        pulse_series[name] = {"points": [[p["date"], p["close"]] for p in assets[symbol]["history"]],
                              "source": assets[symbol].get("quote_source","Yahoo Finance"),
                              "sourceUrl": assets[symbol].get("source_url") or "https://finance.yahoo.com/quote/" + quote(symbol, safe="") + "/history/",
                              "assetClass": kind, "unit": unit, "currencySymbol": "$" if symbol in CROSS_ASSETS else "",
                              "currency": "USD" if symbol in CROSS_ASSETS else "points", "pulseOnly": symbol in CROSS_ASSETS or symbol=="^VIX"}
    session = max((r["date"] for r in pulse + etfs if r["date"]), default=None)
    pulse += [_summary(s, assets[s], info[1]) for s, info in CROSS_ASSETS.items()]
    return {"assets": assets, "as_of": session,
            "refreshed_at": cache.get("refreshed_at"), "errors": cache["errors"], "pulse": pulse,
            "etfs": etfs, "pulse_series": pulse_series}


def load_market(cache_dir):
    """Read local data only. Every discovery row is visible before the first refresh."""
    data = _snapshot(_read(cache_dir))
    try:
        metrics = json.loads((Path(cache_dir)/"us-valuations.json").read_text(encoding="utf-8"))
        for symbol, asset in data["assets"].items():
            key = symbol if symbol in metrics else symbol.replace("-", ".")
            if key in metrics:
                for name, value in metrics[key].items():
                    if asset.get(name) is None and value is not None:
                        asset[name] = value
    except (OSError, ValueError, TypeError):
        pass
    return data


def _write(cache_dir, data):
    path = _cache_file(cache_dir)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(data, f, allow_nan=False, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _reason(error):
    if isinstance(error, HTTPError):
        return "public feed HTTP " + str(error.code)
    if isinstance(error, (URLError, OSError)):
        return "public feed connection failed"
    return "public feed data unavailable"


def refresh_market(cache_dir, symbols=(), start_date=None):
    """Refresh display tickers plus held/traded symbols from the earliest activity.

    Dates are ISO date strings or datetime.date. Only each public ticker and its
    requested calendar years leave the machine. No account identifiers are read.
    """
    with REFRESH_LOCK:
        return _refresh(cache_dir, symbols, start_date)


def _refresh(cache_dir, symbols, start_date):
    now = dt.datetime.now(UTC)
    today = now.date()
    default_start = _months_before(today, 60) - dt.timedelta(days=10)
    if isinstance(start_date, str):
        start_date = dt.date.fromisoformat(start_date)
    history_start = min(default_start, start_date - dt.timedelta(days=7)) if start_date else default_start
    personal = {str(s).strip().upper() for s in symbols}
    requested = {s for s in personal if len(s) <= 16 and SYMBOL.fullmatch(s)}
    cache = _read(cache_dir)
    old = cache["assets"]
    active = list(dict.fromkeys([*PULSE, *CROSS_ASSETS, *ETF_CATALOG, *sorted(requested)]))
    assets = {**old, **{s: {**_base(s), **old.get(s, {})} for s in active}}
    errors = []
    rate_limited = threading.Event()
    if personal - requested:
        errors.append("Some symbols have an unsupported format.")
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        calls = {}
        for s in active:
            start = history_start if s in requested | BENCHMARKS else default_start
            if s in PULSE or s in CROSS_ASSETS:
                start = min(start, _months_before(today, 120) - dt.timedelta(days=10))
            start = start.replace(month=1, day=1)
            future = pool.submit(_crypto_chart,s,start,now,assets[s]) if s in CRYPTO else pool.submit(_price_chart,s,start,now,rate_limited)
            calls[future] = s
        for task in concurrent.futures.as_completed(calls):
            symbol = calls[task]
            try:
                assets[symbol].update(task.result())
            except FEED_ERRORS as exc:
                old_date = assets[symbol]["date"]
                detail = "using " + old_date if old_date else "no price"
                errors.append(f"{symbol}: {_reason(exc)} ({detail}).")

        observed = today.isoformat()
        calls = {pool.submit(_yf_profile, s, observed): s for s in requested}
        for task in concurrent.futures.as_completed(calls):
            s = calls[task]
            try:
                profile = task.result()
            except FEED_ERRORS:
                continue
            sector = profile.pop("profile_sector", None)
            kind = profile.pop("profile_type", None)
            name = profile.pop("profile_name", None)
            if kind and kind != "unknown":
                assets[s]["asset_type"] = kind
            if name:
                assets[s]["name"] = name
            if sector:
                assets[s].update(sector=sector, sector_as_of=None, sector_observed=observed,
                                 sector_source="https://finance.yahoo.com/quote/" + quote(s.replace(".", "-")) + "/profile/")
            assets[s].update(profile)

        stocks = [s for s in requested if assets[s]["asset_type"] in ("stock", "unknown")]
        funds = {s for s in requested if assets[s]["asset_type"] in ("index_fund", "etf", "fund")}
        mapping = {s.replace(".", "-"): assets[s]["sector"] for s in stocks if assets[s].get("sector")}
        if stocks or funds:
            try:
                sector_day, disclosed = _ishares_classifications()
                mapping.update(disclosed)
                for s in stocks:
                    sector = disclosed.get(s.replace(".", "-"))
                    if sector:
                        assets[s].update(sector=sector, asset_type="stock",
                                         sector_as_of=sector_day, sector_source=ITOT)
            except FEED_ERRORS as exc:
                if any(not assets[s].get("sector") for s in stocks):
                    errors.append(f"US company sectors: {_reason(exc)}.")
        calls = {pool.submit(_fund_weights, s, s in INDEX_MUTUAL_FUNDS or assets[s]["asset_type"] == "fund",
                             assets[s].get("exchange")): s
                 for s in funds}
        missing_funds = set()
        for task in concurrent.futures.as_completed(calls):
            s = calls[task]
            try:
                assets[s].update(task.result())
            except FEED_ERRORS:
                missing_funds.add(s)
        calls = {pool.submit(issuer_composition, s, _get, mapping):s for s in funds if s in ISHARES or s in SPDR}
        for task in concurrent.futures.as_completed(calls):
            s = calls[task]
            try:
                composition = task.result()
            except FEED_ERRORS:
                continue  # Retain dated tear-sheet coverage if available.
            assets[s]["fund_holdings"] = composition
            weights = {}
            for row in composition["holdings"]:
                sector = row["sector"]
                if (sector in SECTORS or sector=="Cash") and row["weight"]>0:
                    weights[sector] = weights.get(sector,0)+row["weight"]/100
            total = sum(weights.values())
            if .90 <= total <= 1.005:
                assets[s].update(sector_weights={k:v/max(1,total) for k,v in weights.items()},
                                 sector_source=composition["source"],sector_as_of=composition["asof"])
                missing_funds.discard(s)
        calls = {pool.submit(_yf_fund_weights, s, observed, mapping): s for s in missing_funds}
        for task in concurrent.futures.as_completed(calls):
            s = calls[task]
            try:
                fallback = task.result()
            except FEED_ERRORS:
                detail = "using saved coverage" if assets[s]["sector_weights"] else "unclassified"
                errors.append(f"{s} sector weights unavailable ({detail}).")
                continue
            if assets[s].get("fund_holdings", {}).get("asof"):
                fallback.pop("fund_holdings", None)
            assets[s].update(fallback)
        for s in funds:
            for item in (assets[s].get("fund_holdings") or {}).get("holdings",[]):
                if item.get("sector")=="—" and item.get("isin"):
                    item["sector"] = mapping.get(item["isin"].replace(".", "-"), "Unclassified")
    cache = {"assets": assets, "errors": sorted(errors), "refreshed_at": now.isoformat(timespec="seconds")}
    _write(cache_dir, cache)
    return _snapshot(cache)
