"""quotes: Yahoo's delayed quotes (source Y7, `v7/finance/quote`, 20 stocks a call) every 15 minutes in market hours -> model table `quotes`
(one row a stock, the last quote) and the `prices` overlay the browser lays over every screen (ADR 0023, #449). The quarter-hourly group
`quotes`, never the morning one; its own workflow (`.github/workflows/quotes.yml`) starts it. A Job on the platform (ADR 0018).

Every NSE stock on the master list is asked for, so the owner's holdings and watchlist (private: this repo never sees them) are covered
without a list from the Worker, and nothing reads production. Paced as the spike decided (docs/research/yahoo-from-github-runners.md): one
call a second, one crumb a run, stop at the first 429. The quotes are never kept in the raw layer (`private`): a delayed quote is worthless
a quarter hour later. A throttled run keeps the quotes it got and its summary says how many were skipped (#499, #516): the rest keep their
earlier quote until it is no longer fresh, then the screen shows the last close and its date. A run that gets no quote at all fails and
changes nothing, so the last good quotes stay.
The overlay is written only when the quotes changed (the platform hashes it), so a quiet quarter hour costs no store write."""
import json
from datetime import date, datetime
from urllib.parse import quote

from stockpilot.io.clock import IST, ist_text
from stockpilot.platform.job import Extra, Item, Output, Source, Window
from stockpilot.sources.yahoo import HOST, POLICY, signin

BATCH = 20  # symbols a call, as the spike decided
PRICES_OVERLAY = "prices"  # the client's PRICES_OVERLAY (contract/src/screens)


def quote_urls(symbols: list[str], window: Window):
    for i in range(0, len(symbols), BATCH):
        names = ",".join(f"{quote(s, safe='')}.NS" for s in symbols[i:i + BATCH])
        yield Item(f"{HOST}/v7/finance/quote?symbols={names}", window.end)


SOURCES = [Source("y7", batch_urls=quote_urls, policy=POLICY, signin=signin, private=True)]
READS = ("master",)

COLUMNS = {"symbol": "string", "isin": "string", "close": "float64", "prev_close": "float64", "day": "date", "at": "string",
           # what Yahoo's quote says of the company, for a stock with no filing of its own (an SME stock files half-yearly): `fundamentals` reads them
           "market_cap": "float64", "pe": "float64", "eps": "float64", "pb": "float64"}
OUTPUT = Output(table="quotes", key=("isin",), columns=COLUMNS)


def _quotes(body: bytes) -> list[dict]:
    try:
        return (json.loads(body).get("quoteResponse") or {}).get("result") or []
    except ValueError:
        return []


def _number(v) -> float | None:
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else None


def _figure(v) -> float | None:
    """A number that may be negative (earnings per share of a loss-making company)."""
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _listed(master) -> dict[str, str]:
    return {r["nse_symbol"]: r["isin"] for r in master if r["kind"] == "stock" and r["nse_symbol"] and r["delisted_on"] is None}


def transform(raw, tables):
    listed = _listed(tables["master"])
    if not listed:
        raise RuntimeError("quotes: the master list holds no listed stock to ask for")
    rows: dict[str, dict] = {}  # by ISIN
    for f in raw.get("y7", []):
        for q in _quotes(f.body):
            symbol = str(q.get("symbol", "")).removesuffix(".NS")
            close, moment = _number(q.get("regularMarketPrice")), q.get("regularMarketTime")
            if symbol not in listed or close is None or not isinstance(moment, int):
                continue
            at = datetime.fromtimestamp(moment, IST)
            rows[listed[symbol]] = {"symbol": symbol, "isin": listed[symbol], "close": close, "prev_close": _number(q.get("regularMarketPreviousClose")),
                            "day": at.date(), "at": ist_text(at), "market_cap": _number(q.get("marketCap")), "pe": _number(q.get("trailingPE")),
                            "eps": _figure(q.get("epsTrailingTwelveMonths")), "pb": _number(q.get("priceToBook"))}
    if not rows:
        raise RuntimeError(f"quotes: no quote came back for any of the {len(listed)} listed stocks; the table is unchanged")
    return list(rows.values())


def also(rows, raw, tables) -> Extra:
    """The run summary's `skipped` line: the listed stocks this run got no quote for, and whether Yahoo throttled the sweep (fewer calls answered than asked)."""
    listed = _listed(tables["master"])
    asked = -(-len(listed) // BATCH)
    throttled = len(raw.get("y7", [])) < asked
    have = {name: sum(1 for r in rows if r.get(name) is not None) for name in ("market_cap", "pe", "eps", "pb")}
    return Extra(notes={"skipped": f"{len(listed) - len(rows)} of {len(listed)} quotes skipped" + (" (throttled)" if throttled else ""),
                        "company_figures": ", ".join(f"{n} {c}" for n, c in have.items())})


def overlays(model) -> dict[str, dict]:
    """The `prices` overlay: the newest day's quotes only, so a stock whose last trade is older keeps the screen's own close and its date.
    `at` is the time of the newest quote (Yahoo's quotes are already about 15 minutes behind it)."""
    rows = model.rows("quotes", ["symbol", "close", "prev_close", "day", "at"])
    if not rows:
        return {}
    day = max(r["day"] for r in rows)
    today = [r for r in rows if r["day"] == day]
    return {PRICES_OVERLAY: {"as_of": date.isoformat(day), "at": max(r["at"] for r in today),
                             "prices": {r["symbol"]: {"close": r["close"], "prev_close": r["prev_close"]} for r in sorted(today, key=lambda r: r["symbol"])}}}


OVERLAYS = overlays
