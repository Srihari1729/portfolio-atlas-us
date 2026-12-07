"""Issuer holdings files for covered US ETFs. Weight fields are percentage points of NAV."""
import csv
from datetime import datetime
import io
import math
import re
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ISHARES = {
    "ITOT": "239724/ishares-core-sp-total-us-stock-market-etf",
    "IVV": "239726/ishares-core-sp-500-etf",
    "IWM": "239710/ishares-russell-2000-etf",
    "IJH": "239763/ishares-core-sp-midcap-etf",
    "IJR": "239774/ishares-core-sp-smallcap-etf",
    "ACWI": "239600/ishares-msci-acwi-etf",
    "SOXX": "239705/ishares-phlx-semiconductor-etf",
}
SPDR = {"SPY","DIA","XLK","XLC","XLY","XLP","XLE","XLF","XLV","XLI","XLB","XLRE","XLU"}
NS = {"m":"http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _number(value):
    try:
        n = float(str(value).replace(",",""))
        return n if math.isfinite(n) else None
    except ValueError:
        return None


def _symbol(raw):
    raw=(raw or "").strip().replace(" ", ".").replace("/", ".")
    return raw if re.fullmatch(r"[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)?",raw) else None


def _ishares(symbol, fetch):
    url="https://www.ishares.com/us/products/"+ISHARES[symbol]+"/latest-holdings.csv"
    lines=fetch(url).splitlines()
    start=next((i for i,l in enumerate(lines) if l.startswith("Ticker,Name,") and "Sector" in l),None)
    if start is None:
        raise ValueError("No issuer holdings table.")
    meta=dict((r[0],r[1]) for r in csv.reader(lines[:start]) if len(r)==2)
    day=datetime.strptime(meta["Fund Holdings as of"],"%b %d, %Y").date().isoformat()
    result=[]
    for r in csv.DictReader(lines[start:]):
        w=_number(r.get("Weight (%)") or r.get("Market Weight"))
        if w is None or not r.get("Name"):
            continue
        equity=r.get("Asset Class")=="Equity"
        sym=_symbol(r.get("Ticker")) if equity and r.get("Location")=="United States" else None
        sector=r.get("Sector") or "Unclassified"
        if sector=="Communication":
            sector="Communication Services"
        if r.get("Asset Class") in {"Cash","Money Market","Cash Collateral and Margins"}:
            sector="Cash"
        result.append({"name":r["Name"],"isin":sym,"sector":sector,"quantity":_number(r.get("Quantity")),"weight":w})
    return day,url,result


def _spdr(symbol, direct_sectors):
    url="https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/holdings-daily-us-en-"+symbol.lower()+".xlsx"
    req=Request(url,headers={"User-Agent":"Mozilla/5.0"})
    with urlopen(req,timeout=15) as response:
        content=response.read(3_000_001)
    if len(content)>3_000_000:
        raise ValueError("Oversized issuer file.")
    with ZipFile(io.BytesIO(content)) as workbook:
        if sum(i.file_size for i in workbook.infolist())>30_000_000:
            raise ValueError("Oversized worksheet.")
        strings=["".join(e.itertext()) for e in ET.fromstring(workbook.read("xl/sharedStrings.xml"))]
        sheet=ET.fromstring(workbook.read("xl/worksheets/sheet1.xml"))
    rows=[]
    for row in sheet.findall(".//m:sheetData/m:row",NS):
        values={}
        for cell in row:
            col=re.match(r"[A-Z]+", cell.get("r",""))
            v=cell.findtext("m:v","",NS)
            if col and v:
                values[col[0]]=strings[int(v)] if cell.get("t")=="s" else v
        rows.append(values)
    if len(rows)<5 or rows[1].get("B")!=symbol:
        raise ValueError("Issuer ticker mismatch.")
    date=datetime.strptime(rows[2]["B"].removeprefix("As of "),"%d-%b-%Y").date().isoformat()
    header=next((i for i,row in enumerate(rows) if row.get("A")=="Name" and row.get("E")=="Weight"),None)
    if header is None:
        raise ValueError("Missing holdings header.")
    result=[]
    for r in rows[header+1:]:
        w=_number(r.get("E"));name=r.get("A")
        if not name or w is None:
            continue
        sym=_symbol(r.get("B"))
        sector=r.get("F")
        if sector in (None,"-"):
            sector=direct_sectors.get((sym or "").replace(".","-")) or ("Cash" if name=="US DOLLAR" else "Unclassified")
        result.append({"name":name,"isin":sym,"sector":sector,"weight":w,"quantity":_number(r.get("G"))})
    return date,url,result


def issuer_composition(symbol, fetch, sectors):
    if symbol in ISHARES:
        day,url,holdings=_ishares(symbol,fetch)
    elif symbol in SPDR:
        day,url,holdings=_spdr(symbol,sectors)
    else:
        return None
    if not holdings:
        raise ValueError("No disclosed holdings.")
    return {"asof":day,"source":url,"sourceLabel":"Issuer holdings file",
            "sourceNote":"Issuer-reported weights can differ from 100% due to rounding, derivatives and cash.",
            "holdings":sorted(holdings,key=lambda h:-h["weight"])}
