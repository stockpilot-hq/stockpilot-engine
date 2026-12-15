"""recompute: the call of a tracked stock, made again during market hours when something moved (spec #510 phase C, #527). It rides on the quotes
refresh (`quotes.yml`, after the `quotes` Job) and on the news refresh (`news.yml`, after `news_tag`): `triggers.select` turns the latest quotes into the tracked stocks
to recompute (a price more than 2% from the stock's last forecast, a story or filing tagged to it since, its sector or the Nifty 2% / 1.5% further than at its last recompute), the partial `stock_call` (`calls_for`) runs on that list only at the live
prices, and the day's results are written as the one `calls` overlay, keyed by stock (one KV write a run whatever the number of stocks, through the platform's overlay publish and the write door). The stock pane lays its stock's fresh call over the shard's call without a reload. A Job on the platform (ADR 0018).

Tracked stocks (holdings and watched) come from the Worker's signed read, as `model_read` has them; a run without it (a dry run, a local run)
recomputes nothing. The Job's log is a count only: which stocks are tracked is private, so the summary never names one. The table `recompute` keeps, for
each stock, the price and call of its last recompute, so the next run measures a move from there; a quiet quarter hour writes nothing."""
import json
from dataclasses import dataclass
from datetime import date, datetime

from stockpilot.analysis import stock_calls
from stockpilot.events import merge
from stockpilot.platform.job import Extra, Output, Rows
from stockpilot.platform.screens import CALLS_OVERLAY
from stockpilot.platform.tracked import tracked

from . import triggers

AFTER = ("quotes", "stock_call", "events", "news_tag")  # the news refresh (`news.yml`) runs it after its tags, the quotes refresh after its quotes
SOURCES: list = []
READS = ("master", "quotes", "recompute", "events", "news_tags")
ARROW_READS = {"calls": ("date", "isin", "kind")}
ARROW_DAYS = {"calls": 10}  # the newest morning forecasts, however a holiday spaces them

COLUMNS = {"isin": "string", "symbol": "string", "day": "date", "price": "float64", "at": "string", "why": "string", "call_json": "string",
           "sector_move": "float64", "market_move": "float64"}  # the sector's and the market's day change when the stock was last recomputed: the next move is measured from there
OUTPUT = Output(table="recompute", key=("isin",), columns=COLUMNS)

@dataclass(frozen=True)
class Done:
    """What `transform` did, for the summary line (`also`): stocks due, stocks given a new call, and whether the owners' lists were known."""

    due: int = 0
    made: int = 0
    known: bool = False


def _snapshot(tables, owned: set[str]) -> triggers.Snapshot | None:
    quotes = tables["quotes"]
    if not quotes:
        return None
    day = max(q["day"] for q in quotes)
    now = [q for q in quotes if q["day"] == day]
    last = {r["isin"]: r for r in tables["recompute"] if r["day"] == day}  # a stock recomputed today is measured from there
    done = {i: r["price"] for i, r in last.items()}
    sector_of = {r["isin"]: r["industry"] for r in tables["master"] if r.get("industry")}
    market, sectors = triggers.moves({q["isin"]: q["close"] / q["prev_close"] - 1 for q in now if q["prev_close"]}, sector_of)
    forecast_day: dict[str, str] = {}
    calls = tables["calls"]
    for isin, d, kind in zip(calls["isin"].to_pylist(), calls["date"].to_pylist(), calls["kind"].to_pylist()):
        if kind == "forecast":
            forecast_day[isin] = max(forecast_day.get(isin, ""), str(d))
    return triggers.Snapshot(
        day=day.isoformat(), tracked=frozenset(owned),
        quotes={q["isin"]: triggers.Quote(q["symbol"], q["close"]) for q in now},
        reference={q["isin"]: done.get(q["isin"], q["prev_close"]) for q in now if done.get(q["isin"], q["prev_close"])},
        forecast_day=forecast_day,
        quoted_at={q["isin"]: q["at"] for q in now}, news_at=_news_at(tables, day.isoformat()),
        last_at={i: datetime.fromisoformat(r["at"]) for i, r in last.items()},
        moves=triggers.Moves(sector_of=sector_of, sector=sectors, sector_seen={i: r.get("sector_move") or 0.0 for i, r in last.items()},
                             nifty=market, nifty_seen={i: r.get("market_move") or 0.0 for i, r in last.items()}))


def _news_at(tables, day: str) -> dict[str, datetime]:
    """isin -> the time of its newest story tagged to it (the time Haiku tagged it) or filing (the time it was disclosed) today."""
    out: dict[str, datetime] = {}

    def seen(isin: str, when: str) -> None:
        if isin and when[:10] == day:
            out[isin] = max(out.get(isin, triggers.NEVER), triggers.when(datetime.fromisoformat(when)))

    for r in tables["events"]:
        if r["filing_kind"]:
            for isin in r["isins"].split(merge.SEP):
                seen(isin, r["published_at"])
    for t in tables["news_tags"]:
        for tag in json.loads(t["tags"]):
            seen(tag["isin"], t["tagged_at"])
    return out


def transform(raw, tables):
    owned = tracked(tables["master"])
    known = owned is not None
    snap = _snapshot(tables, owned) if owned else None
    picks = triggers.select(snap) if snap else []
    if not picks:
        return Rows(info=Done(known=known))
    bodies = stock_calls.calls_for(tables.model, [p.symbol for p in picks], live={p.symbol: p.price for p in picks}, day=snap.day)
    rows = []
    for p in picks:
        body = bodies.get(p.symbol)
        scored = bool(body) and body["verdict"] != "No view yet"  # a stock with no view keeps the morning's: only its price is remembered
        rows.append({"isin": p.isin, "symbol": p.symbol, "day": date.fromisoformat(snap.day), "price": p.price, "at": snap.quoted_at[p.isin],
                     "why": ", ".join(p.triggers), "call_json": json.dumps(body, ensure_ascii=False) if scored else "",
                     "sector_move": snap.moves.sector.get(snap.moves.sector_of.get(p.isin), 0.0), "market_move": snap.moves.nifty or 0.0})
    return Rows(rows, Done(len(picks), sum(1 for r in rows if r["call_json"]), known))


def also(rows, raw, tables) -> Extra:
    done: Done = rows.info
    if not done.known:
        return Extra(notes={"recompute": "no recompute: the holdings and watchlist were not read here"})
    return Extra(notes={"recompute": f"{done.made} stocks recomputed of {done.due} due"})


def overlays(model) -> dict[str, dict]:
    """The one `calls` overlay: each stock recomputed on the newest day, its call as the pane reads `stock.call`, with `at`, the time of the quote."""
    rows = model.rows("recompute", ["symbol", "day", "at", "call_json"])
    if not rows:
        return {}
    day = max(r["day"] for r in rows)
    calls = {r["symbol"]: {**json.loads(r["call_json"]), "at": r["at"]} for r in sorted(rows, key=lambda r: r["symbol"]) if r["day"] == day and r["call_json"]}
    return {CALLS_OVERLAY: {"calls": calls}} if calls else {}


OVERLAYS = overlays
