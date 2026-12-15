"""The calls history (ADR 0024): what `stock_call` and `rank` said each day, and how it scored, kept as model tables with one parquet
file per date (`calls.<date>.parquet`, `call_scores.<date>.parquet`). It replaces the D1 `calls` and `call_scores` tables.

A call is a record (ADR 0011): a day's file only gains rows and a call already there is never replaced. A "No view yet" row is no call
made, so a later real call for the same key replaces it. A score is a record too: the Live scorer writes one per call and window (`window_days`)
into the file of the day the window ended, and never twice. `scorecard` is the reader the
scorecard uses: every past forecast, newest first, with the scores it has so far. `import_d1` is the one-step copy of the old D1
tables into the history (`python -m stockpilot.platform.calls_history import-d1 <d1 sqlite file> [--local DIR]`); run it before the
migration that drops them."""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import tempfile

from stockpilot.model.brief import HORIZON_DAYS

from .aliases import alias_table, isin_on
from .job import Output
from .publish import ModelReader, publish_table, read_table

NO_VIEW = "No view yet"  # the verdict of a stock the forecast had too little for: no call was made
MODEL_VERSION = "stock_call-1"  # D1 rows keep the version they were made with

CALLS = Output(
    table="calls",
    key=("date", "isin", "symbol", "exchange", "kind", "horizon_days"),
    by_date=True,
    unmade=lambda r: r["verdict"] == NO_VIEW,
    columns={"date": "date", "isin": "string", "symbol": "string", "exchange": "string", "kind": "string", "horizon_days": "int64",
             "verdict": "string", "chance": "float64", "base_cases": "int64", "base_rate": "float64", "sell_line": "float64",
             "buy_line": "float64", "could_rise_to": "float64", "would_buy_at": "float64", "sell_at_once_at": "float64",
             "limited": "int64", "sentences_json": "string", "similar_n": "int64", "similar_beat": "int64", "model_version": "string",
             "low": "float64", "likely": "float64", "high": "float64", "up_at": "float64", "down_at": "float64", "rank": "int64", "of": "int64",
             "score": "float64"})
SCORES = Output(
    table="call_scores", key=("call_id", "window_days"), by_date=True,  # the file's date is the day the window ended
    columns={"date": "date", "call_id": "string", "isin": "string", "window_days": "int64", "hit": "int64", "stock_ret": "float64",
             "tri_ret": "float64", "excess": "float64", "chance": "float64", "base_rate": "float64", "brier": "float64", "base_brier": "float64"})
SCORE_FIELDS = ("window_days", "hit", "stock_ret", "tri_ret", "excess", "chance", "base_rate", "brier", "base_brier")


def brier_pair(chance: float | None, base_rate: float | None, hit: int) -> tuple[float | None, float | None]:
    """The Brier score of the chance told and of the base rate alone, for one call that did (1) or did not (0) beat the index."""
    return (None if chance is None else (chance - hit) ** 2, None if base_rate is None else (base_rate - hit) ** 2)


def call_id(call: dict) -> str:
    """The id D1 gave a call, and the one a score names it by."""
    return f"{call['exchange']}:{call['symbol']}:{call['date']}:{call['horizon_days']}"


def row(**given) -> dict:
    """One row of the calls table; a column not given is empty."""
    return {c: given.get(c) for c in CALLS.columns}


def place(bodies: dict[str, dict], isins: dict[str, str]) -> dict[str, str]:
    """Each body's ISIN by its symbol. The ISINs come from the price rows the call was made from, which always carry one, so a
    symbol with none is a bug in the caller: a call is never kept without its ISIN."""
    missing = sorted(s for s in bodies if not isins.get(s))
    if missing:
        raise RuntimeError(f"{len(missing)} calls name a symbol with no ISIN ({', '.join(missing[:5])}); a call is never kept without its ISIN")
    return {s: isins[s] for s in bodies}


def model_call_id(symbol: str, day: str) -> str:
    """The id a score names a model view by (ADR 0028): its own prefix, so it never meets a mechanical call's id."""
    return f"model:{symbol}:{day}"


