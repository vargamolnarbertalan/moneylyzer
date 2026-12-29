# Guide

Everything the [README](../README.md) leaves out: reaching the app from your phone, CSV files, backups, settings
and what the figures can't tell you.

## From your phone

The compose file publishes port 8080 on your network, so on the same Wi-Fi open
`http://<this computer's IP>:8080`. If your firewall asks, allow Docker for **private** networks only.
Everyone on that network can reach the sign-in page, so use a strong password. Traffic is plain HTTP
inside your home network; don't expose the port to the internet. For this-computer-only access put
`LIA_BIND=127.0.0.1` in a `.env` file next to `docker-compose.yml`.

## On a VPS, from anywhere

Run it behind Cloudflare Access with a Cloudflare Tunnel: no open port, and the server refuses every request that
doesn't carry a valid Access token. Step by step: [deploy-vps.md](deploy-vps.md).

## Gold

For gold held as a commodity (such as Revolut's XAU), search *gold* or *XAU* in **Add holding** and pick
**Gold (XAU)**. Quantities are troy ounces. The price is COMEX gold futures (`GC=F`) times the day's exchange rate,
about 1% above the spot price a broker shows, because no spot-gold source is free to use without an account.

## Importing CSV files

Import in this order: holdings first, then transactions and price history, which refer to holdings by
`instrument_id`. Each card on the **Import** page offers a template.

| File | First line |
|---|---|
| Holdings | `instrument_id,name,asset_type,currency,market_symbol,price_divisor,notes` |
| Transactions | `instrument_id,buy_date,side,quantity,unit_price,paid_amount,paid_currency,platform,notes` |
| Price history | `instrument_id,date,close,currency` |

- `asset_type`: `stock`, `etf`, `mutual_fund`, `government_bond` or `commodity`.
- `market_symbol`: a Yahoo ticker (`VWCE.DE`, `AAPL`, `GC=F`) or `fund:<ISIN>` for Hungarian funds
  (priced from OTP Alapkezelő, falling back to BAMOSZ). Price history is for holdings no source covers.
- `price_divisor`: `1`, or `100` for bonds quoted per 100 nominal.
- Transactions: `buy_date` (the trade date) as `YYYY-MM-DD`; `side` is `buy` or `sell` (empty means
  buy, so older files still work); `paid_amount`/`paid_currency` (fees included for a buy, net of fees
  for a sell) make P/L match your broker exactly. A sale larger than the units held on its date is
  refused with its line number. Importing the same file twice skips exact duplicates.

## What leaves your computer

The **Data & privacy** page in the app lists every outgoing request in detail. In short:

- Ticker symbols and currency pairs go to Yahoo Finance (prices every minute while the app is open in a
  browser, history daily, news hourly,
  minute or hour prices while a holding or portfolio chart shows them, and what you type in the add-holding
  search); fund ISINs go to OTP Alapkezelő / BAMOSZ.
- Your question goes to the AI model you connected, only when you ask, with your AI analyst rules,
  persona and investing preferences, and weights, percentage changes and whether a holding is sold out.
  Amounts, quantities, costs, realized profit, purchase and sale dates, platforms and holding notes are
  sent only to a model you set to full detail. A file you attach to a question goes to that model with
  that question, at either level; the app keeps only its name and size.
- Never sent anywhere: the database, your account, the CSV files you import. The app has no telemetry.

## Your data and backups

Everything lives in the `lia-data` Docker volume: the database, your app account and any AI logins
and keys. Unknown values are never shown as 0: a holding without a price or exchange rate is flagged
and left out of the total.

**Backup & restore** (in the side panel; on a phone, through Settings) exports one `.moneylyzer` file
and imports it again, on the same server or another one:

- Tick **Data** (holdings, transactions, price history, exchange rates, saved AI analyst conversations),
  **Settings** (reporting currency, live updates, display choices, AI models and persona) or both.
- **Encrypt with a password** to include your AI API keys: an unencrypted file never has them. The
  password is not stored anywhere, so a file whose password is lost can't be opened.
- Your app account (user name and password), the Claude subscription login and the cached news are
  never in a backup: each server keeps its own.
- Import shows what the file holds before anything changes, then replaces the parts you tick. What was
  there before is saved first: **Undo the last import** on the same page brings it back.

## Configuration

Set these under `environment:` in `docker-compose.yml`:

| Variable | Default | What it does |
|---|---|---|
| `LIA_DONATE_URL` | the author's link | Empty hides the "Buy me a coffee" button |
| `LIA_COOKIE_SECURE` | off | `1` behind an HTTPS reverse proxy (automatic with Cloudflare Access) |
| `LIA_CF_ACCESS_TEAM_DOMAIN`, `LIA_CF_ACCESS_AUD` (in `.env`) | off | Set both to serve only requests that carry a valid Cloudflare Access token, with HSTS ([deploy-vps.md](deploy-vps.md)); one without the other refuses to start |
| `LIA_BIND` (in `.env`) | `0.0.0.0` | Address the port is published on; `127.0.0.1` keeps it to this computer |
| `LIA_LIVE_SECONDS` | `60` | How often live prices are fetched (seconds, rounded to 15/30/60/120/300/900) until a choice is saved in Settings |

## Limitations

- No exchange rate is guessed: a holding without a rate is left out of the total and flagged.
- Realized P/L is first in, first out, with each amount converted at its own day's exchange rate.
- Yahoo quotes for some exchanges are delayed (~15 min); Hungarian fund prices arrive 1–2 business days late.
- Signals are price-trend heuristics only: no fundamentals, valuation, taxes or advice.

## Third-party services and licences

- Market data comes from Yahoo Finance (via the Apache-2.0 [yfinance](https://github.com/ranaroussi/yfinance)
  library), OTP Alapkezelő and BAMOSZ, fetched by **your** installation for your personal use. Their terms
  apply to you; this project does not redistribute their data.
- Connecting a Claude subscription downloads the **Claude Code** CLI from npm the first time (a pinned
  version, checked against npm's integrity hash), and again in the background after an app update pins a
  different version, when you use Claude (signed in, or asking the Claude model). A failed download is
  retried an hour later, then less often, at most daily. Claude Code is Anthropic's software under Anthropic's
  own terms, not MIT; it is not part of this repository or the image. AI providers' terms apply to your
  account with them.
- Everything in this repository is MIT-licensed ([LICENSE](../LICENSE)). The built web app bundles React and
  Radix UI (MIT) and Lucide icons (ISC); their licence texts ship with it as `third-party-licenses.txt`
  (Settings → About → Third-party licences).
