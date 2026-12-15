"""The Replay's inputs from Real local history: stocks from every ISIN `prices_raw` ever priced on the main board (delisted ones included), their
corporate actions, each stock's earliest known industry, and the Nifty 50 TRI from `data/nifty50_tri.csv`."""
from __future__ import annotations

import csv

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from stockpilot.platform.price_reader import STOCK_SERIES
from stockpilot.platform.publish import ModelReader, _files, is_in
from stockpilot.platform.real_history import RealHistory
from stockpilot.platform.stock_panel import actions_by_isin, actions_of

from . import Inputs, Stock

PRICE_COLUMNS = ["isin", "date", "series", "open", "high", "low", "close", "prev_close", "volume", "turnover"]


def read_tri(path) -> dict[str, float]:
    with open(path, newline="") as f:
        return {r["date"]: float(r["tri"]) for r in csv.DictReader(f) if r["tri"]}


def earliest_industry(model: ModelReader) -> dict[str, str]:
    """{isin: the first industry label the master ever held for it}; a stock no master names is absent (Unclassified)."""
    out: dict[str, tuple] = {}
    for raw in _files(model.store, "master"):
        for r in pq.read_table(pa.BufferReader(raw), columns=["isin", "industry", "known_from"]).to_pylist():
            if r["industry"] and (r["isin"] not in out or r["known_from"] < out[r["isin"]][0]):
                out[r["isin"]] = (r["known_from"], r["industry"])
    return {k: v[1] for k, v in out.items()}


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

    return Inputs(dates, stocks(), read_tri(history.tri_csv))
