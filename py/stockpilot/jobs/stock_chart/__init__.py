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

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc

from stockpilot.jobs.prices_nse import PRICED_SERIES
from stockpilot.jobs.stock_chart.adjust import adjust, adjustment, split_ratio  # noqa: F401  (stock_call and the content check read these here)
from stockpilot.platform.job import Output, Section
from stockpilot.platform.publish import is_in

AFTER = ("prices_nse", "master", "indices")
SOURCES: list = []
OUTPUT = Output(table="stock_chart", key=(), columns={"date": "date"})

DAILY_DAYS = 260  # trading days kept as daily candles
WEEKLY_DAYS = 250  # the trading days before those kept as weekly candles; older days are monthly
MA_DAYS = {"ma50": 50, "ma200": 200}  # the 50- and 200-day averages, in trading days
BENCHMARK = "Nifty 50"
# The NSE sector index each Industry of the master list (the Nifty Total Market list's) belongs to; the others have no index of their own.
# One table for the chart's sector line and the rank's sector families.
SECTOR_INDEX = {
    "Automobile and Auto Components": "Nifty Auto", "Capital Goods": "Nifty Capital Goods", "Chemicals": "Nifty Chemicals",
    "Construction": "Nifty Construction", "Construction Materials": "Nifty Cement", "Consumer Durables": "Nifty Consumer Durables",
    "Consumer Services": "Nifty Consumer Services", "Fast Moving Consumer Goods": "Nifty FMCG", "Financial Services": "Nifty Financial Services",
    "Healthcare": "Nifty Healthcare Index", "Information Technology": "Nifty IT", "Media Entertainment & Publication": "Nifty Media",
    "Metals & Mining": "Nifty Metal", "Oil Gas & Consumable Fuels": "Nifty Oil & Gas", "Power": "Nifty Power", "Realty": "Nifty Realty",
    "Services": "Nifty Services Sector", "Telecommunication": "Nifty Telecommunications",
}
LAST_OF_WEEK = ("ma50", "ma200", "tr", "nf", "sx")  # the columns a weekly candle takes from the week's last day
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


def one_per_day(rows: list[dict]) -> list[dict]:
    """Oldest first, one row a day: the main series wins over trade-for-trade, and those over an SME or BSE group, when a stock has both on a day."""
    rank = {s: i for i, s in enumerate(PRICED_SERIES)}
    ordered = sorted((r for r in rows if r["close"] and r["close"] > 0 and r["series"] in rank), key=lambda r: (str(r["date"]), rank[r["series"]]))
    return [next(g) for _, g in groupby(ordered, key=lambda r: str(r["date"]))]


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


HANDOVER_DAYS = 10  # an ISIN that ends and another that starts within this many days under one symbol are one stock (a face-value split)


def _takes_over(run: list, head: list) -> bool:
    """Whether the ISIN `run` carries on the stock that `head` (an ISIN, or ISINs already joined) ends: under the same symbol, it has a row within
    `HANDOVER_DAYS` after the head's last day. Not its first row: a stock's new ISIN also holds the BSE days placed on it before the split (BSE's
    older files carry no ISIN), which begin years earlier."""
    end = head[2]
    if run is head or run[2]["date"] < end["date"]:
        return False
    for part in run[0]:
        days = part["date"].to_numpy(zero_copy_only=False)
        i = int(np.searchsorted(days, np.datetime64(end["date"]), side="left"))
        while i < len(days) and (days[i].astype("datetime64[D]").astype(object) - end["date"]).days <= HANDOVER_DAYS:
            if part["symbol"][i].as_py() == end["symbol"]:
                return True
            i += 1
    return False


