"""Public US market and security research for Glass. Account state never enters this cache."""
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
from email.utils import parsedate_to_datetime
import html
import json
import math
import os
from pathlib import Path
import re
import statistics
import tempfile
import time
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import markets

UTC = dt.timezone.utc
try:
    EASTERN = ZoneInfo("America/New_York")
except ZoneInfoNotFoundError:  # Windows can use the provider's offset for the dated intraday tape.
    EASTERN = None
ERRORS = (*markets.FEED_ERRORS, ET.ParseError)
TV = "https://scanner.tradingview.com/america/scan"
TV_PAGE = "https://www.tradingview.com/screener/"
SP500 = "https://www.tradingview.com/symbols/SPX/components/"
ICI = "https://www.ici.org/research/stats/combined_flows"
GLOBAL = (("^N225", "Nikkei 225", "Japan", "Asia", "points"), ("^HSI", "Hang Seng", "Hong Kong", "Asia", "points"),
          ("^KS11", "KOSPI", "South Korea", "Asia", "points"), ("^FTSE", "FTSE 100", "United Kingdom", "Europe", "points"),
          ("^GDAXI", "DAX", "Germany", "Europe", "points"), ("^FCHI", "CAC 40", "France", "Europe", "points"),
          ("^GSPC", "S&P 500", "US large caps", "United States", "points"),
          ("^IXIC", "Nasdaq Composite", "Nasdaq listings", "United States", "points"),
          ("^DJI", "Dow Jones Industrial Average", "US blue chips", "United States", "points"),
          ("DX-Y.NYB", "US Dollar Index", "ICE Dollar Index", "Rates & commodities", "points"),
          ("BZ=F", "Brent crude", "Front-month futures · USD/bbl", "Rates & commodities", "USD"),
          ("^TNX", "US 10-year Treasury", "Yield · change in basis points", "Rates & commodities", "yield"),
          ("^VIX", "Cboe VIX", "US equity volatility", "Rates & commodities", "points"))
SECTOR_ETFS = {"XLC":"Communication Services","XLY":"Consumer Discretionary","XLP":"Consumer Staples",
               "XLE":"Energy","XLF":"Financials","XLV":"Health Care","XLI":"Industrials","XLB":"Materials",
               "XLRE":"Real Estate","XLK":"Information Technology","XLU":"Utilities"}
METRICS = {"TotalRevenue":"Revenue","NetIncome":"Net income","DilutedEPS":"Diluted EPS","OperatingCashFlow":"Operating cash flow",
           "TotalDebt":"Total debt","StockholdersEquity":"Book equity","OperatingIncome":"Operating income","FreeCashFlow":"Free cash flow",
           "GrossProfit":"Gross profit","EBITDA":"EBITDA","InterestExpense":"Interest expense","TotalAssets":"Total assets",
           "CurrentAssets":"Current assets","CurrentLiabilities":"Current liabilities","CapitalExpenditure":"Capital expenditure",
           "CashCashEquivalentsAndShortTermInvestments":"Cash & short-term investments"}
FIELDS = ["symbol","isin","name","series","open","high","low","close","previous","volume","turnover","trades"]
KINDS = {"chart", "financials", "news", "composition"}


def _safe(call, default):
    try:
        return call()
    except ERRORS:
        return default


