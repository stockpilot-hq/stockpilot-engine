"""stock_chart: the `head` and `chart` sections of every stock's payload (ADR 0019), a Part each. Built from the model table
`prices_raw` and the master list; no source and no table of its own. The chart is the stock's whole price history with
splits and bonuses taken out, even one the exchange's file leaves uncorrected (the latest candle is the real price) and the 2- and 10-month averages; the last
`DAILY_DAYS` trading days are daily candles, older ones weekly, so a stock with twenty years fits one Part (under 200 KB).
A Job on the platform (ADR 0018)."""
import math
from datetime import date
from itertools import groupby

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc

from stockpilot.jobs.prices_nse import PRICED_SERIES
from stockpilot.platform.job import Output, Section

AFTER = ("prices_nse", "master")
SOURCES: list = []
OUTPUT = Output(table="stock_chart", key=(), columns={"date": "date"})

DAILY_DAYS = 500  # trading days kept as daily candles; older days are weekly
MA_DAYS = {"ma2": 42, "ma10": 210}  # the 2- and 10-month averages, in trading days
SPLIT_TOLERANCE = 0.15  # how far from exactly 1/k an uncorrected split day may close (the stock also moves that day)
STALE_DAYS = 30  # a stock with no price for this long before the newest day is no longer on the exchange: no payload
COLUMNS = ["date", "isin", "symbol", "series", "exchange", "open", "high", "low", "close", "prev_close", "volume", "turnover", "delivery_pct"]
INSTRUMENT_KINDS = ("stock", "etf")  # what a chart, call or rank covers: a fund (a scheme with a NAV) is its own screen


def transform(raw):
    return []


def iso_week(day: str) -> str:
    year, week, _ = date.fromisoformat(day).isocalendar()
    return f"{year}-W{week:02d}"


def _r(x: float) -> float:
    k = 100 if abs(x) >= 1 else 10000
    return math.floor(x * k + 0.5) / k


def _mean(close: list[float], window: int) -> list[float | None]:
    out: list[float | None] = []
    total = 0.0
    for i, c in enumerate(close):
        total += c
        if i >= window:
            total -= close[i - window]
        out.append(_r(total / window) if i >= window - 1 else None)
    return out


def one_per_day(rows: list[dict]) -> list[dict]:
    """Oldest first, one row a day: the main series wins over trade-for-trade, and those over an SME or BSE group, when a stock has both on a day."""
    rank = {s: i for i, s in enumerate(PRICED_SERIES)}
    ordered = sorted((r for r in rows if r["close"] and r["close"] > 0 and r["series"] in rank), key=lambda r: (str(r["date"]), rank[r["series"]]))
    return [next(g) for _, g in groupby(ordered, key=lambda r: str(r["date"]))]


def split_ratio(prev: dict, day: dict) -> int | None:
    """The k of a k-for-1 split or bonus the exchange's file shows on `day` without correcting its previous close: the close
    fell to about 1/k of the day before, the previous close is that day's own raw close, and the volume rose with the share
    count (a real crash of the same size does not). None otherwise."""
    if not prev["close"] or not day["close"] or abs(day["prev_close"] / prev["close"] - 1) > 0.005:
        return None
    k = round(prev["close"] / day["close"])
    shows = k >= 2 and abs(day["close"] * k / prev["close"] - 1) <= SPLIT_TOLERANCE
    return k if shows and (day["volume"] or 0) >= k / 2 * (prev["volume"] or 0) else None


def adjustment(days: list[dict]) -> list[float]:
    """Per day, the factor that takes the raw price to the split- and bonus-adjusted one anchored on the latest real close.
    `days` is `one_per_day`'s answer (oldest first). The exchange corrects its previous close on most ex-dates, so close /
    prev_close is the true daily step; where it does not (`split_ratio`) the step is taken from the split itself."""

    def step(p: dict, d: dict) -> float:
        k = split_ratio(p, d) if d["prev_close"] else None
        if k:
            return d["close"] * k / p["close"]
        return d["close"] / d["prev_close"] if d["prev_close"] and d["prev_close"] > 0 else d["close"] / p["close"]

    cum = np.cumprod([1.0] + [step(p, d) for p, d in zip(days, days[1:])])
    return [float(cum[i] / cum[-1] * days[-1]["close"] / d["close"]) for i, d in enumerate(days)]


def chart_of(rows: list[dict], daily_days: int = DAILY_DAYS) -> dict:
    """The chart columns of one stock's `prices_raw` rows. The exchange's own prev_close is corrected on an ex-date, so
    close / prev_close is the true daily step; the adjusted price is anchored on the latest real close."""
    days = one_per_day(rows)
    factor = adjustment(days)

    def adj(key: str) -> list[float | None]:
        return [None if d[key] is None else _r(d[key] * f) for d, f in zip(days, factor)]

    c = [_r(d["close"] * f) for d, f in zip(days, factor)]
    full = {"d": [str(d["date"]) for d in days], "o": adj("open"), "h": adj("high"), "l": adj("low"), "c": c,
            "v": [d["volume"] for d in days], "ma2": _mean(c, MA_DAYS["ma2"]), "ma10": _mean(c, MA_DAYS["ma10"])}
    return _weekly_before_the_last(full, daily_days)


