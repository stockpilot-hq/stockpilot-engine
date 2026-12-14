"""stock_chart: the `head` and `chart` sections of every stock's payload (ADR 0019), a Part each. Built from the model table
`prices_raw` and the master list; no source and no table of its own. The chart is the stock's whole price history with
splits and bonuses taken out, even one the exchange's file leaves uncorrected (the latest candle is the real price), the 50- and 200-day averages and the
close of the Nifty 50 and of the stock's sector index on each day (the browser draws strength against them); the last
`DAILY_DAYS` trading days are daily candles, the `WEEKLY_DAYS` before them weekly and everything older monthly, so a chart is bounded at any age (about 650 points, 50 KB at 30 years) and a stock shard of about 31 stocks stays well under the 3 MB limit (ADR 0020).
A Job on the platform (ADR 0018)."""
import math
from bisect import bisect_right
from datetime import date
from itertools import groupby

from stockpilot.platform.job import Output, Section
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.publish import is_in
from stockpilot.platform.stock_panel import (BENCHMARK, DAILY_DAYS, SECTOR_INDEX, actions_by_isin, actions_of, adjust, head_of, stocks_by_symbol)

AFTER = ("prices_nse", "master", "indices")
SOURCES: list = []
OUTPUT = Output(table="stock_chart", key=(), columns={"date": "date"})

WEEKLY_DAYS = 250  # the trading days before those kept as weekly candles; older days are monthly
MA_DAYS = {"ma50": 50, "ma200": 200}  # the 50- and 200-day averages, in trading days
LAST_OF_WEEK = ("ma50", "ma200", "tr", "nf", "sx")  # the columns a weekly candle takes from the week's last day


def transform(raw):
    return []


def iso_week(day: str) -> str:
    year, week, _ = date.fromisoformat(day).isocalendar()
    return f"{year}-W{week:02d}"


def _r(x: float) -> float:
    k = 100 if abs(x) >= 1 else 10000
    return math.floor(x * k + 0.5) / k


def _level(x: float) -> int | float:
    """An index close for the strength lines, which only compare it with itself: a whole number from 1,000 up (a 0.004% step), else one decimal."""
    return math.floor(x + 0.5) if abs(x) >= 1000 else math.floor(x * 10 + 0.5) / 10


def _mean(close: list[float], window: int) -> list[float | None]:
    out: list[float | None] = []
    total = 0.0
    for i, c in enumerate(close):
        total += c
        if i >= window:
            total -= close[i - window]
        out.append(_r(total / window) if i >= window - 1 else None)
    return out


def sector_index_of(industry: str | None) -> str | None:
    return SECTOR_INDEX.get(industry or "")


def _filled(closes: dict[str, float], days: list[str]) -> list[float | None]:
    """The index close on each of `days`: that day's, else the last one before it (None before the index's first close)."""
    dates = sorted(closes)
    out: list[float | None] = []
    for d in days:
        i = bisect_right(dates, d)
        out.append(_level(closes[dates[i - 1]]) if i else None)
    return out


def chart_of(rows: list[dict], daily_days: int = DAILY_DAYS, weekly_days: int = WEEKLY_DAYS, actions=(), nifty: dict[str, float] | None = None, sector: dict[str, float] | None = None) -> dict:
    """The chart columns of one stock's `prices_raw` rows, adjusted on read (`adjust`): split- and bonus-adjusted, anchored on the latest real
    close. `tr` (the with-dividend close) is there only for a stock that paid a dividend among these days. `actions` are its `corporate_actions` rows."""
    days = one_per_day(rows)
    adjusted = adjust(days, actions)

    def adj(key: str) -> list[float | None]:
        return [None if d[key] is None else _r(d[key] * f) for d, f in zip(days, adjusted.factor)]

    c = [_r(d["close"] * f) for d, f in zip(days, adjusted.factor)]
    full = {"d": [str(d["date"]) for d in days], "o": adj("open"), "h": adj("high"), "l": adj("low"), "c": c,
            "v": [d["volume"] for d in days], "ma50": _mean(c, MA_DAYS["ma50"]), "ma200": _mean(c, MA_DAYS["ma200"])}
    if adjusted.total:
        full["tr"] = [_r(d["close"] * f) for d, f in zip(days, adjusted.total)]
    if nifty:
        full["nf"] = _filled(nifty, full["d"])
    if sector:
        full["sx"] = _filled(sector, full["d"])
    return _folded(full, daily_days, weekly_days)


def _candle(full: dict, idx: list[int]) -> dict:
    """One candle folded from the days `idx` (oldest first): the first open, the range, the last close, the summed volume."""
    first, last = idx[0], idx[-1]
    out = {"d": full["d"][last], "o": full["o"][first], "c": full["c"][last], "v": sum(full["v"][j] or 0 for j in idx),
           "h": max((x for x in (full["h"][j] for j in idx) if x is not None), default=None),
           "l": min((x for x in (full["l"][j] for j in idx) if x is not None), default=None)}
    out.update({k: full[k][last] for k in LAST_OF_WEEK if k in full})
    return out


def _folded(full: dict, daily_days: int, weekly_days: int) -> dict:
    """Daily candles for the last `daily_days`, weekly for the `weekly_days` before, monthly for everything older: a stock's chart is
    bounded (about 1,000 points at any age), so a shard of 50 stocks stays small as the history grows."""
    n = len(full["d"])
    daily_from = max(0, n - daily_days)
    weekly_from = max(0, daily_from - weekly_days)
    out = {k: [] for k in full}
    for lo, hi, bucket in ((0, weekly_from, lambda d: d[:7]), (weekly_from, daily_from, iso_week)):
        for _, idx in groupby(range(lo, hi), key=lambda i: bucket(full["d"][i])):
            for k, v in _candle(full, list(idx)).items():
                out[k].append(v)
    for k in full:
        out[k].extend(full[k][daily_from:])
    return out


def index_closes(model) -> dict[str, dict[str, float]]:
    """{index name: {day: close}} for the Nifty 50 and the sector indices; {} before the indices' first run."""
    t = model.table("index_levels", ["date", "index", "close"])
    if not t.num_rows:
        return {}
    t = t.filter(is_in(t["index"], [BENCHMARK, *set(SECTOR_INDEX.values())]))  # not the other ~150 indices
    out: dict[str, dict[str, float]] = {}
    for d, name, close in zip(t["date"].to_pylist(), t["index"].to_pylist(), t["close"].to_pylist()):
        out.setdefault(name, {})[str(d)] = close
    return out


def _chart(model) -> dict[str, dict]:
    out = {}
    by_isin = actions_by_isin(model)
    closes = index_closes(model)
    industry = {r["isin"]: r["industry"] for r in model.rows("master", ["isin", "industry"])}
    for symbol, rows in stocks_by_symbol(model):
        chart = chart_of(rows, actions=actions_of(rows, by_isin), nifty=closes.get(BENCHMARK),
                         sector=closes.get(sector_index_of(industry.get(rows[-1]["isin"])) or ""))
        out[symbol] = {"as_of": chart["d"][-1], "symbol": symbol, **chart}
    return out


def _head(model) -> dict[str, dict]:
    names = {r["isin"]: r["name"] for r in model.rows("master", ["isin", "name"])}
    return {symbol: head_of(rows, names, symbol) for symbol, rows in stocks_by_symbol(model)}


SECTIONS = (Section("stock", "head", _head, stock=True), Section("stock", "chart", _chart, stock=True))