def _write(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(data, f, separators=(",", ":"), allow_nan=False)
        except BaseException:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _read(path):
    return _safe(lambda: json.loads(path.read_text(encoding="utf-8")), {})


def _chart(symbol, params):
    url = markets.CHART + quote(symbol.replace(".", "-"), safe="") + "?" + urlencode(params)
    result = json.loads(markets._get(url))["chart"]["result"][0]
    if result["meta"]["symbol"].upper() != symbol.replace(".", "-").upper():
        raise ValueError("Public chart has an unexpected ticker.")
    return result


def _global(entry, day, assets):
    symbol, name, detail, region, unit = entry
    if assets.get(symbol, {}).get("history"):
        points = [[r["date"], r["close"]] for r in assets[symbol]["history"] if r["date"] <= day][-21:]
    else:
        data = _chart(symbol, {"range":"3mo","interval":"1d"})
        tz = dt.timezone(dt.timedelta(seconds=data["meta"].get("gmtoffset", 0)))
        points = []
        for timestamp, price in zip(data["timestamp"], data["indicators"]["quote"][0]["close"]):
            d = dt.datetime.fromtimestamp(timestamp, tz).date().isoformat()
            if markets._positive(price) and d <= day:
                points.append([d, price])
        points = points[-21:]
    if len(points) < 2 or points[-1][0] != day:
        raise ValueError("No local close on this date.")
    return {"symbol":symbol,"name":name,"description":detail,"region":region,"unit":unit,"points":points,
            "source":"https://finance.yahoo.com/quote/"+quote(symbol, safe="")+"/history/"}


def _minutes(day):
    data = _chart("^GSPC", {"range":"5d","interval":"5m","includePrePost":"false"})
    eastern = EASTERN or dt.timezone(dt.timedelta(seconds=data["meta"].get("gmtoffset", -18000)))
    result = []
    for timestamp, price in zip(data["timestamp"], data["indicators"]["quote"][0]["close"]):
        local = dt.datetime.fromtimestamp(timestamp, eastern)
        minute = local.hour*60 + local.minute
        if local.date().isoformat() == day and 570 <= minute < 960 and markets._positive(price):
            result.append([minute, price])
    return result


def _scan(spec):
    req = Request(TV, data=json.dumps(spec).encode(), headers={"User-Agent":"Mozilla/5.0",
                  "Content-Type":"application/json","Accept":"application/json"})
    with urlopen(req, timeout=18) as response:
        raw = response.read(12_000_001)
    if len(raw) > 12_000_000:
        raise ValueError("Screener download exceeded size limit.")
    data = json.loads(raw)["data"]
    return [row["d"] for row in data]


def _breadth(changes):
    return {"total":len(changes), "up":sum(x>0 for x in changes), "down":sum(x<0 for x in changes),
            "flat":sum(x==0 for x in changes), "median":statistics.median(changes) if changes else None}


def _universe(day):
    fields = ["name","description","exchange","type","sector","close","open","high","low","change_abs","volume",
              "market_cap_basic","float_shares_outstanding","price_earnings_ttm","number_of_trades","time","currency"]
    filters = [{"left":"exchange","operation":"in_range","right":["NYSE","NASDAQ","AMEX"]},
               {"left":"type","operation":"in_range","right":["stock","dr"]}]
    spec = {"columns":fields,"filter":filters,"range":[0,10000]}
    rows = _scan(spec)
    member_rows = _safe(lambda: _scan({"columns":["name"], "symbols":{"groups":[{"type":"index","values":["SP:SPX"]}]},
                                      "range":[0,700]}), [])
    member_names = {r[0] for r in member_rows}
    members = {sym:["Unclassified", None] for sym in member_names}
    metrics, grouped, groups = {}, {}, {}
    all_changes = []
    for sym, name, venue, kind, sector, close, op, hi, lo, change, vol, cap, floating, pe, trades, stamp, currency in rows:
        if (currency != "USD" or not stamp or markets._day(stamp) != day or not markets._positive(close)
                or not markets._positive(vol) or not isinstance(change, (int, float)) or close-change <= 0):
            continue
        previous = close - change
        move = 100 * change / previous
        venue = {"NASDAQ":"Nasdaq","AMEX":"NYSE American"}.get(venue,venue)
        all_changes.append(move)
        stock = [sym,sym,name,kind.upper(),op,hi,lo,close,previous,vol,round(vol*close,2),trades]
        grouped.setdefault(venue,[]).append(stock)
        groups.setdefault(venue,[]).append(move)
        if sym in member_names:
            members[sym] = [sector or "Unclassified", close*floating if markets._positive(floating) else None]
        if markets.SYMBOL.fullmatch(sym):
            metrics[sym] = {"market_cap":cap,"pe":pe,"fundamentals_date":day}
    venues = {}
    for venue in sorted(grouped):
        stocks = grouped[venue]
        venues[venue] = {"fields":FIELDS,"stocks":stocks,"groups":["Stock","Depositary receipt"],
                         "source":TV_PAGE,"volume":sum(r[9] for r in stocks),
                         "turnover":sum(r[10] for r in stocks),"breadth":_breadth(groups[venue])}
    if not venues:
        raise ValueError("No US stocks match the session date.")
    return {"venues":venues,"breadth":_breadth(all_changes),"breadthSource":TV_PAGE,
            "sp500":{"members":members,"constituentsSource":SP500,"capitalizationSource":TV_PAGE,
                     "capitalizationTimestamp":day,"membershipNote":"Membership uses the latest published component list."},
            "securityMetrics":metrics}


def _headlines(query, day=None):
    rss = "https://news.google.com/rss/search?" + urlencode({"q":query,"hl":"en-US","gl":"US","ceid":"US:en"})
    root = ET.fromstring(markets._get(rss))
    items = {}
    for item in root.findall(".//item"):
        title, link = item.findtext("title",""), item.findtext("link","")
        source = item.findtext("source","Google News")
        title = html.unescape(title.removesuffix(" - "+source)).strip()
        if not title or not link.startswith("https://") or not item.findtext("pubDate"):
            continue
        timestamp = parsedate_to_datetime(item.findtext("pubDate"))
        date = timestamp.astimezone(EASTERN or UTC).date().isoformat()
        if day and date != day:
            continue
        if not day and timestamp < dt.datetime.now(UTC)-dt.timedelta(days=46):
            continue
        positive = bool(re.search(r"beats? (estimates|expectations)|raises? guidance|record revenue|upgrad(e|es)",title,re.I))
        negative = bool(re.search(r"misses? (estimates|expectations)|cuts? guidance|bankruptcy|downgrad(e|es)",title,re.I))
        tone = "Mixed" if positive and negative else "Positive" if positive else "Negative" if negative else "Unclear"
        important = bool(re.search(r"earnings|acquisition|merger|dividend|buyback|bankrupt|regulatory|guidance|investigation",title,re.I))
        items.setdefault(title.casefold(), {"title":title,"url":link,"source":source,"date":timestamp.isoformat(),
                                          "tone":tone,"important":important})
    return sorted(items.values(), key=lambda x:x["date"], reverse=True)[:40]


def _session_news(day):
    d = dt.date.fromisoformat(day)
    stories = _headlines(f'(Wall Street OR "S&P 500" OR Nasdaq) stocks after:{d-dt.timedelta(days=1)} before:{d+dt.timedelta(days=1)}',day)
    return [{"topic":"US markets","headline":x["title"],"source":x["source"],"summary":"","symbols":[],
             "url":x["url"],"date":day} for x in stories[:14]]


def _fund_flows(day):
    page = markets._get(ICI)
    for table in re.findall(r"<table\b.*?</table>", page, re.S | re.I):
        end, rows = None, []
        for row in re.findall(r"<tr\b.*?</tr>", table, re.S | re.I):
            cells = [html.unescape(re.sub(r"<[^>]*>", "", cell)).strip()
                     for cell in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S | re.I)]
            if len(cells)<2:
                continue
            if re.fullmatch(r"\d{1,2}/\d{1,2}/\d{4}", cells[1]):
                end = dt.datetime.strptime(cells[1], "%m/%d/%Y").date().isoformat()
            elif end and cells[0] in {"Equity","Hybrid","Bond"}:
                amount = cells[1].replace(",","").replace("−","-")
                if re.fullmatch(r"-?\d+(?:\.\d+)?", amount):
                    rows.append({"category":cells[0], "netValue":float(amount)*1_000_000})
        if end and rows and end<=day:
            return {"source":ICI,"date":end,"rows":rows}
    raise ValueError("No published ICI table for this period.")


