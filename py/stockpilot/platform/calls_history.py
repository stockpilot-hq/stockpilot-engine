"""The calls history (ADR 0024): what `stock_call` and `rank` said each day, and how it scored, kept as model tables with one parquet
file per date (`calls.<date>.parquet`, `call_scores.<date>.parquet`). It replaces the D1 `calls` and `call_scores` tables.

A call is a record (ADR 0011): a day's file only gains rows and a row already there is never replaced. `scorecard` is the reader the
scorecard uses: every past forecast, newest first, with its score once one exists. `import_d1` is the one-step copy of the old D1
tables into the history (`python -m stockpilot.platform.calls_history import-d1 <d1 sqlite file> [--local DIR]`); run it before the
migration that drops them."""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import tempfile

from stockpilot.jobs.stock_call import calls as call_text

from .aliases import alias_table, isin_on
from .job import Output
from .publish import publish_table, read_table

EXCHANGE = "NSE"
MODEL_VERSION = "stock_call-1"  # D1 rows keep the version they were made with

CALLS = Output(
    table="calls", key=("date", "isin", "symbol", "exchange", "kind", "horizon_days"), by_date=True,
    columns={"date": "date", "isin": "string", "symbol": "string", "exchange": "string", "kind": "string", "horizon_days": "int64",
             "verdict": "string", "chance": "float64", "base_cases": "int64", "base_rate": "float64", "sell_line": "float64",
             "buy_line": "float64", "could_rise_to": "float64", "would_buy_at": "float64", "sell_at_once_at": "float64",
             "limited": "int64", "sentences_json": "string", "similar_n": "int64", "similar_beat": "int64", "model_version": "string",
             "low": "float64", "likely": "float64", "high": "float64", "rank": "int64", "of": "int64", "score": "float64"})
SCORES = Output(
    table="call_scores", key=("call_id",), by_date=True,  # the file's date is the day the call was scored
    columns={"date": "date", "call_id": "string", "isin": "string", "beat": "int64", "stock_ret": "float64", "nifty_ret": "float64",
             "equal_ret": "float64"})
SCORE_FIELDS = ("beat", "stock_ret", "nifty_ret", "equal_ret")


def call_id(call: dict) -> str:
    """The id D1 gave a call, and the one a score names it by."""
    return f"{call['exchange']}:{call['symbol']}:{call['date']}:{call['horizon_days']}"


def _isins(bodies: dict[str, dict], master: list[dict]) -> dict[str, str]:
    aliases = alias_table(master)
    got = {s: isin_on(aliases, s, b["as_of"]) for s, b in bodies.items()}
    missing = sorted(s for s, i in got.items() if not i)
    if missing:
        raise RuntimeError(f"{len(missing)} calls name a symbol the master list cannot place ({', '.join(missing[:5])}); a call is never kept without its ISIN")
    return got


def _row(**given) -> dict:
    return {c: given.get(c) for c in CALLS.columns}


def forecast_rows(bodies: dict[str, dict], master: list[dict]) -> list[dict]:
    """The day's `call` sections (symbol -> body) as rows of the calls table."""
    isin = _isins(bodies, master)
    out = []
    for symbol, b in bodies.items():
        n, rate = b["base_cases"], b["base_rate"]
        out.append(_row(
            date=b["as_of"], isin=isin[symbol], symbol=symbol, exchange=EXCHANGE, kind="forecast", horizon_days=b["horizon_days"], verdict=b["verdict"],
            chance=b["chance"], base_cases=n, base_rate=rate, sell_line=call_text.SELL_AT, buy_line=call_text.BUY_AT, could_rise_to=b["could_rise_to"],
            would_buy_at=None, sell_at_once_at=b["sell_at_once_at"], limited=int(b["limited"]), sentences_json=json.dumps(b["sentences"], ensure_ascii=False),
            similar_n=n, similar_beat=round(rate * n) if rate is not None else 0, model_version=MODEL_VERSION, low=b["low"], likely=b["likely"], high=b["high"]))
    return out


