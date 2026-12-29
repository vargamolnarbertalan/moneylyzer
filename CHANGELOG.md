# Changelog

## 1.13.0
- **Ready-made Docker image** (`ghcr.io/vargamolnarbertalan/moneylyzer`, for amd64 and arm64): `docker compose up -d` downloads it, nothing is built on your machine. Building from source still works with `docker-compose.dev.yml`.
- **[Online demo](https://vargamolnarbertalan.github.io/moneylyzer/)**: the real interface in your browser, with invented companies, prices and answers. `python scripts/demo.py serve` runs the same market locally.
- A shorter README, and a [guide](docs/guide.md) with the details.

## 1.12.0
- **Charts show how the range did**: above every chart, the change from the start of the visible range to its end, as an amount and a percentage. Picking the whole range by hand gives the same figures. On the portfolio chart it includes money you added or took out; on Risk it is in percentage points.
- **Holdings page**: price, trend, value with its share of the portfolio, P/L and annual return for every holding, sorted by value. Filter by asset type or by gains and losses. The average cost is on the holding's own page.
- **Overview**: the same table with your five largest holdings, and a button to the full list.
- Phones: each holding is a card with its value and P/L.
- "Return" is now called "Annual return". A holding you have had for less than about a year still shows its return since the first purchase, not a yearly rate.

## 1.11.0
- **Stop**: a button in place of Send ends an answer early, and the model really stops, so it uses no more tokens. If nothing was written yet, your question and its files go back to the message box; otherwise the text so far stays, marked as stopped.
- **Answers survive leaving the app**: switch apps, lock the phone, reload or open another page, and the answer goes on. It is there when you come back, instead of a "connection dropped" error. Restarting the server still loses an answer that is being written.
- **Sending questions** (Settings, both off by default): send with Ctrl + Enter so Enter only adds a line, and hold the Send button for 0.8 seconds to send.
- Phones: long addresses, names and headlines no longer run past the edge of their card (iPhone Safari below about 400 px). The message box is fully visible above the tab bar.
- Phones: the AI analyst's buttons fit in one row, holding cards are about half as tall, small buttons are easier to hit, and a wide table fades at the edge where there is more to scroll to.
- AI answers: a link shows its site, and a tap spells out the full address. Links in the text still can't be opened; the ones under Sources can.

## 1.10.1
- AI analyst: while an answer streams in, the chat no longer jumps up a little at every new step. It only scrolls down, and only far enough to keep the newest step above the message box.

## 1.10.0
- AI analyst: answers stream in. While the analyst works you see what it is doing (Thinking, Searching the web: “the query”, Reading a site's name, Writing the answer) and the text as it is written, with the finished answer replacing it. Long research no longer ends in a “did not return a complete response within 120 seconds” error from the proxy: the connection stays busy, and a streamed answer may take up to 10 minutes. Suggested changes appear as buttons once the answer is complete. If the connection drops anyway, the answer is still saved and appears under **Recent**.
- AI answers: quotes have a neutral grey bar, as GitHub draws them.

## 1.9.0
- AI answers render GitHub-style Markdown: tables (they scroll sideways on a phone instead of breaking words), nested and task lists, quotes that hold lists and code, code blocks with their language, strikethrough, footnotes and more. Tables used to come out as one line of pipes. Links still show as text with their address and aren't clickable, and images are never loaded.

## 1.8.0
- AI analyst: the "Shares full detail" pill opens a short explanation with a link to Data & privacy, instead of an amber box that was always on screen. Your actions sit in their own row; the ready-made questions are behind one **Conversation starters** button that opens all twelve.
- Gold: more space between the price note and the cards below it.
- iPhone: the status bar and Safari's toolbar area take the tab bar's colour, so the top and bottom of the screen no longer show a darker band.

## 1.7.0
- Remove a holding from its own page: a **Remove holding** card at the bottom deletes it with all its transactions and stored prices, after a confirmation that says exactly what goes and offers a backup first. The trash icon in the Holdings list still works too.

## 1.6.0
- Gold: in Add holding, searching *gold*, *XAU* or *arany* offers **Gold (XAU)** first, for gold held as a commodity such as Revolut's XAU. Quantities are troy ounces and the suggested ID is XAU. The price is COMEX gold futures (`GC=F`) times the day's exchange rate, about 1% above the spot price a broker shows, and the holding page says so. Yahoo's XAU=F (an E-mini Utilities future, not gold) is no longer offered for these searches. No free spot-gold source can be used without an account.

## 1.5.0
- P/L in the holding's own currency: a foreign holding now also shows its P/L the way a broker app does (say +50% in USD), next to the main figure in your reporting currency (+33% in HUF). The holding page adds "In USD +50,00% · currency effect −17,00 pt", and the Overview holdings table a small "USD +50,00%" line under each foreign holding's P/L. The gap is how the exchange rate moved since you bought; both figures are right. The AI analyst can explain it too.

## 1.4.0
- **Backup & restore**: a new page (in the side panel; on a phone, through Settings) replaces the raw database download. **Export** writes one `.moneylyzer` file with your **data** (holdings, transactions, price history, exchange rates, saved AI analyst conversations), your **settings** (reporting currency, live updates, display choices, AI models and persona), or both. **Import** loads such a file on the same server or another one: it shows what the file holds, replaces the parts you tick, and keeps what was there so **Undo the last import** can bring it back (one step).
- **Encrypt with a password** (AES-256-GCM, scrypt): the only way your AI API keys go along, and only after you enter your sign-in password again. The password is stored nowhere, so a file whose password is lost can't be opened. Your app account, the Claude subscription login and cached news are never in a backup.
- A backup file is treated as untrusted: every row passes the same rules as the app's own forms and CSV imports, a saved API key is never moved to another address, imported AI models come in at relative detail, and a damaged or oversized file is refused before anything changes.
- The AI analyst persona drops invisible characters wherever it is saved or used.
- Phones: a phrase in a narrow card wraps inside the card instead of running past its edge, and big amounts shrink to fit their card instead of breaking between digits.

## 1.3.0
- Cloudflare Access: with `LIA_CF_ACCESS_TEAM_DOMAIN` and `LIA_CF_ACCESS_AUD` set, the server refuses every request (API, live stream and UI) that doesn't carry a valid Access token for that application, so reaching the server by its IP address or an open port skips nothing. The sign-in cookie is then Secure, HTTPS is enforced (HSTS), and failed sign-ins are counted per visitor rather than per tunnel. Setting one of the two without the other refuses to start. Step by step: docs/deploy-vps.md.
- The one-time setup code is 16 characters (64 bits) instead of 8. Behind Cloudflare Access, wrong codes are limited to 5 per visitor every 5 minutes, like wrong passwords.
- `docker-compose.yml` takes `LIA_BIND`, `LIA_CF_ACCESS_TEAM_DOMAIN` and `LIA_CF_ACCESS_AUD` from a `.env` file, so a VPS setup needs no edits to the file and `git pull` keeps working. `LIA_BIND=127.0.0.1` keeps the port to the machine. The default publishes it on IPv4 only (`0.0.0.0`).
- AI models: a model with a saved API key can't be moved to another address or provider type without typing its key again, so the key only goes where it was saved for. Base URLs can't hold a user name, `?` or `#`, or point at a cloud metadata address, and an OpenAI-compatible answer over 8 MB is refused instead of read whole.
- Uploads and AI questions over 1 MB need a valid session, not just a cookie with the session's name.
- Holdings page and holding page: each holding gets the same coloured initials chip the Overview list already showed, in the colour it has in the allocation pie, so a holding is easy to spot across pages. Chips show up to four characters of the holding's ID: its first part (`VWCE.DE` → VWCE, `OTP_BANK` → OTP, where it used to show "OTP_"), or its letters joined when the first part is a single letter (`S&P500` → SP50, `E.ON` → EON). Moneylyzer deliberately fetches no company logos: a logo lookup would tell an outside service which holdings you have.

## 1.2.0
- AI analyst: it also sees the Risk page's figures (concentration, exposure, last-year volatility, drawdown, worst day and month, beta, each holding's share of the risk) at both detail levels, and, at full detail only, the money-weighted return (XIRR) of each holding and of the portfolio. Not at relative detail: its per-year rate next to the P/L % would give away when a holding was bought.
- AI change cards: a notes card can no longer bring back text you cut from your notes, and a card applied with a date you picked still shows that date after a reload.
- Units and cost come only from buys and sells, by hand or through the AI analyst. The edit form no longer has Quantity and Average cost, and the holdings CSV no longer takes `quantity` or `avg_cost` (a file with them is refused; units come from the transactions CSV). A holding that still has units without a transaction is listed on the Holdings page once: pick the date you bought it and it becomes one buy.
- AI analyst: "add a holding" comes with its first buy (units, price, amount paid, platform, date), saved together in one step. When the screenshot doesn't show the full date (Revolut shows "január 2." without a year), the card shows a date field and waits for it; Apply all leaves such cards until a date is picked.
- Sell transactions: purchases became transactions, each a buy or a sell. Sales use up the oldest buys first (FIFO), so quantity, average cost and cost base follow the units still held, and every sale gets a realized P/L (proceeds minus the cost of the units it used up, each at its own day's exchange rate).
- Realized P/L per sale and per holding on the holding page, and next to Unrealized P/L on the Overview once you have sold something. Unknown pieces (a missing price or exchange rate) show a dash and a data check, never 0.
- A holding whose transactions net to zero units is "Closed": a badge in Holdings, no value or weight, left out of the allocation and the holding counts; its realized P/L still counts. The value-over-time curve subtracts sales from their date.
- A sale larger than the units held on its date is refused (with the CSV line number on import), and a purchase that a later sale needs cannot be deleted before that sale.
- Transactions CSV: an optional `side` column (`buy` or `sell`, empty means buy, so older files still work). Existing data is migrated automatically; every earlier row is a buy.
- AI analyst: with full detail it sees each transaction's side and each holding's realized P/L; both detail levels see whether a holding is closed (sold out).
- A holding whose units come only from its holding record (no transactions yet) cannot be sold from: the Sell option appears once a purchase is recorded. A CSV that lists the newest rows first, with a sale above the buy it sells, imports like an oldest-first one.
- Docker: the Connect Claude button now shows on a fresh install. Since 1.0.0 the app hid it until Claude Code was downloaded, and that download only starts from the button. A data folder Claude Code cannot be installed into or run from now says why, and a Claude Code that fails to start gives its error instead of "Server error". The card says the first connect downloads Claude Code (about 130 MB), and the "Open the sign-in page" button sits under its step instead of spilling out of the card.
- Docker: Claude Code downloads in the background with a progress bar, and the sign-in link appears by itself when it is done, so a slow connection or a reverse proxy's time limit no longer fails the click. The whole download is limited to 15 minutes.
- Docker: after an update that pins a different Claude Code, the previous one keeps working (no "Not connected", AI answers keep coming) while the new one downloads in the background. That download starts only when you use Claude (signed in, or asking the Claude model), the new version must run on this server before it replaces the old one, and a failed download is logged and retried after 1 hour, then less often (Connect Claude retries at once).
- AI models: the Model field explains what it takes. For Claude login: opus, sonnet, haiku or fable (each follows the newest version) or a full model ID that pins one; for the Claude API a full model ID; for other providers their own model name. haiku joins the suggestions.
- AI models: Effort can be set for the Claude login model too (low to max), and every Claude model gets "Model default", which leaves it to the model (medium on current Claude models in Claude login). Claude login answers kept their effort: the "high" it showed before was never applied, so it now reads "Model default".
- AI models: "List the provider's models" fills the Model suggestions from the provider itself (Claude API with your key, or an OpenAI-compatible server's model list, local ones included). Only on that click; a typed name still works.
- AI analyst: an Effort picker next to the model (Claude models). It applies to the current conversation and doesn't change the model's setting; OpenAI-compatible models show that their provider sets it. Each answer and the "thinking" line name the model and effort that ran. Model and effort are one compact button, like Claude's own model picker ("claude-opus-5-5 · high"): inside the AI analyst's message box next to Send, and next to Ask on the Overview's AI analyst card (a choice there carries over).
- AI analyst: a line in the conversation shows where the analyst's memory ends (it sees the last 24 messages); a Copy button on every answer; Export saves the conversation as a Markdown file with each answer's model, effort and sources.
- AI analyst: Recent conversations. Every answered question is saved on this server with its conversation, so you can reopen one later (on any device) and continue it with the same model, or delete one or all. Kept for 90 days after the last answer, at most the 100 newest; deleted text is wiped from the database file too. Data & privacy says so.
- AI analyst: attach files to a question with the paperclip, by dropping them on the message box, or by pasting a screenshot. Up to 5 files, 6 MB in total. Images and PDFs go as they are to models that read them (Claude login and the Claude API; images also to other providers' vision models), Excel and Word files as their text, text and CSV files as text; any other file is named to the model, so it can say it could not read it. The files go to that model with that question only, whatever its sharing level, and Moneylyzer keeps just their names and sizes (Data & privacy says so). A file the model can't take whole becomes something it can: an encrypted PDF, or PDFs over 100 pages together, go as their text, and an image over 8000 pixels or a file that can't be read is named to the model instead. A follow-up question tells the model which earlier files it no longer has. On a question with files, Claude login may search the web but not open pages, so hidden text in a file can't make it visit an address.
- Holding page: the price chart has an interval picker next to the range (1m to 4h, or daily), offering only what Yahoo serves for that span: 1-minute prices for the last week, 5 to 30 minutes for a month, hourly and 4-hour for up to a year. Each range starts from a sensible step (1W in 15 minutes, 1M hourly, 3M in 4 hours, longer daily), and a 3M range joins the others. Minute and hour prices come from Yahoo while you look (refreshed each minute, never stored) and are as traded, not adjusted for dividends like the daily ones; funds and holdings without a ticker keep daily prices. The dashed average-cost line is left out when it would flatten the curve (the note gives the figure).
- Overview: the value chart gets the same interval picker (1W to 1Y; 3Y and All stay daily) and opens on 1M in hourly steps. The total is rebuilt at each moment one of your holdings traded, from Yahoo's prices and the exchange rate at that moment; funds and holdings without minute prices count at their latest daily price, and the curve starts where every holding has a price. Refreshed each minute while in view, never stored.
- A holding you add, or whose symbol you change, gets its price and daily history on the next pass of the live refresh, not one interval later (also after fixing a mistyped ticker the same day).
- Return (XIRR): the money-weighted return of your money, from your buys, sales and today's value at their dates, in the reporting currency. On the Overview (under Unrealized P/L, over every holding with transactions, sold-out ones included), as a Return column in its holdings list (wider screens), and on each holding page. When your money has been invested for a year or more on average, it is the annual rate; otherwise it is the return for the period (what came back against what went in), labelled "since <date>, not annualised", because an annual rate would turn +3% in two weeks into +116% a year. A sold-out holding keeps the return of the period it was held. No figure where it can't be measured: holdings without transactions, an unknown price or exchange rate, or cash flows that allow more than one rate.
- Risk page (Insights → Risk): concentration (largest holding, top 3, effective number of holdings), exposure by currency and asset type, and how today's mix of holdings would have moved over 1 or 3 years: volatility, largest fall (with dates and a chart of how far below its last high it was), worst day and month, beta and correlation against MSCI World (weekly, in the reporting currency, over the weeks with stored MSCI World prices: the page says "since" when that starts later than the range), and each holding's volatility, largest fall and share of the risk. From stored prices only (nothing is fetched for it), replaying today's weights so past buys and sales don't distort it. A holding counts only with prices across the whole range; one listed part way through, without recent prices or without an exchange rate is left out and named with the reason, and holdings without a value are named under Concentration. Past prices, not a forecast. The AI analyst knows the page. On phones it is under Settings → More.
- Benchmarks: the first download takes 5 years of prices instead of 2, and an install that stored only 2 years fetches the rest once, so the 3-year risk range has MSCI World prices for beta.
- Daily prices after a split or dividend: Yahoo re-adjusts every past close then, but only the last month was updated, so older closes stayed on the old scale (a 10:1 split showed as a 90% fall on the holding page and to the AI analyst). The whole stored history is now downloaded again when that happens, once after each start (which repairs histories stored before this version), and after a pause longer than a month (a sleeping PC) instead of leaving a hole.
- For a holding with a Yahoo ticker, Yahoo's daily closes win over the range they cover, and prices you imported from a CSV fill the history before it. Yahoo's closes are adjusted for splits and dividends, so an imported close on another scale between them showed a fake -90% day on the Risk and holding pages. A price import says how many rows kept Yahoo's close; a holding without a ticker keeps every imported price.
- Explanations: an ⓘ next to financial terms, charts and sections (P/L, XIRR, average cost, volatility, beta, RSI, moving averages, scenario ranges, MSCI World, VIX and more) opens a short plain-language explanation with a worked example, and where it helps how Moneylyzer works it out. Tap or click to open, Esc or a tap outside to close; it works with the keyboard and on phones. The "How it's calculated" fold-outs under the Overview chart and on the Risk page are folded into these explanations, so every explanation lives in one place.
- AI analyst: it can suggest changes to your standing rules, investing preferences (horizon, risk, answer language, country, notes) and reporting currency as cards under its answer. Each card shows what would change (before → after) and why; nothing changes until you press Apply, and the card first checks your settings again, showing the new values if they changed since the answer. Adjust puts the change into your next question; Dismiss sets it aside. What became of each card is kept with the saved conversation. The AI can't suggest anything else (holdings, transactions, models, sharing, short-term trading, direct recommendations and so on), and a suggestion it isn't allowed to make is shown as a note, never as a button.
- AI analyst: change cards for holdings and transactions too. It can suggest adding a holding (its symbol is checked with Yahoo Finance, which also sets the currency), changing a holding's name, type or notes, adding a purchase or sale, and deleting a holding or a transaction (a deletion always asks once more, and so does anything that loses or overwrites something: a sale, fewer units, a replaced average cost, a rename, a note, or a new holding whose cost is far off its price). Importing from a broker screenshot works through this: attach the screenshot, ask the analyst to import it, check the cards and press Apply all (up to 25 cards when files are attached; deletions, rules, preferences and cards that ask first are never part of Apply all, and it stops at the first card that can't be applied).
- The chart's hover tooltip and its compare badge use the same frosted glass as menus and explanations (a little more opaque, so the numbers stay readable over the line).
- Risk page: a click anywhere on the "Per holding" card (its title, the space between rows) no longer opens the last holding in the list; each row's link now covers only its own row.
- London prices quoted in pence now say GBp instead of GBP, which read as 100 times the real price.
- Live prices: Settings → Display sets how often they refresh (15 s to 15 min, 1 min by default), applied at once without a restart (LIA_LIVE_SECONDS is now only the default). With no browser tab open, or one in the background for a minute, live quotes pause (daily prices, fund NAVs, benchmarks and news are still collected hourly); coming back refreshes at once if the prices are older than the interval, and an AI question asked after a pause refreshes the prices first.
- Opening any dropdown (currency, effort, account menu…) no longer makes the sidebar and the message box jump when the page is scrolled.
- Upgrade note: download a backup before upgrading (Settings → Your data). The database is migrated in place, and an older version knows nothing about sells: if you go back to it after recording a sale, it reads that sale as a purchase. It also refuses the new "Model default" effort, so Claude answers fail there until you restore the backup.

## 1.1.2
- Phones: no page can scroll sideways any more (iPhone Safari ignored the old guard), and the Scenario ranges table fits narrow screens. Pinch-zoom still works.

## 1.1.1
- Phones: tapping a form field no longer zooms the page in (iPhone Safari), which also let the page scroll sideways. Pinch-zoom still works.

## 1.1.0
- AI analyst knows the app: what each page shows and where each setting lives, and it tells you where to make a change.
- AI analyst compares banks, brokers, trading apps and the state's own channels (for example Magyar Államkincstár via WebKincstár) in your country, checking fees and terms live with sources; without web access it quotes no fees.
- New optional setting: the country you live in (Settings → AI analyst persona).
- Eleven quick questions modelled on paid tools: diversification and risk scores, SWOT, stress test, goal setup, platforms and fees, five perspectives, rules and drift, buying habits, daily briefing and what to watch.
- Simpler privacy: one choice per AI model, relative figures or full detail, confirmed with one click (local models need none). Full detail now also includes purchase platforms and holding notes.
- A conversation stays with one AI model: picking another starts a new one, and a conversation is never continued on a model whose sharing level changed.
- Local models: reachable on Linux Docker too (`host.docker.internal`), with a hint on setting a large enough context window.
- Fixes: oversized requests are refused before anything runs; live tables keep their row order while you move through them with the keyboard; a holding deleted on another device cannot come back from an open edit form; CSV files over 5 MB are refused before uploading; the purchases filter is per page; focus is kept after failed deletes and on Data & privacy.

## 1.0.0
- New UI: React + Vite + TypeScript ("Aurora" design), responsive down to phone width, live updates pushed over Server-Sent Events.
- New server: FastAPI on one port serving the API, the live stream and the built UI; one Docker image (docker compose up -d --build); data on the `lia-data` volume.
- Sign-in for LAN/phone access: first-run setup code from the container log, scrypt password hash, server-side sessions, login rate limit, CSRF header check, strict CSP.
- Claude: connect your Claude subscription from Settings (Claude Code `auth login` inside the container); portfolio-level explanation sends names, types, weights and % changes only.
- One live hub fetches quotes/FX every 60 s, daily histories once a day and fund prices hourly for all tabs, with back-off on failures.
- Review fixes: buy-date FX from a complete daily history (no buy dates sent to Yahoo, today's bar never stored); purchases without price/HUF paid are unknown, never free; live quotes without a currency are refused; atomic purchase import with duplicate skip; deleting a holding with purchases needs explicit confirmation; purchase currency/divisor locked once purchases exist.
- Streamlit UI retired.
- Renamed to **Moneylyzer**; image and container are `moneylyzer` (the data volume keeps its `lia-data` name).
- Display currency of your choice, with each past day converted at that day's rate; value history from 1 week to all time.
- Purchases record the platform, app or bank; an add-holding wizard searches Yahoo tickers and Hungarian fund ISINs and previews the live quote.
- AI analyst (replaces the one-off Claude explanation): your Claude subscription, an API key (Claude, OpenAI, Gemini, Mistral, Groq, OpenRouter, DeepSeek, xAI) or a local model; standing rules, an editable persona and investing preferences; safety guardrails always on top.
- Data & privacy page: every outgoing request with what it sends and reveals, and a per-model choice between relative figures (default) and full detail.
- Markets page: benchmarks and news about your holdings.
- Charts: click two points to compare them (amount, percent, dates on the chart; keyboard and screen-reader controls too).
- Motion and loading: charts draw in, live numbers count to their new value, skeletons on slow loads, pages load on demand; Settings → Appearance → Animations turns it all down (as does the system's reduced-motion setting).
- View preferences (theme, ranges, table sorting, sidebar) follow your account across devices.
- "Not financial advice" notice accepted once before first use, shown again in Settings → About.
- Docker build tolerates slow networks (longer pip timeout and retries).

## 0.3.0
- Live Overview: portfolio total and unrealized P/L in HUF, refreshed every 60 s from Yahoo quotes and intraday FX (EUR/HUF, USD/HUF, ...). Holdings without a live quote use their latest stored price.
- Purchases (buy lots): date, quantity, unit price, optional HUF paid; form on Instruments and CSV import. Quantity and average cost come from purchases when present; HUF cost uses the HUF paid or the buy-date Yahoo FX close (cached in the new fx_rates table).
- Hungarian investment funds priced automatically: market_symbol `fund:<ISIN>` downloads daily prices from OTP Alapkezelő, falling back to BAMOSZ (plain HTTP, only the ISIN is sent).
- Migration hardened: write-locked re-check, atomic backup copy, tolerant of pre-existing orphan rows, safe under concurrent starts. Database backup download uses SQLite's backup API.
- Clearer error when a holdings CSV has no header row.
- Database connections are now always closed (Windows file locks).

## 0.2.0
- AI explanation now uses Claude via the local Claude Code CLI (your Claude plan, no API key) instead of Ollama. Online, on click only; sends computed metrics, never quantities or cost basis.
- Fix: Yahoo daily prices for European/Asian tickers were stored one day early (UTC conversion).
- Fix: blank instrument_id/name/currency in a holdings CSV were stored as the text "nan".
- Fix: holdings are no longer valued with prices quoted in another currency or minor unit (e.g. GBp pence); the Overview flags them.
- Fix: Analysis showed the currency as a green delta arrow next to the latest price.
- Removed the direct requests dependency; replaced deprecated Streamlit use_container_width.
- install_windows.bat / run_windows.bat use Windows (CRLF) line endings.
- Yahoo refresh now saves nothing when Yahoo does not report the quote currency.
- Behaviour change: a holding whose prices are quoted in another currency or minor unit (e.g. an LSE ticker in GBp) is no longer valued; the Check column says how to fix it.
- If you stored Yahoo prices with 0.1.0, delete those instruments' price history (or the instruments) and refresh again: 0.1.0 saved European/Asian closes one day early.
- Requires Streamlit 1.67 or newer.
- New asset type `commodity` (e.g. gold), scored by the same price-trend rules. An existing 0.1.0 database is migrated once on start; a copy is kept as data/investment_analyzer.before-migration-<date-time>.sqlite3 (0.2.0 builds named it .before-commodity.sqlite3).

## 0.1.0
- Initial local Streamlit dashboard.
- SQLite storage for instruments and daily prices.
- CSV import/export and optional yfinance history refresh.
- Price-only indicators, signal rules and historical bootstrap scenarios.
- Optional local Ollama metric explanation.