def _base_session(market):
    day = market.get("as_of")
    result = {"date":day,"indices":[],"sectors":[],"indicesSource":"https://finance.yahoo.com/markets/",
              "stories":[], "intraday":[]}
    for sym, name in {**markets.PULSE, **SECTOR_ETFS}.items():
        rows = market.get("assets",{}).get(sym,{}).get("history",[])
        if len(rows)<2 or rows[-1]["date"]!=day:
            continue
        last, prev = rows[-1], rows[-2]["close"]
        level = last["close"]
        record = {"name":name,"level":level,"change":100*(level/prev-1),"points":level-prev,
                  "open":last.get("open"),"high":last.get("high"),"low":last.get("low")}
        result["sectors" if sym in SECTOR_ETFS else "indices"].append(record)
    result["sectors"].sort(key=lambda r:-r["change"])
    return result


def session_market(cache_dir, market):
    result = _base_session(market)
    saved = _read(Path(cache_dir)/"session-us.json")
    if result["date"] and saved.get("date")==result["date"]:
        result.update(saved)
    result.pop("securityMetrics",None)
    return result


def refresh_session(cache_dir, market, symbols=()):
    result = _base_session(market)
    day = result["date"]
    if not day:
        return result
    path = Path(cache_dir)/"session-us.json"
    old = _read(path)
    with ThreadPoolExecutor(max_workers=6) as pool:
        universe = pool.submit(_safe, lambda:_universe(day), {})
        tape = pool.submit(_safe, lambda:_minutes(day), [])
        news = pool.submit(_safe, lambda:_session_news(day), [])
        flows = pool.submit(_safe, lambda:_fund_flows(day), {})
        globals_ = [pool.submit(_safe, lambda entry=entry:_global(entry,day,market["assets"]), None) for entry in GLOBAL]
        world = [r for f in globals_ if (r:=f.result())]
        result.update(universe.result(), intraday=tape.result(), stories=news.result(),
                      globalMarkets={"rows":world}, institutionalFlows=flows.result())
    if old.get("date")==day:
        for key in ("venues","breadth","breadthSource","sp500","securityMetrics","intraday","stories","globalMarkets","institutionalFlows"):
            if not result.get(key) or (key=="globalMarkets" and not world):
                if old.get(key):
                    result[key]=old[key]
    elif old.get("date") and old["date"]<day:
        for name, venue in result.get("venues",{}).items():
            previous=old.get("venues",{}).get(name)
            if previous:
                venue.update(previousTurnover=previous["turnover"],previousDate=old["date"])
    # Only public issuer valuation and classification data belong in this file.
    metrics=result.pop("securityMetrics",{})
    if metrics:
        _write(Path(cache_dir)/"us-valuations.json",metrics)
    _write(path,result)
    return result


