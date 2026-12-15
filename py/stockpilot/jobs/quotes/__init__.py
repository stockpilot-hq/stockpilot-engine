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
from datetime import date

from stockpilot.io.clock import ist_text
from stockpilot.platform.job import Extra, Output, Source
from stockpilot.sources.outcome import rows_or_fail
from stockpilot.sources.yahoo import BATCH, POLICY, quote_items, quote_rows, signin

PRICES_OVERLAY = "prices"  # the client's PRICES_OVERLAY (contract/src/screens)


SOURCES = [Source("y7", batch_urls=quote_items, policy=POLICY, signin=signin, private=True)]
READS = ("master",)

COLUMNS = {"symbol": "string", "isin": "string", "close": "float64", "prev_close": "float64", "day": "date", "at": "string"}
OUTPUT = Output(table="quotes", key=("isin",), columns=COLUMNS)


def _listed(master) -> dict[str, str]:
    return {r["nse_symbol"]: r["isin"] for r in master if r["kind"] == "stock" and r["nse_symbol"] and r["delisted_on"] is None}


def transform(raw, tables):
    listed = _listed(tables["master"])
    if not listed:
        raise RuntimeError("quotes: the master list holds no listed stock to ask for")
    rows: dict[str, dict] = {}  # by ISIN
    for f in raw.get("y7", []):
        for q in rows_or_fail("Yahoo quotes", quote_rows(f.body)):
            symbol = q["symbol"]
            if symbol in listed:
                rows[listed[symbol]] = {"symbol": symbol, "isin": listed[symbol], "close": q["close"], "prev_close": q["prev_close"],
                                        "day": q["at"].date(), "at": ist_text(q["at"])}
    if not rows:
        raise RuntimeError(f"quotes: no quote came back for any of the {len(listed)} listed stocks; the table is unchanged")
    return list(rows.values())


def also(rows, raw, tables) -> Extra:
    """The run summary's `skipped` line: the listed stocks this run got no quote for, and whether Yahoo throttled the sweep (fewer calls answered than asked)."""
    listed = _listed(tables["master"])
    asked = -(-len(listed) // BATCH)
    throttled = len(raw.get("y7", [])) < asked
    return Extra(notes={"skipped": f"{len(listed) - len(rows)} of {len(listed)} quotes skipped" + (" (throttled)" if throttled else "")})


def stock_coverage(rows, tables) -> float | None:
    """The share of the listed stocks asked for that a quote came back for."""
    listed = _listed(tables["master"])
    return len(rows) / len(listed) if listed else None


STOCK_COVERAGE = stock_coverage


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
