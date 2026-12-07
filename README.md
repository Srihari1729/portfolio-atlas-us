# Portfolio Atlas Glass III · US

The Glass III dashboard for a US brokerage account. It opens on the portfolio heatmap with an empty local account. Market Pulse and the 57-fund ETF performance table work before you connect Robinhood.

## Start on your computer

1. On this GitHub page, choose **Code → Download ZIP** and extract the folder, or clone the repository.
2. Install [Python 3.10 or later](https://www.python.org/downloads/) if necessary. Atlas runs with the standard library. Install the optional yfinance package for fallback history, issuer fundamentals and fund allocations. On macOS or Linux, run `python3 -m venv .venv` and `.venv/bin/python -m pip install -r requirements.txt`. On Windows, run `py -3 -m venv .venv` and `.venv\Scripts\python.exe -m pip install -r requirements.txt`. The launchers use the virtual environment when it exists.
3. Open a terminal in the extracted folder and run the matching command below. On macOS and Windows you can also use the included **Open Portfolio Atlas** launcher.

| Computer | Command |
| --- | --- |
| macOS or Linux | `python3 server.py` |
| Windows | `py -3 server.py` |

Your browser opens the dashboard on your own computer. Keep the terminal open. If the browser does not open, use the full private launch link printed in the terminal. Close the terminal or press Ctrl+C to stop the app.

## Bring in your account

1. Open **Data & connection → Connect Robinhood**. Authorize access on Robinhood's website, then select a brokerage account or enter `all` in the launcher terminal to sync every available account in one sign-in. Use the **Brokerage account** selector under **Data & connection** to switch between synced accounts. Robinhood may offer external-agent account enrollment. The [connector guide](BROKER.md) explains permissions, account eligibility and the CSV alternative.
2. **Market Pulse** refreshes the public catalog on launch when its cache is stale. Click **Refresh market data** to include the held and traded tickers from your synced accounts. Atlas keeps the previous cache available when a provider fails. Check each instrument’s close date and the allocation disclosures.
3. The direct sync supplies holdings and available equity activity. A CSV is optional. To enable a deposit-matched comparison, generate the selected account's activity report from opening through your chosen end date. In **Data & connection** choose the file, enter the requested end date, confirm full coverage when applicable, and select **Import on this computer**. Refresh market data again to fetch the full historical period. Each report replaces the previous report for that account. [Robinhood report instructions](https://robinhood.com/us/en/support/articles/finding-your-reports-and-statements/)

A full activity report also works on its own. Atlas stores report-only imports and SIP plans in their own local profile. Once you connect a brokerage account, import the matching report into that account's profile. Switching accounts selects that account's settings. If the browser loses the startup session, reopen the private launch link from the terminal.

## Glass III workspace

Use **Appearance** to choose one of 18 finishes and a system, light or dark display mode. The toolbar includes security search and balance masking. The combined view has separate stock and fund scopes. The app uses your local browser at port 4207. Appearance settings and watchlists are kept separately for each account. To use another port, set `ATLAS_PORT` before launching.

| Workspace | Included features |
| --- | --- |
| Overview and latest session | Account briefing, market pulse, largest positions, sector exposure, daily contributors and US market breadth |
| Holdings and security research | Searchable holdings index, filters, mobile layouts, CSV exports, issuer research, price history, evidence and watchlists |
| Heatmaps | Value-weighted sector tiles, equal-sized name tiles, metric matrix, two color palettes and US exchange maps |
| Performance and risk | Position returns, attribution, sector shocks, fixed-basket history, benchmark comparison, drawdown and risk diagnostics |
| Activity and sources | Trades, available cash records, classification and pricing evidence, and a downloadable private offline snapshot |

Drag across a supported price or risk chart, select **Pick points**, or use Shift and the arrow keys to measure an interval. Use **Clear measurement** or Escape to clear it, and **Undo** or Ctrl/Cmd+Z to restore it. **Compare** overlays up to three securities. **Benchmark comparison** replays your investment cash flows. Historical basket charts reprice the holdings in the snapshot, while the contribution chart uses the actual dated activity in your report.

Some panels need an activity report, complete purchase history, market refresh or issuer disclosures. Missing evidence is marked in the corresponding view. A downloaded offline HTML contains the owner's personal financial data. Keep it on the owner's computer.

## US investing views

- **Individual stocks** shows direct positions, fractional shares, current value and weights. Other holdings have a separate table. A group selector lets you correct a security's classification.
- **Index funds & SIP** keeps index fund holdings, your contribution plan and broker-identified recurring executions together. A saved plan records the ticker, amount and frequency. Schedule actual orders in Robinhood.
- **Sector allocation** adds each direct stock's market value and the holding value of each fund multiplied by its underlying sector weights. The table shows direct and fund contributions separately. Cash and unclassified exposures stay visible. Fund data carries an as-of date, and allocations change between disclosures.
- **Allocation** charts directly held equities by sector and lists direct and fund exposure side by side. Expand a sector to view each contributing fund and its disclosure date when available.
- **S&P 500 trade replay** invests the dollar cost of each executed buy and withdraws the net proceeds of each sell at SPY’s adjusted close. The comparison shows matching trade-date cash, the hypothetical SPY value and the reconstructed actual holdings when closing prices and trade coverage allow it. Dividends in SPY are reflected through adjusted prices. Brokerage cash and personal income payments are outside the replay.
- **Cash & dividends** shows the Robinhood cash balance and any documented income records. The external brokerage API does not supply an account APY or a dividend and interest payment ledger. Record amounts locally from Robinhood or use an activity report you already have for payment history.
- **Benchmark comparison** replays external deposits and withdrawals from a complete report. Each hypothetical fund receives the same net cash flow at that session's adjusted close or the next available close. SPY tracks the S&P 500, QQQ the Nasdaq-100, VTI the total US stock market and DIA the Dow Jones Industrial Average. The actual line uses stock and fund closing values plus ledger cash. Incomplete, unsupported or unreconciled activity can prevent a line from appearing. A second view uses eligible buy-only brokerage execution history to compare gross purchase spending. This includes reinvested dividends and excludes fees. Sales disable that view because proceeds can be reinvested.
- **US Market Pulse** covers the S&P 500, Nasdaq Composite, Dow, Russell 2000 and VIX alongside USD gold and silver futures, Bitcoin and Ethereum. Each instrument shows its own close date. **ETF performance** lets you search, filter and rank 57 US-listed ETFs across equities, bonds, sectors, international markets and real assets. Returns are cumulative in USD, computed from adjusted closes. Index levels use price changes. Data is delayed, and prices and sector classifications can be unavailable.

## Privacy and data sources

The server listens only on `127.0.0.1` and requires a random per-launch session key for account data and updates. Keep the launch URL private. Web assets are local. Portfolio files, reports, SIP plans and market caches are stored outside the checkout in `~/.portfolio-atlas-us/`. This folder contains personal financial information in plaintext, protected by your operating system account. Use a private OS login and disk encryption, and keep that folder out of shared drives. The optional `ATLAS_DATA_DIR` setting selects another private directory outside the code checkout.

Signing in contacts Robinhood directly. OAuth tokens stay in process memory for that sync. Atlas calls only read operations. Robinhood's authorization grant can cover broader access. Refreshing prices contacts market data providers with public tickers and dates. Atlas does not send them your quantities, balances or transaction amounts. Opening a company research tab may also request its public chart, filings, fundamentals or headlines. GitHub distributes the application source.

US equity, ETF and metal futures prices come from Yahoo Finance. Bitcoin and Ethereum use Coinbase Exchange USD daily candles when available, with a Yahoo Finance fallback. Direct US company sectors come from iShares fund holdings. Dated fund allocations use Financial Times fund tear sheets with Morningstar data. Company filings link to SEC EDGAR. Exchange maps use a dated TradingView stock screen and disclose the number of usable listings. Issuer-reported constituents are used when available. Partial fund disclosures show their coverage. Coverage varies by symbol. [Yahoo Finance adjusted closes](https://help.yahoo.com/kb/SLN28256.html) · [iShares holdings](https://www.ishares.com/us/products/239724/ishares-core-sp-total-us-stock-market-etf) · [Example fund sector allocation](https://markets.ft.com/data/etfs/tearsheet/holdings?s=VOO:PCQ:USD)

Run `python3 -m unittest discover` for local verification (Windows: `py -3 -m unittest discover`).
