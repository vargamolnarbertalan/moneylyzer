"""Moneylyzer with an invented market: made-up companies, prices, rates and headlines, and no network.

    python scripts/demo.py serve [--port 8090]    try it locally: sign in as demo / demo-password
    python scripts/demo.py export <folder>        the API's answers as JSON, for the online demo (frontend/src/demo.ts)

Nothing here is real: not the holdings, not the index levels, not the news. Everything is written to a temporary
folder that is deleted at the end; your own data is never touched.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
USER, PASSWORD = "demo", "demo-password"

# id, name, type, currency, last price, yearly drift, yearly volatility, [(how many days ago, units; below 0 = sold)]
HOLDINGS = [
    ("AWLD", "Aurora World Index ETF", "etf", "EUR", 128.40, 0.13, 0.13, [(1010, 95), (560, 60), (170, 40)]),
    ("KUMO", "Kumo Robotics", "stock", "USD", 212.75, 0.34, 0.34, [(790, 40), (330, 15)]),
    ("BSLT", "Basalt Semiconductors", "stock", "USD", 96.10, 0.42, 0.42, [(640, 70), (120, -20)]),
    ("TIDE", "Tidewater Short Bond ETF", "etf", "EUR", 104.62, 0.03, 0.03, [(500, 70)]),
    ("FJRD", "Fjord Wind Energy", "stock", "EUR", 41.30, -0.38, 0.28, [(420, 130)]),
    ("BLKO", "Blokko Toys", "stock", "EUR", 58.95, 0.11, 0.24, [(300, 75)]),
    ("PLMA", "Paloma Coffee Roasters", "stock", "GBP", 23.48, 0.19, 0.27, [(240, 110)]),
    ("GOLD", "Gold (troy ounce)", "commodity", "USD", 3120.0, 0.17, 0.14, [(700, 1.2)]),
]
BENCHMARKS = {"^GSPC": (6240, .11, .15), "^NDX": (22400, .16, .2), "^STOXX50E": (5480, .08, .16), "^GDAXI": (23900, .12, .16),
              "^N225": (41800, .1, .19), "IWDA.AS": (112.3, .1, .13), "^VIX": (16.8, 0, .7), "^TNX": (4.21, 0, .2),
              "GC=F": (3120, .17, .14), "CL=F": (71.4, -.03, .3), "EURUSD=X": (1.092, .01, .07), "EURHUF=X": (392.5, .01, .06),
              "USDHUF=X": (359.4, 0, .09), "BTC-USD": (88400, .4, .5)}
PER_USD = {"EUR": 1 / 1.092, "GBP": 0.781, "HUF": 359.4, "JPY": 151.2, "CHF": 0.884, "PLN": 3.94, "CZK": 23.1}
NEWS = [
    ("Kumo Robotics opens a second warehouse-robot line", "The invented robot maker says the new line doubles its capacity for picking arms.", "KUMO"),
    ("Basalt Semiconductors guides above its own forecast", "Orders for its low-power chips grew faster than planned, the made-up chip firm said.", "BSLT"),
    ("Fjord Wind Energy delays its northern park by a year", "Permits take longer than expected. The fictional company keeps its dividend.", "FJRD"),
    ("Blokko Toys brings back its 1980s space set", "The reissue sold out in two days, according to this imaginary press release.", "BLKO"),
    ("Paloma Coffee Roasters passes 200 cafés", "The invented chain plans thirty more openings next year.", "PLMA"),
    ("Central bank leaves its rate unchanged", "A made-up rate decision, so the demo has some calm macro news too.", None),
]
QUESTIONS = [
    ("How diversified am I, really?",
     "### Short answer\n\nLess than the number of holdings suggests. **Aurora World** carries most of the weight, which is fine for a broad index "
     "fund. The risk sits in the two technology stocks.\n\n| Group | What drives it |\n|---|---|\n| Aurora World, Tidewater | the whole market, interest rates |\n"
     "| Kumo, Basalt | one theme: chips and robots |\n| Gold | often moves on its own |\n\n**What I would check:** Kumo and Basalt tend to rise and fall "
     "together, so treat them as one position when you decide how much is enough.\n\n*This answer was written for the demo. It isn't advice.*"),
    ("Fjord Wind is down. What should I look at?",
     "Start with **why you bought it**, not with the price.\n\n1. Is the reason still true? The park delay moves income by a year, it doesn't remove it.\n"
     "2. How large is it now? A small position rarely needs a decision today.\n3. What would change your mind? Write it down before the next report.\n\n"
     "> A loss on paper is not a reason to sell, and not a reason to buy more either.\n\n*This answer was written for the demo. It isn't advice.*"),
]
TODAY = date.today()


def _path(key: str, last: float, drift: float, vol: float):
    """Daily closes for five years that end at `last`, the same on every run for the same key and day count."""
    import numpy as np
    import pandas as pd
    days = pd.bdate_range(end=pd.Timestamp(TODAY) - pd.Timedelta(days=1), periods=1300)
    rng = np.random.default_rng(int(hashlib.sha256(key.encode()).hexdigest()[:12], 16))
    steps = rng.normal(drift / 260 - vol * vol / 520, vol / 260 ** 0.5, len(days))
    log = np.cumsum(steps)
    # pull the walk onto a straight line's end point, so the drift asked for is the drift shown
    log += np.linspace(0, drift * 5 - (log[-1] - log[0]), len(days))
    return pd.Series(last * np.exp(log - log[-1]), index=days)


def _series(symbol: str):
    for iid, _n, _t, _c, last, drift, vol, _l in HOLDINGS:
        if symbol == f"{iid}.DEMO":
            return _path(iid, last, drift, vol)
    if symbol in BENCHMARKS:
        return _path(symbol, *BENCHMARKS[symbol])
    return None


def _currency(symbol: str) -> str:
    return next((c for i, _n, _t, c, *_ in HOLDINGS if symbol == f"{i}.DEMO"), "USD")


def _fx(currency: str):
    return _path("FX" + currency, PER_USD.get(currency, 1.0), 0.0, 0.05)


def fake_quote(symbol: str) -> dict:
    now = datetime.now(timezone.utc)
    if m := re.fullmatch(r"USD([A-Z]{3})=X", symbol):
        s, ccy = _fx(m[1]), m[1]
    else:
        s, ccy = _series(symbol), _currency(symbol)
    if s is None:
        return {"price": None, "currency": None, "time": None, "prev_close": None, "error": "Not in the demo's market."}
    return {"price": float(s.iloc[-1]), "currency": ccy, "time": now, "prev_close": float(s.iloc[-2]), "error": None}


def fake_daily(symbol: str, period: str = "5y"):
    import pandas as pd
    s = _series(symbol)
    if s is None:
        return pd.DataFrame(columns=["date", "close", "currency"]), "Not in the demo's market."
    return pd.DataFrame({"date": s.index, "close": s.to_numpy(), "currency": _currency(symbol)}), None


def fake_fx_history(currency: str):
    import pandas as pd
    s = _fx(currency)
    return pd.DataFrame({"date": s.index, "per_usd": s.to_numpy()}), None


def fake_intraday(symbol: str, interval: str, days: int):
    """Bars between the daily closes: a small random bridge over each trading day (09:00 to 17:30 UTC)."""
    import numpy as np
    import pandas as pd
    if m := re.fullmatch(r"USD([A-Z]{3})=X", symbol):
        s, ccy = _fx(m[1]), m[1]
    else:
        s, ccy = _series(symbol), _currency(symbol)
    if s is None:
        return pd.DataFrame(columns=["ts", "close"]), None, "Not in the demo's market."
    minutes = {"1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240}[interval]
    s = s[s.index >= pd.Timestamp(TODAY) - pd.Timedelta(days=days + 1)]
    count = max(2, 510 // minutes + 1)
    ts, close = [], []
    for before, day, after in zip(s.to_numpy()[:-1], s.index[1:], s.to_numpy()[1:]):
        rng = np.random.default_rng(int(hashlib.sha256(f"{symbol}{day.date()}".encode()).hexdigest()[:12], 16))
        walk = np.cumsum(rng.normal(0, 1, count))
        walk = (walk - np.linspace(walk[0], walk[-1], count)) / count ** 0.5 * abs(after - before + after * 0.004) * 0.8
        ts += [day.tz_localize("UTC") + pd.Timedelta(minutes=540 + i * minutes) for i in range(count)]
        close += list(np.linspace(before, after, count) + walk)
    return pd.DataFrame({"ts": pd.DatetimeIndex(ts), "close": close}), ccy, None


def fake_search(query: str, limit: int = 8) -> list[dict]:
    q = query.strip().lower()
    return [{"symbol": f"{i}.DEMO", "name": n, "type": t, "exchange": "Demo market", "currency": c}
            for i, n, t, c, *_ in HOLDINGS if q in (i + " " + n).lower()][:limit]


def offline() -> list:
    """Every function that would reach the network, replaced."""
    return [mock.patch("server.live.live_quote", fake_quote), mock.patch("server.main.live_quote", fake_quote),
            mock.patch("server.live.download_daily_history", fake_daily), mock.patch("server.live.download_fx_history", fake_fx_history),
            mock.patch("server.main.download_intraday", fake_intraday), mock.patch("analyzer.market.download_intraday", fake_intraday),
            mock.patch("server.main.search_instruments", fake_search), mock.patch("analyzer.research.fetch_feed", return_value=[]),
            mock.patch("server.live.yf.Ticker", return_value=mock.Mock(news=[]))]


def seed() -> None:
    from analyzer import advisor, db, prefs, research
    from server import auth
    db.initialize()
    research.init_tables()
    advisor.init_tables()
    prefs.init_tables()
    auth.init()
    db.set_setting("base_currency", "EUR")
    for iid, name, kind, ccy, _last, _d, _v, lots in HOLDINGS:
        symbol = f"{iid}.DEMO"
        db.upsert_instrument({"instrument_id": iid, "name": name, "asset_type": kind, "quantity": 0, "currency": ccy,
                              "market_symbol": symbol, "price_divisor": 1})
        frame, _ = fake_daily(symbol)
        db.save_prices(iid, frame, "Demo market")
        closes = frame.set_index("date")["close"]
        for ago, units in lots:
            on = closes[closes.index <= str(TODAY - timedelta(days=ago))]
            db.add_lots([{"instrument_id": iid, "buy_date": on.index[-1].date().isoformat(), "side": "buy" if units > 0 else "sell",
                          "quantity": abs(units), "unit_price": round(float(on.iloc[-1]), 4), "platform": "Demo Broker", "notes": ""}])
    for ccy in ("EUR", "GBP", "HUF"):
        db.save_fx_usd(ccy, fake_fx_history(ccy)[0], "Demo market")
    for symbol in BENCHMARKS:
        research.save_benchmark(symbol, fake_daily(symbol)[0])
    now = datetime.now(timezone.utc)
    for n, (title, summary, ticker) in enumerate(NEWS):
        research.save_news("Demo Newswire", [{"title": title, "summary": summary, "url": f"https://example.com/demo-news/{n + 1}",
                                              "published": (now - timedelta(hours=5 + 19 * n)).isoformat()}], ticker)
    provider = {"id": "claude-login", "name": "Demo analyst", "kind": "claude_code"}
    shared = {"data_level": "relative", "holdings": len(HOLDINGS), "notes": 0, "benchmarks": len(BENCHMARKS), "news_items": len(NEWS), "web_research": False}
    for n, (question, text) in enumerate(QUESTIONS):
        advisor.save_turn(f"demo-conversation-{n + 1}", "claude-login", question,
                          {"text": text, "model": "scripted", "provider": provider, "effort": None, "sources": [], "shared": shared,
                           "proposals": [], "proposal_notes": []}, turn_id=f"demo-turn-{n + 1}")
    auth.setup(USER, PASSWORD, auth._setup_code)


def file_name(path: str) -> str:
    """"/api/risk?range=1Y" -> "risk_range-1Y.json"; frontend/src/demo.ts builds the same name."""
    return re.sub(r"[^A-Za-z0-9.-]+", "_", path.removeprefix("/api/").replace("=", "-")) + ".json"


# minute steps are left out of the online demo: they would be most of its size
STEPS = {"1W": ("15m", "30m", "1h"), "1M": ("1h", "4h"), "3M": ("1h", "4h"), "6M": ("4h",), "1Y": ("4h",)}


def export(folder: Path) -> None:
    from fastapi.testclient import TestClient

    from server.main import app
    folder.mkdir(parents=True, exist_ok=True)
    paths = ["/api/meta", "/api/portfolio", "/api/instruments", "/api/lots", "/api/platforms", "/api/settings", "/api/research",
             "/api/risk?range=1Y", "/api/risk?range=3Y", "/api/ai/providers", "/api/ai/presets", "/api/ai/settings", "/api/claude/status",
             "/api/advisor/conversations", "/api/backup/restore-point"]
    paths += [f"/api/advisor/conversations/demo-conversation-{n + 1}" for n in range(len(QUESTIONS))]
    paths += [f"/api/portfolio/history?range={r}" for r in ("1W", "1M", "3M", "6M", "1Y", "3Y", "ALL")]
    paths += [f"/api/portfolio/history?range={r}&interval={i}" for r, steps in STEPS.items() for i in steps]
    for iid, *_ in HOLDINGS:
        paths.append(f"/api/instruments/{quote(iid)}")
        paths += [f"/api/instruments/{quote(iid)}/chart?range={r}&interval={i}" for r, steps in STEPS.items() for i in steps]
    total = 0
    with TestClient(app) as client:
        client.post("/api/auth/login", json={"username": USER, "password": PASSWORD}, headers={"X-Requested-With": "lia"}).raise_for_status()
        for path in paths:
            answer = client.get(path)
            if answer.status_code != 200:
                raise SystemExit(f"{path}: {answer.status_code} {answer.text[:200]}")
            data = _short(answer.json())
            out = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            (folder / file_name(path)).write_text(out, encoding="utf-8")
            total += len(out)
    # the browser moves every date by whole weeks, so the demo always ends near today
    (folder / "made.json").write_text(json.dumps({"date": TODAY.isoformat()}), encoding="utf-8")
    print(f"{len(paths)} answers, {total / 1e6:.1f} MB, in {folder}")


def _short(obj):
    """Seven significant digits are plenty for a chart, and half the size."""
    if isinstance(obj, float):
        return float(f"{obj:.7g}")
    if isinstance(obj, dict):
        return {k: _short(v) for k, v in obj.items()}
    return [_short(v) for v in obj] if isinstance(obj, list) else obj


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="what", required=True)
    serve = sub.add_parser("serve")
    serve.add_argument("--port", type=int, default=8090)
    sub.add_parser("export").add_argument("folder", type=Path)
    args = ap.parse_args()
    data = tempfile.mkdtemp(prefix="moneylyzer-demo-")
    os.environ["LIA_DATA_DIR"] = data
    patches = offline()
    for p in patches:
        p.start()
    try:
        seed()
        if args.what == "export":
            export(args.folder)
        else:
            import uvicorn

            from server.main import app
            print(f"\n  Demo on http://127.0.0.1:{args.port}   sign in: {USER} / {PASSWORD}\n")
            uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
    finally:
        for p in patches:
            p.stop()
        shutil.rmtree(data, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
