"""Public instruments in the US market pages, independent of any linked account."""

PULSE = {
    "^GSPC": "S&P 500",
    "^IXIC": "Nasdaq Composite",
    "^DJI": "Dow Jones Industrial Average",
    "^RUT": "Russell 2000",
    "^VIX": "Cboe Volatility Index",
}

# Each group supplies the discovery filter and a fallback name until first refresh.
GROUPS = {
    "US market": {
        "SPY": "State Street SPDR S&P 500 ETF Trust",
        "VOO": "Vanguard S&P 500 ETF",
        "IVV": "iShares Core S&P 500 ETF",
        "VTI": "Vanguard Total Stock Market ETF",
        "ITOT": "iShares Core S&P Total U.S. Stock Market ETF",
        "SCHB": "Schwab U.S. Broad Market ETF",
        "QQQ": "Invesco QQQ",
        "QQQM": "Invesco NASDAQ 100 ETF",
        "DIA": "State Street SPDR Dow Jones Industrial Average ETF Trust",
        "IWM": "iShares Russell 2000 ETF",
        "IJH": "iShares Core S&P Mid-Cap ETF",
        "IJR": "iShares Core S&P Small-Cap ETF",
    },
    "Style & dividends": {
        "VUG": "Vanguard Growth ETF",
        "VTV": "Vanguard Value ETF",
        "SCHG": "Schwab U.S. Large-Cap Growth ETF",
        "SCHD": "Schwab U.S. Dividend Equity ETF",
        "VIG": "Vanguard Dividend Appreciation ETF",
        "VYM": "Vanguard High Dividend Yield ETF",
        "USMV": "iShares MSCI USA Min Vol Factor ETF",
        "MTUM": "iShares MSCI USA Momentum Factor ETF",
        "JEPI": "JPMorgan Equity Premium Income ETF",
    },
    "International": {
        "VT": "Vanguard Total World Stock ETF",
        "ACWI": "iShares MSCI ACWI ETF",
        "VXUS": "Vanguard Total International Stock ETF",
        "VEA": "Vanguard FTSE Developed Markets ETF",
        "VWO": "Vanguard FTSE Emerging Markets ETF",
        "IEFA": "iShares Core MSCI EAFE ETF",
        "IEMG": "iShares Core MSCI Emerging Markets ETF",
    },
    "US sectors": {
        "XLK": "Technology Select Sector SPDR ETF",
        "XLC": "Communication Services Select Sector SPDR ETF",
        "XLY": "Consumer Discretionary Select Sector SPDR ETF",
        "XLP": "Consumer Staples Select Sector SPDR ETF",
        "XLE": "Energy Select Sector SPDR ETF",
        "XLF": "Financial Select Sector SPDR ETF",
        "XLV": "Health Care Select Sector SPDR ETF",
        "XLI": "Industrial Select Sector SPDR ETF",
        "XLB": "Materials Select Sector SPDR ETF",
        "XLRE": "Real Estate Select Sector SPDR ETF",
        "XLU": "Utilities Select Sector SPDR ETF",
        "SOXX": "iShares Semiconductor ETF",
        "SMH": "VanEck Semiconductor ETF",
        "VNQ": "Vanguard Real Estate ETF",
    },
    "Fixed income": {
        "BND": "Vanguard Total Bond Market ETF",
        "AGG": "iShares Core U.S. Aggregate Bond ETF",
        "BNDX": "Vanguard Total International Bond ETF",
        "SGOV": "iShares 0–3 Month Treasury Bond ETF",
        "SHY": "iShares 1–3 Year Treasury Bond ETF",
        "IEF": "iShares 7–10 Year Treasury Bond ETF",
        "TLT": "iShares 20+ Year Treasury Bond ETF",
        "TIP": "iShares TIPS Bond ETF",
        "LQD": "iShares Investment Grade Corporate Bond ETF",
        "HYG": "iShares High Yield Corporate Bond ETF",
        "MUB": "iShares National Muni Bond ETF",
    },
    "Real assets": {
        "GLD": "SPDR Gold Shares",
        "IAU": "iShares Gold Trust",
        "SLV": "iShares Silver Trust",
        "DBC": "Invesco DB Commodity Index Tracking Fund",
    },
}

ETF_CATALOG = {ticker: (name, category) for category, funds in GROUPS.items()
               for ticker, name in funds.items()}
NON_INDEX_ETFS = {"JEPI", "GLD", "IAU", "SLV"}
INDEX_MUTUAL_FUNDS = {"VFIAX", "VTSAX", "VTIAX", "VBTLX", "FXAIX", "FSKAX",
                      "FZROX", "FZILX", "FTIHX", "SWPPX", "SWTSX", "SWISX"}
BENCHMARKS = {"SPY", "QQQ", "VTI", "DIA"}