def _weekly_before_the_last(full: dict, daily_days: int) -> dict:
    cut = max(0, len(full["d"]) - daily_days)
    out = {k: [] for k in full}
    for _, idx in groupby(range(cut), key=lambda i: iso_week(full["d"][i])):
        i = list(idx)
        first, last = i[0], i[-1]
        out["d"].append(full["d"][last])
        out["o"].append(full["o"][first])
        out["h"].append(max((x for x in (full["h"][j] for j in i) if x is not None), default=None))
        out["l"].append(min((x for x in (full["l"][j] for j in i) if x is not None), default=None))
        out["c"].append(full["c"][last])
        out["v"].append(sum(full["v"][j] or 0 for j in i))
        out["ma2"].append(full["ma2"][last])
        out["ma10"].append(full["ma10"][last])
    for k in full:
        out[k].extend(full[k][cut:])
    return out


HANDOVER_DAYS = 10  # an ISIN that ends and another that starts within this many days under one symbol are one stock (a face-value split)


def stocks_by_isin(model):
    """(isin, newest symbol, its rows oldest first), by symbol, for stocks still trading at the newest priced day. A renamed stock
    is one history under its newest symbol (ADR 0024); so is a stock whose ISIN changed under the same symbol (the history then
    reports the newest ISIN). Stocks and ETFs the master list holds, on any board (main, SME, BSE-only); a fund is a scheme with a NAV, not
    a price to chart, call or rank."""
    t = model.table("prices_raw", COLUMNS)
    master = model.table("master", ["isin", "kind"])
    stocks = pa.array(master.filter(pc.is_in(master["kind"], value_set=pa.array(INSTRUMENT_KINDS)))["isin"].to_pylist() if master.num_rows else [], pa.string())
    t = t.filter(pc.and_(pc.is_in(t["series"], value_set=pa.array(PRICED_SERIES)), pc.is_in(t["isin"], value_set=stocks)))
    if t.num_rows == 0:
        return
    t = t.sort_by([("isin", "ascending"), ("date", "ascending")])
    newest = pc.max(t["date"]).as_py()
    isins = t["isin"].to_numpy(zero_copy_only=False)
    edges = [0, *(np.flatnonzero(isins[1:] != isins[:-1]) + 1).tolist(), len(isins)]
    runs = []  # one per ISIN: [slice, first row, last row]
    for a, b in zip(edges, edges[1:]):
        part = t.slice(a, b - a)
        runs.append([[part], part.slice(0, 1).to_pylist()[0], part.slice(part.num_rows - 1).to_pylist()[0]])
    runs.sort(key=lambda r: r[1]["date"])
    heads: list[list] = []  # runs not yet taken over by a successor
    for run in runs:
        before = next((h for h in heads if h[2]["symbol"] == run[1]["symbol"] and 0 <= (run[1]["date"] - h[2]["date"]).days <= HANDOVER_DAYS), None)
        if before:
            run[0], run[1] = before[0] + run[0], before[1]
            heads.remove(before)
        heads.append(run)
    for parts, first, last in sorted(heads, key=lambda r: r[2]["symbol"]):
        if (newest - last["date"]).days <= STALE_DAYS:
            rows = sorted(pa.concat_tables(parts).to_pylist(), key=lambda r: r["date"])
            yield last["isin"], last["symbol"], rows


def identity_by_symbol(model) -> dict[str, tuple[str, str]]:
    """{newest symbol: (its newest ISIN, the exchange of its newest price)} for the stocks and ETFs `stocks_by_isin` yields: what a call or a
    rank is keyed by, with no second lookup. A stock on both exchanges is priced from NSE when it can be, so its exchange is NSE."""
    return {symbol: (isin, rows[-1].get("exchange") or "NSE") for isin, symbol, rows in stocks_by_isin(model)}


def stocks_by_symbol(model):
    """{newest symbol: rows} pairs, for the screens that are named by symbol."""
    return ((symbol, rows) for _, symbol, rows in stocks_by_isin(model))


def _chart(model) -> dict[str, dict]:
    out = {}
    for symbol, rows in stocks_by_symbol(model):
        chart = chart_of(rows)
        out[symbol] = {"as_of": chart["d"][-1], "symbol": symbol, **chart}
    return out


def head_of(rows: list[dict], names: dict[str, str], symbol: str) -> dict:
    """One stock's head from its `prices_raw` rows: the newest day's close, the close before it and the share of the day's
    volume taken for delivery (None when the exchange's file gave none: never a zero)."""
    days = one_per_day(rows)
    last = days[-1]
    prev = last["prev_close"] or (days[-2]["close"] if len(days) > 1 else None)
    return {"as_of": str(last["date"]), "symbol": symbol, "name": names.get(last["isin"]) or symbol, "isin": last["isin"], "exchange": last.get("exchange") or "NSE",
            "close": last["close"], "prev_close": prev, "delivery_pct": last["delivery_pct"]}


def _head(model) -> dict[str, dict]:
    names = {r["isin"]: r["name"] for r in model.rows("master", ["isin", "name"])}
    return {symbol: head_of(rows, names, symbol) for symbol, rows in stocks_by_symbol(model)}


SECTIONS = (Section("stock", "head", _head, stock=True), Section("stock", "chart", _chart, stock=True))