def _chart_research(symbol, asset, long=False):
    if long:
        now = dt.datetime.now(UTC)
        start = markets._months_before(now.date(), 120) - dt.timedelta(days=10)
        asset = markets._price_chart(symbol, start, now)
    points = [[p["date"],p["close"],p.get("adjusted"),p.get("volume")] for p in asset.get("history",[])]
    source = asset.get("quote_source", "Yahoo Finance") + " daily closes"
    dividends = sorted([day, amount] for day, amount in (asset.get("dividends") or {}).items())
    if not points:
        raise ValueError("Price history is unavailable.")
    return {"points":points,"source":source,"currency":"USD","dividends":dividends}


def _financials(symbol):
    types = ["annual"+key for key in METRICS]
    params = urlencode({"symbol":symbol,"type":",".join(types),"period1":int(time.time())-365*86400*7,"period2":int(time.time())+86400})
    url = "https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/"+quote(symbol)+"?"+params
    metrics = {}
    for series in json.loads(markets._get(url))["timeseries"]["result"]:
        kind = series["meta"]["type"][0]
        values = {r["asOfDate"]:r["reportedValue"]["raw"] for r in series.get(kind,[]) if r and r.get("reportedValue")
                  and r.get("currencyCode")=="USD" and r.get("periodType")=="12M"}
        if kind[6:] in METRICS and values:
            metrics[METRICS[kind[6:]]] = values
    if not metrics:
        raise ValueError("No annual USD statements returned.")
    return {"metrics":metrics,"source":"Yahoo Finance annual financials"}


def _yf_financials(symbol):
    try:
        ticker = markets._yf_ticker(symbol)
        if ticker.get_info().get("financialCurrency") != "USD":
            raise ValueError("no USD statements")
        metrics = {}
        for frame in (ticker.get_income_stmt(), ticker.get_balance_sheet(), ticker.get_cash_flow()):
            for key in set(frame.index) & METRICS.keys():
                values = {stamp.date().isoformat(): float(value) for stamp, value in frame.loc[key].items()
                          if isinstance(value, (int, float)) and math.isfinite(value)}
                if values:
                    metrics[METRICS[key]] = values
        if metrics:
            return {"metrics": metrics, "source": "Yahoo Finance annual financials via yfinance"}
    except Exception as error:
        raise ValueError("yfinance annual statements are unavailable") from error
    raise ValueError("yfinance annual statements are unavailable")


