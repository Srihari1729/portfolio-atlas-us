# Connect a Robinhood account

From the app folder, run `python3 broker.py` on macOS or Linux, or `py -3 broker.py` on Windows. The connector uses Python’s standard library. Keep the terminal open during sign-in and synchronization.

1. Sign in on Robinhood’s own website in the browser window that opens. Complete any MFA and review Robinhood’s consent screen. Robinhood may ask you to open a dedicated MCP brokerage account during enrollment. You can use the dashboard’s report import if you prefer to skip that step. [Robinhood’s onboarding guide](https://robinhood.com/us/en/support/articles/onboarding-an-external-agent/)
2. Return to the terminal. Choose a numbered entry or type `all` to sync every available account in one sign-in. Atlas shows the account type and last four characters. You can also run `python3 broker.py --all` or `py -3 broker.py --all` to choose all accounts automatically.
3. When the terminal confirms the snapshots were saved, reload the dashboard. Use **Data & connection → Brokerage account** to switch between synced accounts. Repeat the command to refresh the accounts.

## What the connection supplies

Atlas reads the selected account’s US stock and ETF positions, fractional quantities, available average costs, cash, total account value, open equity tax lots, realized equity P&L and paginated equity fills. The account-level realized figure uses Robinhood’s equity-only filter. Individual closes are shown when Robinhood identifies the asset class or the close matches an equity execution. It marks buys Robinhood identifies as recurring. Prices use the regular-session last trade, with the most recent official close as a fallback. The quote timestamp can precede the sync. Robinhood can omit prices or restrict some read tools. The dashboard labels missing fields and the connector reports incomplete reads. [Robinhood’s available tools](https://robinhood.com/us/en/support/articles/trading-with-your-agent/)

The equity orders feed provides trade executions. A cash-flow comparison also needs external deposits and withdrawals. In Robinhood, open **Account → Reports and statements → Reports → Generate new report**, choose the same brokerage account and request its full activity history. Import that CSV in Atlas. [Robinhood’s activity report instructions](https://robinhood.com/us/en/support/articles/finding-your-reports-and-statements/)

The external brokerage tools expose account cash but do not provide the account’s cash APY or a brokerage income ledger. **Cash & dividends** can display amounts recorded locally from Robinhood and payments in an existing activity CSV. Issuer dividend yields and per-share distributions in security research are public market data.

## Local storage and access

The browser authenticates directly with Robinhood. Atlas uses PKCE and a temporary callback listener on `127.0.0.1:53746`. The OAuth access token stays in memory until sync exits. The dashboard has no order-entry capability. Its connector accepts a fixed list of account, position, tax-lot, realized P&L, fill, quote and instrument tools and checks Robinhood marks each tool as read-only before calling it. Robinhood advertises the broader `internal` OAuth scope. Review the access Robinhood grants during sign-in. [Robinhood OAuth metadata](https://agent.robinhood.com/.well-known/oauth-authorization-server)

Atlas saves financial data under `~/.portfolio-atlas-us/` in your OS user profile. The broker snapshot contains positions, fills, balances, a masked account label and a locally derived account identifier. The client registration file contains a public client ID and a random salt. On macOS and Linux, newly created files are accessible only to your OS user. On Windows the files inherit your user-profile access controls. These are local plaintext files. Use a private OS account and disk encryption to protect them when the computer is off. Keep the data folder outside shared or cloud-synced directories.

To check the public OAuth endpoints without signing in, run `python3 broker.py --check`. If Robinhood rejects an old client registration, run `python3 broker.py --register-again`. On Windows substitute `py -3` for `python3`. A failed account or positions request leaves the last snapshot in place. Cash, quotes and order history can be unavailable on a successful holdings sync. Re-run sync to retry and check any warnings.
