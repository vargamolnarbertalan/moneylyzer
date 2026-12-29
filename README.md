<div align="center">

<img src="frontend/public/logo.svg" width="96" alt="">

# Moneylyzer

**The open-source portfolio dashboard for your own server.**<br>
Live value and profit in any currency, honest charts, and an AI analyst you connect yourself.

[![Release](https://img.shields.io/github/v/release/vargamolnarbertalan/moneylyzer?color=8b6cff&label=release)](https://github.com/vargamolnarbertalan/moneylyzer/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-22d3ee)](LICENSE)
[![Docker: amd64, arm64](https://img.shields.io/badge/docker-amd64%20%C2%B7%20arm64-f472b6)](https://github.com/vargamolnarbertalan/moneylyzer/pkgs/container/moneylyzer)

### [▶ Try the live demo](https://vargamolnarbertalan.github.io/moneylyzer/)

No sign-up. It runs in your browser with invented companies and prices.

</div>

![The Moneylyzer overview on a desktop and a holdings list on a phone](docs/images/hero.webp)

## Why

Broker apps show you one account, in their currency, in their cloud. Moneylyzer shows everything you own in one place,
in the currency you think in, from **one Docker container and one SQLite file on your own machine**. No telemetry,
no account with anyone.

## Run it

You need [Docker](https://docs.docker.com/get-docker/). Then:

```sh
curl -O https://raw.githubusercontent.com/vargamolnarbertalan/moneylyzer/main/docker-compose.yml
docker compose up -d
docker logs moneylyzer        # shows your one-time setup code
```

Open <http://localhost:8080>, enter the code, choose a password, and add your first holding. Prices appear within a minute.

Update with `docker compose pull`, then `docker compose up -d`. Your data stays in its own volume.
The [guide](docs/guide.md) covers your phone, a VPS, CSV files, backups and settings.

## What you get

<table>
<tr>
<td width="50%" valign="top">

**Every holding, valued properly**

Stocks, ETFs, funds, bonds and gold. Profit is worked out from your real buys and sells, first in, first out, at each
day's exchange rate. For a foreign stock you see your profit in both currencies, and how much of it the exchange rate made.

</td>
<td width="50%"><img src="docs/images/holdings.webp" alt="Holdings with price, trend, value, profit and annual return"></td>
</tr>
<tr>
<td valign="top">

**An AI analyst on your terms**

Ask about your portfolio, a holding or the news. Use your Claude subscription, an API key (Claude, OpenAI, Gemini,
Mistral, Groq, OpenRouter, DeepSeek, xAI) or a **local model** through Ollama or LM Studio. A model sees only weights
and percentages until you allow more. It can also suggest changes, such as the trades on a broker screenshot: nothing is
saved until you approve it. Your own rules apply to every answer.

</td>
<td><img src="docs/images/analyst.webp" alt="A conversation with the AI analyst"></td>
</tr>
<tr>
<td valign="top">

**Risk you can read**

How concentrated you are, which currencies you depend on, how far today's mix would have fallen, and which holding
carries the most risk. Every figure has a plain-language explanation next to it.

</td>
<td><img src="docs/images/risk.webp" alt="Concentration, exposure and drawdown"></td>
</tr>
<tr>
<td valign="top">

**Privacy you can check**

One page lists every request the server makes: what it sends, what comes back, whether it can be tied to you and what it
reveals. Backups can be encrypted with a password.

</td>
<td><img src="docs/images/privacy.webp" alt="The Data and privacy page, listing each outgoing request"></td>
</tr>
</table>

Also: price charts from minutes to years, allocation as bars, treemap or donut, market benchmarks and news, CSV import,
backup and restore, dark and light themes, and a phone layout that isn't an afterthought.

![Overview, holdings and the AI analyst on a phone](docs/images/phone.webp)

<details>
<summary><b>More screenshots</b></summary>

![A single holding, with its price chart and profit](docs/images/holding.webp)
![The light theme](docs/images/light.webp)

</details>

## Is it for you?

**Yes**, if you hold investments at one or more brokers for the long run, and like to own your data.

**Not yet**, if you need one of these:

- an automatic broker connection: you add transactions yourself, from a CSV file, or by giving the AI analyst a broker
  screenshot or statement and approving what it read
- several users in one installation: it has one account
- tax reports or real-time trading: quotes come from Yahoo Finance and can be about 15 minutes late
- US-style numbers: amounts are shown as `1 234,56`

## Built with

FastAPI, pandas and SQLite on the server. React, TypeScript and hand-drawn SVG charts in the browser, with no chart
library. Much of the code was written with [Claude Code](https://claude.com/claude-code); more than 560 automated tests
check the maths, the API and the privacy rules.

```sh
python scripts/demo.py serve      # the whole app with an invented market, no network needed
```

## Contributing

Bug reports and ideas are welcome: [open an issue](https://github.com/vargamolnarbertalan/moneylyzer/issues/new/choose).
For code, start with [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems [privately](SECURITY.md).

If Moneylyzer is useful to you, a star helps others find it, and you can [buy me a coffee](https://revolut.me/vargamolnarb). ☕

## Not financial advice

Moneylyzer is for your own records and research. Nothing it shows is investment, tax or legal advice. AI answers come
from the model you connect, and they can be wrong. You decide, and you are responsible for your decisions. The software
comes "as is", without warranty. Full text: [DISCLAIMER.md](DISCLAIMER.md). Licence: [MIT](LICENSE).