def _filings(symbol):
    # EDGAR's entity autocomplete resolves exact tickers; a full text search alone
    # would also return documents merely mentioning the company.
    url = "https://efts.sec.gov/LATEST/search-index?" + urlencode({"keysTyped":symbol})
    found = json.loads(markets._get(url))["hits"]["hits"]
    for hit in found:
        fields=hit.get("_source",{})
        listing = fields.get("tickers",[])
        if isinstance(listing,str):
            listing = listing.split()
        if symbol not in listing and symbol.replace(".","-") not in listing:
            continue
        cik=str(fields.get("cik") or hit.get("_id","")).lstrip("0")
        if not cik.isdecimal() or len(cik)>10:
            continue
        data=json.loads(markets._get("https://data.sec.gov/submissions/CIK"+cik.zfill(10)+".json"))
        if symbol.replace(".","-") not in [s.replace(".","-") for s in data.get("tickers",[])]:
            continue
        recent=data["filings"]["recent"]
        items=[]
        for day,form,accession,filename in zip(recent["filingDate"],recent["form"],recent["accessionNumber"],recent["primaryDocument"]):
            if day<(dt.date.today()-dt.timedelta(days=45)).isoformat() or not filename:
                continue
            if not re.fullmatch(r"[0-9-]+",accession):
                continue
            items.append({"title":form+" · "+data["name"],"source":"SEC EDGAR","date":day,
                          "url":"https://www.sec.gov/Archives/edgar/data/"+cik+"/"+accession.replace("-","")+"/"+quote(filename,safe="/-_."),
                          "important":form in {"8-K","10-K","10-Q","20-F","6-K"}})
        return items[:30]
    return []


def _news(symbol, name):
    query = '"'+(name or symbol).replace('"','')+'" stock when:45d'
    with ThreadPoolExecutor(max_workers=2) as pool:
        press=pool.submit(_safe,lambda:_headlines(query),None)
        reports=pool.submit(_safe,lambda:_filings(symbol),None)
        stories, filings=press.result(), reports.result()
    if stories is None and filings is None:
        raise ValueError("Both news feeds are unavailable.")
    return {"stories":stories or [],"filings":filings or [],"pressError":stories is None,"filingError":filings is None}


def _research_path(cache_dir, symbol, kind):
    if not isinstance(symbol,str) or len(symbol)>16 or not markets.SYMBOL.fullmatch(symbol) or kind not in KINDS:
        raise ValueError("Unknown security or research view.")
    return Path(cache_dir)/"us-research"/(symbol+"-"+kind+".json")


def cached_research(cache_dir, market, symbol, kind):
    path = _research_path(cache_dir,symbol,kind)
    saved = _read(path)
    if saved:
        return saved
    asset = market.get("assets",{}).get(symbol,{})
    if kind=="chart":
        return _safe(lambda:_chart_research(symbol,asset), {"error":"No cached price history."})
    if kind=="composition" and asset.get("fund_holdings"):
        return asset["fund_holdings"]
    return {"error":"Public data has not been saved for this view."}


def research(cache_dir, market, symbol, kind, refresh=False):
    path = _research_path(cache_dir,symbol,kind)
    saved = _read(path)
    if not refresh and saved and time.time()-saved.get("savedAt",0)<{"chart":14400,"financials":86400,"news":3600,"composition":86400}[kind]:
        return saved
    asset=market.get("assets",{}).get(symbol,{})
    provider=symbol.replace(".","-")
    try:
        if kind=="chart":
            data=_chart_research(provider,asset,True)
        elif kind=="financials":
            data=_safe(lambda:_financials(provider), None) or _yf_financials(provider)
        elif kind=="news":
            data=_news(symbol,asset.get("name"))
        else:
            data=asset.get("fund_holdings") or _safe(
                lambda: markets._fund_weights(symbol,asset.get("asset_type")=="fund",asset.get("exchange")).get("fund_holdings"), None)
            if not data:
                data=markets._yf_fund_weights(symbol,dt.date.today().isoformat(),{}).get("fund_holdings")
            if not data:
                raise ValueError("No published constituents returned.")
        data["savedAt"]=time.time()
        _write(path,data)
        return data
    except ERRORS:
        return {**cached_research(cache_dir,market,symbol,kind),"cached":True}