def stocks_by_isin(model):
    """(isin, newest symbol, its rows oldest first), by symbol, for stocks still trading at the newest priced day. A renamed stock
    is one history under its newest symbol (ADR 0024); so is a stock whose ISIN changed under the same symbol (the history then
    reports the newest ISIN). Stocks and ETFs the master list holds, on any board (main, SME, BSE-only); a fund is a scheme with a NAV, not
    a price to chart, call or rank."""
    t = model.table("prices_raw", COLUMNS)
    master = model.table("master", ["isin", "kind"])
    stocks = master.filter(is_in(master["kind"], INSTRUMENT_KINDS))["isin"].to_pylist()
    t = t.filter(pc.and_(is_in(t["series"], PRICED_SERIES), is_in(t["isin"], stocks)))
    if t.num_rows == 0:
        return
    t = t.sort_by([("isin", "ascending"), ("date", "ascending")])
    newest = pc.max(t["date"]).as_py()
    isins = t["isin"].to_numpy(zero_copy_only=False)
    edges = [0, *(np.flatnonzero(isins[1:] != isins[:-1]) + 1).tolist(), len(isins)]
    runs = []  # one per ISIN: [slices, first row, last row]
    for a, b in zip(edges, edges[1:]):
        part = t.slice(a, b - a)
        runs.append([[part], part.slice(0, 1).to_pylist()[0], part.slice(part.num_rows - 1).to_pylist()[0]])
    runs.sort(key=lambda r: (r[2]["date"], r[1]["date"]))
    heads: dict[int, list] = {}  # runs not yet taken over by a successor, by arrival order
    ending_as: dict[str, list[int]] = {}  # the arrival orders of the heads whose last row is under this symbol: a successor can only take over one of these
    for order, run in enumerate(runs):
        symbols = {s for part in run[0] for s in pc.unique(part["symbol"]).to_pylist()}
        before = next((h for h in sorted({i for s in symbols for i in ending_as.get(s, ())}) if _takes_over(run, heads[h])), None)
        if before is not None:
            head = heads.pop(before)
            ending_as[head[2]["symbol"]].remove(before)
            run[0], run[1] = head[0] + run[0], min(head[1], run[1], key=lambda r: r["date"])
        heads[order] = run
        ending_as.setdefault(run[2]["symbol"], []).append(order)
    kept = list(heads.values())
    for parts, first, last in sorted(kept, key=lambda r: r[2]["symbol"]):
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


ACTION_COLUMNS = ["isin", "symbol", "ex_date", "kind", "amount", "share_factor"]


class ActionIndex(dict):
    """{isin: that ISIN's `corporate_actions` rows}, with the same rows by symbol in `by_symbol`. The exchange lists an action under the ISIN and symbol
    of its day: a stock whose ISIN changed has its older actions under the old one, which its price rows may not reach."""

    def __init__(self, by_isin: dict[str, list[dict]] | None = None, by_symbol: dict[str, list[dict]] | None = None):
        super().__init__(by_isin or {})
        self.by_symbol = by_symbol or {}

    @classmethod
    def of(cls, rows) -> "ActionIndex":
        index = cls()
        for r in rows:
            index.setdefault(r["isin"], []).append(r)
            index.by_symbol.setdefault(r["symbol"], []).append(r)
        return index


def actions_by_isin(model) -> ActionIndex:
    """The `corporate_actions` rows of every stock, by ISIN and by symbol (the newest revision of each; empty before the Job's first run)."""
    return ActionIndex.of(model.rows("corporate_actions", ACTION_COLUMNS))


def actions_of(rows: list[dict], index: dict[str, list[dict]]) -> list[dict]:
    """The actions of a stock's whole history, found by every ISIN and every symbol its rows carry: a stock whose ISIN changed (a face-value split) holds
    actions under both, and one whose old ISIN's prices are not part of its history holds them under the old ISIN and the same symbol. An action of a
    reused symbol from before the stock's first day moves nothing (`adjust` ignores ex-dates on or before it). The exchange can list one event
    twice (two subject wordings, or both ISINs), so the same day, kind and size counts once: adjusting twice would put a cliff the other way."""
    by_symbol = getattr(index, "by_symbol", {})
    seen: dict[tuple, dict] = {}
    found = [a for isin in sorted({r["isin"] for r in rows}) for a in index.get(isin, [])]
    found += [a for symbol in sorted({r["symbol"] for r in rows if r.get("symbol")}) for a in by_symbol.get(symbol, [])]
    for a in found:
        seen.setdefault((str(a["ex_date"]), a["kind"], a.get("share_factor"), a.get("amount")), a)
    return list(seen.values())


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
