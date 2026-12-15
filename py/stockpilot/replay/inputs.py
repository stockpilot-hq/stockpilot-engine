"""The Replay's inputs from Real local history: stocks from every ISIN `prices_raw` ever priced on the main board (delisted ones included), their
corporate actions (and the dividends, which the Replay reads from their ex-day), each stock's earliest known industry, and the Nifty 50 TRI from `data/nifty50_tri.csv` extended past its last day from `index_levels`."""
from __future__ import annotations

import csv

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from stockpilot.platform.price_reader import STOCK_SERIES
from stockpilot.platform.publish import ModelReader, _files, is_in
from stockpilot.platform.real_history import RealHistory
from stockpilot.platform.stock_panel import actions_by_isin, actions_of

from stockpilot.forecast.families import RESULT_COLUMNS, SHAREHOLDING_COLUMNS

from . import Inputs, Stock

PRICE_COLUMNS = ["isin", "date", "series", "open", "high", "low", "close", "prev_close", "volume", "turnover", "delivery_pct"]


def read_tri(path) -> dict[str, float]:
    with open(path, newline="") as f:
        return {r["date"]: float(r["tri"]) for r in csv.DictReader(f) if r["tri"]}


def extend_tri(tri: dict[str, float], index: list[dict]) -> dict[str, float]:
    """The TRI carried past its last day from the Nifty 50's closes and dividend yields (`index_levels` rows with date, close, div_yield):
    TRI_t = TRI_{t-1} x (P_t + P_{t-1} x DY_{t-1} / 100 / 365 x days) / P_{t-1}, `days` the calendar days between the two closes. The file's own days stay."""
    out, last = dict(tri), max(tri)
    rows = sorted((r for r in index if r["close"]), key=lambda r: r["date"])
    before = [r for r in rows if r["date"].isoformat() <= last]
    if not before:
        return out
    prev, level = before[-1], tri[last]
    for r in (r for r in rows if r["date"].isoformat() > last):
        days = (r["date"] - prev["date"]).days
        level *= (r["close"] + prev["close"] * (prev["div_yield"] or 0.0) / 100 / 365 * days) / prev["close"]
        out[r["date"].isoformat()] = level
        prev = r
    return out


def earliest_industry(model: ModelReader) -> dict[str, str]:
    """{isin: the first industry label the master ever held for it}; a stock no master names is absent (Unclassified)."""
    out: dict[str, tuple] = {}
    for raw in _files(model.store, "master"):
        for r in pq.read_table(pa.BufferReader(raw), columns=["isin", "industry", "known_from"]).to_pylist():
            if r["industry"] and (r["isin"] not in out or r["known_from"] < out[r["isin"]][0]):
                out[r["isin"]] = (r["known_from"], r["industry"])
    return {k: v[1] for k, v in out.items()}


def results_filings(rows: list[dict]) -> list[dict]:
    """The `results` rows as the Replay reads a revisable table: each known from the day the exchange had it (`filed_on`), not the day the engine read it
    (a backfilled row's own `known_from`); a row with no filed-on day is left out."""
    return [{**r, "known_from": r["filed_on"]} for r in rows if r.get("filed_on")]


def load_inputs(history: RealHistory, since: str = "2008-01-01") -> Inputs:
    """Every main-board stock priced from `since` on, as a stream (one stock's rows alive at a time)."""
    model = ModelReader(history.store())
    t = model.table("prices_raw", PRICE_COLUMNS, since)
    t = t.filter(pc.and_(is_in(t["series"], STOCK_SERIES), pc.is_valid(t["isin"]))).sort_by([("isin", "ascending"), ("date", "ascending")])
    dates = sorted(d.isoformat() for d in pc.unique(t["date"]).to_pylist())
    actions, industry = actions_by_isin(model), earliest_industry(model)
    isins = t["isin"].to_numpy(zero_copy_only=False)

    def stocks():
        edges = [0, *[i for i in range(1, len(isins)) if isins[i] != isins[i - 1]], len(isins)]
        for a, b in zip(edges, edges[1:]):
            rows = t.slice(a, b - a).to_pylist()
            yield Stock(isins[a], rows, actions_of(rows, actions), industry.get(isins[a], ""))

    index = model.rows("index_levels", ["date", "index", "close", "div_yield"])
    results = results_filings(model.rows("results", RESULT_COLUMNS))
    shareholdings = [{**r, "known_from": r["filed_on"]} for r in model.rows("shareholding", SHAREHOLDING_COLUMNS) if r["filed_on"]]
    dividends = [{**r, "known_from": r["ex_date"]} for r in model.rows("corporate_actions", ["isin", "ex_date", "kind", "amount"]) if r["kind"] == "dividend"]
    return Inputs(dates, stocks(), extend_tri(read_tri(history.tri_csv), [r for r in index if r["index"] == "Nifty 50"]), {"results": results, "dividends": dividends, "shareholding": shareholdings})