def scorecard(store, since: str | None = None, view: str | None = None) -> list[dict]:
    """Every call in the history (from the date `since`), newest first, each with `scores`: one per window that has ended (its hit, returns,
    excess over the TRI and Brier terms, and `scored_on`, the day the window ended), oldest window first; empty while none has. `view` says whose
    call it is: "mechanical" (a forecast of `stock_call`) or "model" (a read in `model_views`, ADR 0028); the two are kept apart, never mixed.
    `view` given keeps only that view's rows."""
    scored: dict[str, list[dict]] = {}
    for r in read_table(store, "call_scores"):
        scored.setdefault(r["call_id"], []).append({"scored_on": str(r["date"]), **{f: r[f] for f in SCORE_FIELDS}})
    scored = {k: sorted(v, key=lambda s: s["window_days"]) for k, v in scored.items()}
    out = []
    if view in (None, "mechanical"):
        for r in read_table(store, "calls", since=since):
            if r["kind"] != "forecast":
                continue
            call = {**r, "date": str(r["date"])}
            out.append({**call, "view": "mechanical", "scores": scored.get(call_id(call), [])})
    if view in (None, "model"):
        out += _model_calls(store, since, scored)
    return _newest_first(out)


def _model_calls(store, since: str | None, scored: dict[str, list[dict]]) -> list[dict]:
    """The model's reads as scorecard rows: its word, its chance (0..1) and the horizon its brief states."""
    out = []
    for r in read_table(store, "model_views", since=since):
        day = str(r["date"])
        out.append({"date": day, "isin": r["isin"], "symbol": r["symbol"], "exchange": "NSE", "kind": "forecast", "view": "model", "call": r["call"],
                    "chance": r["chance_pct"] / 100, "horizon_days": HORIZON_DAYS, "scores": scored.get(model_call_id(r["symbol"], day), [])})
    return out


def _newest_first(calls: list[dict]) -> list[dict]:
    by_stock = sorted(calls, key=lambda c: (c["symbol"], c["exchange"], c["horizon_days"]))
    return sorted(by_stock, key=lambda c: c["date"], reverse=True)


def _dicts(db: sqlite3.Connection, sql: str) -> list[dict]:
    cur = db.execute(sql)
    names = [d[0] for d in cur.description]
    return [dict(zip(names, row)) for row in cur.fetchall()]


def price_days(store) -> list[dict]:
    """The first and last day each (symbol, ISIN) pair has a price, as two rows each: the days an exchange-traded fund or any other
    symbol that is not on the master list's stocks was seen under its ISIN. Reads three columns of `prices_raw` only."""
    t = ModelReader(store).table("prices_raw", ["symbol", "isin", "date"])
    if not t.num_rows:
        return []
    spans = t.group_by(["symbol", "isin"]).aggregate([("date", "min"), ("date", "max")]).to_pylist()
    return [{"symbol": r["symbol"], "isin": r["isin"], "date": d} for r in spans for d in (r["date_min"], r["date_max"])]


def import_d1(store, db: sqlite3.Connection, master: list[dict], prices: list[dict] = ()) -> dict:
    """Copy every row of the D1 `calls` and `call_scores` tables into the history. A symbol is placed through the master list, then
    through `prices` (rows of symbol, ISIN and day: an ETF is priced but not on the master list). A call neither can place is kept
    with an empty ISIN (a record is never dropped) and named in `unplaced`. Copying again adds nothing."""
    aliases = alias_table(master, prices)
    calls, unplaced, isin_of = [], set(), {}
    for r in _dicts(db, "select * from calls order by made_on, id"):
        isin = isin_on(aliases, r["symbol"], r["made_on"]) or ""
        if not isin:
            unplaced.add(r["symbol"])
        made = row(date=r["made_on"], isin=isin, symbol=r["symbol"], exchange=r["exchange"], kind="forecast",
                   **{c: r[c] for c in ("horizon_days", "verdict", "chance", "base_cases", "base_rate", "sell_line", "buy_line", "could_rise_to",
                                        "would_buy_at", "sell_at_once_at", "limited", "sentences_json", "similar_n", "similar_beat", "model_version")})
        isin_of[r["id"]] = isin
        calls.append(made)
    told = {c["id"]: c for c in _dicts(db, "select id, chance, base_rate from calls")}
    scores = []
    for r in _dicts(db, "select * from call_scores order by scored_on, call_id"):  # D1 scored the call's own horizon, the last part of its id
        c = told.get(r["call_id"], {})
        brier, base = brier_pair(c.get("chance"), c.get("base_rate"), r["beat"])
        scores.append({"date": r["scored_on"], "call_id": r["call_id"], "isin": isin_of.get(r["call_id"], ""), "window_days": int(r["call_id"].rsplit(":", 1)[1]),
                       "hit": r["beat"], "stock_ret": r["stock_ret"], "tri_ret": r["nifty_ret"], "excess": r["stock_ret"] - r["nifty_ret"],
                       "chance": c.get("chance"), "base_rate": c.get("base_rate"), "brier": brier, "base_brier": base})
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
    report = import_d1(store, sqlite3.connect(a.sqlite), read_table(store, "master"), price_days(store))
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
