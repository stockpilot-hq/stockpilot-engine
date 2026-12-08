"""recompute: the call of a tracked stock, made again during market hours when something moved (spec #510 phase C, #527). It rides on the quotes
refresh (the `quotes` group, `.github/workflows/quotes.yml`), after the `quotes` Job: `triggers.select` turns the latest quotes into the tracked stocks
to recompute (today: a price more than 2% from the stock's last forecast), the partial `stock_call` (`calls_for`) runs on that list only at the live
prices, and each result is written as its own `call.<SYMBOL>` overlay (one KV write each, through the platform's overlay publish and its quota
guard). The stock pane lays a fresh overlay over the shard's call without a reload. A Job on the platform (ADR 0018).

Tracked stocks (holdings and watched) come from the Worker's signed read, as `model_read` has them; a run without it (a dry run, a local run)
recomputes nothing. The Job's log is a count only: which stocks are tracked is private, so the summary never names one. The table `recompute` keeps, for
each stock, the price and call of its last recompute, so the next run measures a move from there; a quiet quarter hour writes nothing."""
import json
from datetime import date

from stockpilot.jobs import stock_call
from stockpilot.jobs.model_read import tracked
from stockpilot.platform.job import Extra, Output
from stockpilot.platform.screens import call_overlay_name

from . import triggers

AFTER = ("quotes", "stock_call")
SOURCES: list = []
READS = ("master", "quotes", "recompute")
ARROW_READS = {"calls": ("date", "isin", "kind")}
ARROW_DAYS = {"calls": 10}  # the newest morning forecasts, however a holiday spaces them

COLUMNS = {"isin": "string", "symbol": "string", "day": "date", "price": "float64", "at": "string", "why": "string", "call_json": "string"}
OUTPUT = Output(table="recompute", key=("isin",), columns=COLUMNS)

_last = {"due": 0, "made": 0, "known": False}  # what the last `transform` did, for the summary line (`also`)


def _snapshot(tables, owned: set[str]) -> triggers.Snapshot | None:
    quotes = tables["quotes"]
    if not quotes:
        return None
    day = max(q["day"] for q in quotes)
    now = [q for q in quotes if q["day"] == day]
    done = {r["isin"]: r["price"] for r in tables["recompute"] if r["day"] == day}  # a stock recomputed today is measured from there
    forecast_day: dict[str, str] = {}
    calls = tables["calls"]
    for isin, d, kind in zip(calls["isin"].to_pylist(), calls["date"].to_pylist(), calls["kind"].to_pylist()):
        if kind == "forecast":
            forecast_day[isin] = max(forecast_day.get(isin, ""), str(d))
    return triggers.Snapshot(
        day=day.isoformat(), tracked=frozenset(owned),
        quotes={q["isin"]: triggers.Quote(q["symbol"], q["close"]) for q in now},
        reference={q["isin"]: done.get(q["isin"], q["prev_close"]) for q in now if done.get(q["isin"], q["prev_close"])},
        forecast_day=forecast_day, extra={"at": {q["isin"]: q["at"] for q in now}})


def transform(raw, tables):
    owned = tracked(tables["master"])
    _last.update(due=0, made=0, known=owned is not None)
    snap = _snapshot(tables, owned) if owned else None
    picks = triggers.select(snap) if snap else []
    _last["due"] = len(picks)
    if not picks:
        return []
    bodies = stock_call.calls_for(tables.model, [p.symbol for p in picks], live={p.symbol: p.price for p in picks}, day=snap.day)
    rows = []
    for p in picks:
        body = bodies.get(p.symbol)
        scored = bool(body) and body["verdict"] != "No view yet"  # a stock with no view keeps the morning's: only its price is remembered
        rows.append({"isin": p.isin, "symbol": p.symbol, "day": date.fromisoformat(snap.day), "price": p.price, "at": snap.extra["at"][p.isin],
                     "why": ", ".join(p.triggers), "call_json": json.dumps(body, ensure_ascii=False) if scored else ""})
    _last["made"] = sum(1 for r in rows if r["call_json"])
    return rows


def also(rows, raw, tables) -> Extra:
    if not _last["known"]:
        return Extra(notes={"recompute": "no recompute: the holdings and watchlist were not read here"})
    return Extra(notes={"recompute": f"{_last['made']} stocks recomputed of {_last['due']} due"})


def overlays(model) -> dict[str, dict]:
    """One `call.<SYMBOL>` overlay for each stock recomputed on the newest day: its call as the pane reads `stock.call`, with `at`, the time of the quote."""
    rows = model.rows("recompute", ["symbol", "day", "at", "call_json"])
    if not rows:
        return {}
    day = max(r["day"] for r in rows)
    return {call_overlay_name(r["symbol"]): {**json.loads(r["call_json"]), "at": r["at"]} for r in sorted(rows, key=lambda r: r["symbol"]) if r["day"] == day and r["call_json"]}


OVERLAYS = overlays