def rank_rows(bodies: dict[str, dict], master: list[dict]) -> list[dict]:
    """The day's `rank` sections (symbol -> body) as rows of the calls table: the rank is the call, there is no verdict."""
    isin = _isins(bodies, master)
    return [_row(date=b["as_of"], isin=isin[s], symbol=s, exchange=EXCHANGE, kind="rank", horizon_days=0, rank=b["rank"], of=b["of"], score=b["score"])
            for s, b in bodies.items()]


def scorecard(store, since: str | None = None) -> list[dict]:
    """Every forecast in the history (from the date `since`), newest first, each with `score`: its beat/stock/Nifty/equal returns and
    the day it was scored, or None while it is unscored."""
    scored = {r["call_id"]: {"scored_on": str(r["date"]), **{f: r[f] for f in SCORE_FIELDS}} for r in read_table(store, "call_scores")}
    out = []
    for r in read_table(store, "calls", since=since):
        if r["kind"] != "forecast":
            continue
        call = {**r, "date": str(r["date"])}
        out.append({**call, "score": scored.get(call_id(call))})
    return _newest_first(out)


def _newest_first(calls: list[dict]) -> list[dict]:
    by_stock = sorted(calls, key=lambda c: (c["symbol"], c["exchange"], c["horizon_days"]))
    return sorted(by_stock, key=lambda c: c["date"], reverse=True)


def _dicts(db: sqlite3.Connection, sql: str) -> list[dict]:
    cur = db.execute(sql)
    names = [d[0] for d in cur.description]
    return [dict(zip(names, row)) for row in cur.fetchall()]


def import_d1(store, db: sqlite3.Connection, master: list[dict]) -> dict:
    """Copy every row of the D1 `calls` and `call_scores` tables into the history. A call whose symbol the master list cannot place
    is kept with an empty ISIN (a record is never dropped) and named in `unplaced`. Copying again adds nothing."""
    aliases = alias_table(master)
    calls, unplaced, isin_of = [], set(), {}
    for r in _dicts(db, "select * from calls order by made_on, id"):
        isin = isin_on(aliases, r["symbol"], r["made_on"]) or ""
        if not isin:
            unplaced.add(r["symbol"])
        row = _row(date=r["made_on"], isin=isin, symbol=r["symbol"], exchange=r["exchange"], kind="forecast",
                   **{c: r[c] for c in ("horizon_days", "verdict", "chance", "base_cases", "base_rate", "sell_line", "buy_line", "could_rise_to",
                                        "would_buy_at", "sell_at_once_at", "limited", "sentences_json", "similar_n", "similar_beat", "model_version")})
        isin_of[r["id"]] = isin
        calls.append(row)
    scores = [{"date": r["scored_on"], "call_id": r["call_id"], "isin": isin_of.get(r["call_id"], ""), **{f: r[f] for f in SCORE_FIELDS}}
              for r in _dicts(db, "select * from call_scores order by scored_on, call_id")]
    if calls:
        publish_table(store, CALLS, calls)
    if scores:
        publish_table(store, SCORES, scores)
    return {"calls": len(calls), "scores": len(scores), "unplaced": sorted(unplaced)}


def main(argv: list[str] | None = None) -> int:
    from .model_store import SharedFolder
    from .releases import DirReleases, GithubReleases

    ap = argparse.ArgumentParser(prog="stockpilot.platform.calls_history")
    sub = ap.add_subparsers(dest="command", required=True)
    imp = sub.add_parser("import-d1", help="copy the D1 calls and call_scores tables into the history")
    imp.add_argument("sqlite", help="a SQLite file of the D1 (a local D1, or `wrangler d1 export --output` of the remote one loaded into SQLite)")
    imp.add_argument("--local", default=None, help="a folder to use instead of GitHub releases")
    a = ap.parse_args(argv)
    store = DirReleases(a.local) if a.local else SharedFolder(GithubReleases(os.environ["GITHUB_REPOSITORY"]), tempfile.mkdtemp(prefix="model-"))
    report = import_d1(store, sqlite3.connect(a.sqlite), read_table(store, "master"))
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
