"""The Replay (GLOSSARY): a forecast configuration and a date range in, the measure out, over past data as it stood on each day.

    replay(inputs, config, first_year=2010) -> Measure

- universe: each day's is built from that day's prices (a stock with a priced bar and a turnover over the liquidity floor), so a stock that later
  delists is in it until its last day and is booked to its last price afterwards (`Tape.tr`, filled forward);
- returns: total return on both sides, the stock's from its split-adjusted close with dividends added back (`adjust`), the index side the Nifty 50 TRI;
- fills: a signal on day t fills at the close of the next day the stock traded and was not locked at its circuit limit (`LOCK_MOVE`), within `FILL_WAIT` days, else no fill;
- sectors: the stock's earliest known industry, "" for one no master names (Unclassified); the share of Unclassified stocks is reported by year;
- reads as of a day: `View.known` answers a revisable table (filings) as it stood on the day (`known_from`), so a value filed later is invisible;
- windows: expanding walk-forward by calendar year; a configuration is fitted on a `View` that ends `PURGE + EMBARGO` days before the test year starts,
  so the labels of the last training days (the next 63 days) never reach into the test year.

The measure, by year: the top `TOP` stocks' mean excess return over the TRI at 63 trading days (main) and 21 (shown), hit share, rank IC of the score against
the 63-day excess, ten reliability bins of the score's percentile, turnover. Pure numpy over built tables: no source, no clock, no network.
"""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date

import numpy as np

from stockpilot.analysis.method import rank01
from stockpilot.platform import known_from
from stockpilot.platform.price_reader import STOCK_SERIES, one_per_day
from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR, adjust

TOP = 25  # the stocks a day's call list holds
MAIN, SHOWN = 63, 21  # trading days: the main horizon and the one shown beside it
STEP = 21  # trading days between replayed days
PURGE, EMBARGO = 63, 5  # trading days kept out of training before a test year: the label length, then a short margin
LOCK_MOVE = 0.019  # a stock is locked on a day when high = low = close and it moved at least this far from the previous close
FILL_WAIT = 5  # trading days a fill may wait for an unlocked day before the stock goes unfilled
BINS = 10

Scorer = Callable[["View"], np.ndarray]  # a day's view -> a score a stock (columns of `View.isins`), higher is better; NaN where it cannot say


@dataclass
class Stock:
    """One stock's built rows: `prices_raw` rows (isin, date, series, open, high, low, close, prev_close, volume, turnover), its `corporate_actions`
    rows and its sector ("" when no master names one)."""

    isin: str
    rows: list[dict]
    actions: list[dict] = field(default_factory=list)
    sector: str = ""


@dataclass
class Inputs:
    dates: list[str]  # every trading day, oldest first
    stocks: Iterable[Stock]  # consumed once, one stock alive at a time
    tri: dict[str, float]  # the Nifty 50 total-return index by day
    filings: dict[str, list[dict]] = field(default_factory=dict)  # revisable tables by name, each row with `known_from`

    @classmethod
    def of(cls, stocks: list[Stock], tri: dict[str, float], filings: dict[str, list[dict]] | None = None) -> "Inputs":
        dates = sorted({str(r["date"]) for s in stocks for r in s.rows if r["series"] in STOCK_SERIES})
        return cls(dates, stocks, tri, filings or {})


class Tape:
    """The stocks laid on one calendar: days x stocks."""

    def __init__(self, dates, isins, sector, close, value, traded, locked, tr, tri, raw, delivery=None):
        self.dates, self.isins, self.sector = dates, isins, sector
        self.close = close  # split-adjusted close, NaN where not trading
        self.raw = raw  # the close as traded (no adjustment), NaN where not trading
        self.delivery = delivery  # the share of the day's volume taken for delivery in percent, NaN where the file gave none; None: not read
        self.value = value  # traded value, NaN where not trading
        self.traded, self.locked = traded, locked
        self.tr = tr  # total-return close, filled forward: after a stock's last day it stays at its last price
        self.tri = tri  # the TRI on each day, filled forward, NaN before its first day

    @classmethod
    def build(cls, inputs: Inputs) -> "Tape":
        where = {d: i for i, d in enumerate(inputs.dates)}
        T = len(inputs.dates)
        cols: list[tuple[str, str, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []
        for s in inputs.stocks:
            days = one_per_day([r for r in s.rows if r["series"] in STOCK_SERIES])
            if not days:
                continue
            adj = adjust(days, s.actions)
            at = np.array([where[str(d["date"])] for d in days])
            close, value, tr, unadjusted = (np.full(T, np.nan) for _ in range(4))
            locked = np.zeros(T, dtype=bool)
            raw = np.array([d["close"] for d in days])
            close[at] = raw * adj.factor
            unadjusted[at] = raw
            delivery = np.full(T, np.nan)
            delivery[at] = [d.get("delivery_pct") if d.get("delivery_pct") is not None else np.nan for d in days]
            value[at] = [d["turnover"] if d["turnover"] is not None else np.nan for d in days]
            tr[at] = raw * (adj.total or adj.factor)
            prev = np.array([d["prev_close"] or (days[i - 1]["close"] if i else d["close"]) for i, d in enumerate(days)])
            flat = np.array([d["high"] == d["low"] == d["close"] for d in days])
            locked[at] = flat & (np.abs(raw / prev - 1) >= LOCK_MOVE - 1e-9)
            cols.append((s.isin, s.sector, close, value, locked, tr, ~np.isnan(close), unadjusted, delivery))
        cols.sort(key=lambda c: c[0])
        stack = lambda i, dtype=float: np.stack([c[i] for c in cols], axis=1).astype(dtype) if cols else np.zeros((T, 0), dtype)
        tr = stack(5)
        for j in range(tr.shape[1]):  # filled forward: a delisted stock is booked to its last price
            tr[:, j] = _ffill(tr[:, j])
        level = [inputs.tri.get(d, np.nan) for d in inputs.dates]
        return cls(inputs.dates, [c[0] for c in cols], [c[1] for c in cols], stack(2), stack(3, np.float32), stack(6, bool), stack(4, bool), tr, _ffill(np.array(level, dtype=float)), stack(7, np.float32), stack(8, np.float32))

    def fill_day(self, cols: np.ndarray, t: int) -> np.ndarray:
        """The day each stock in `cols` fills after a signal on day `t`: the first of the next `FILL_WAIT` days it traded and was not locked; -1 when none."""
        out = np.full(len(cols), -1)
        for k in range(1, FILL_WAIT + 1):
            if t + k >= len(self.dates):
                break
            ok = (out < 0) & self.traded[t + k, cols] & ~self.locked[t + k, cols]
            out[ok] = t + k
        return out

    def stock_return(self, col: int, entry: int, horizon: int) -> float:
        """Total return of a stock from `entry` over `horizon` days (to its last price when it delists before)."""
        exit_ = min(entry + horizon, len(self.dates) - 1)
        return float(self.tr[exit_, col] / self.tr[entry, col] - 1)

    def price_return(self, col: int, entry: int, horizon: int) -> float:
        """The same over the split-adjusted close alone, dividends left out."""
        exit_ = min(entry + horizon, len(self.dates) - 1)
        c = _ffill(self.close[:, col])
        return float(c[exit_] / c[entry] - 1)

    def index_return(self, entry: int, exit_: int) -> float:
        return float(self.tri[exit_] / self.tri[entry] - 1)


def _ffill(x: np.ndarray) -> np.ndarray:
    idx = np.where(np.isfinite(x), np.arange(len(x)), -1)
    np.maximum.accumulate(idx, out=idx)
    return np.where(idx >= 0, x[np.maximum(idx, 0)], np.nan)


class View:
    """What a configuration may see on day `t`: the tape up to and including it, and the revisable tables as filed by then."""

    def __init__(self, tape: Tape, t: int, filings: dict[str, list[dict]], floor: float):
        self.tape, self.t, self._filings = tape, t, filings
        self.date = tape.dates[t]
        self.isins = tape.isins
        self.sector = tape.sector
        self.close = tape.close[: t + 1]
        self.value = tape.value[: t + 1]
        self.live = tape.traded[t] & (np.nan_to_num(tape.value[t], nan=0.0) >= floor)  # the day's universe, from the day's prices

    def known(self, table: str, identity: tuple[str, ...]) -> list[dict]:
        """The newest row per identity of a revisable table that was filed on or before this day."""
        return known_from.latest(self._filings.get(table, []), identity, as_of=self.date)


@dataclass(frozen=True)
class Config:
    """A forecast configuration: `fit` gets a view that ends before the purge and returns the scorer the test year uses."""

    name: str
    fit: Callable[[View, int], Scorer]


def fixed(name: str, score: Scorer) -> Config:
    """A configuration with nothing to fit (a rule)."""
    return Config(name, lambda view, train_end: score)


@dataclass(frozen=True)
class Window:
    year: int
    train_end: int
    test_start: int
    test_end: int


def windows(dates: list[str], first_year: int) -> list[Window]:
    """Expanding walk-forward: one window per calendar year from `first_year`, trained on every day up to `PURGE + EMBARGO` days before it starts."""
    years = sorted({int(d[:4]) for d in dates if int(d[:4]) >= first_year})
    out = []
    for y in years:
        idx = [i for i, d in enumerate(dates) if int(d[:4]) == y]
        out.append(Window(y, idx[0] - PURGE - EMBARGO, idx[0], idx[-1]))
    return [w for w in out if w.train_end >= 0]


@dataclass(frozen=True)
class Bin:
    n: int
    hit_share: float | None
    mean_excess: float | None


@dataclass(frozen=True)
class YearMeasure:
    year: int
    days: int  # replayed days with a complete 63-day window
    excess63: float | None  # the top stocks' mean excess return over the TRI, a fraction
    excess21: float | None
    hit63: float | None  # share of the top whose total return beat the TRI's
    hit21: float | None
    ic63: float | None  # mean rank correlation of the score with the 63-day excess, across the day's universe
    turnover: float | None  # share of the top that was not in the previous replayed day's top
    unclassified: float | None  # share of the universe no master names a sector for
    bins: list[Bin]  # the score's percentile in ten bins, lowest first: their hit share and mean 63-day excess


@dataclass(frozen=True)
class Measure:
    config: str
    years: dict[int, YearMeasure]

    def mean_excess(self, horizon: int = MAIN) -> float | None:
        v = [getattr(y, f"excess{horizon}") for y in self.years.values() if getattr(y, f"excess{horizon}") is not None]
        return float(np.mean(v)) if v else None

    def positive_years(self, horizon: int = MAIN) -> float | None:
        v = [getattr(y, f"excess{horizon}") for y in self.years.values() if getattr(y, f"excess{horizon}") is not None]
        return sum(x > 0 for x in v) / len(v) if v else None


def _spearman(a: np.ndarray, b: np.ndarray) -> float | None:
    ra, rb = rank01(a), rank01(b)
    return float(np.corrcoef(ra, rb)[0, 1]) if len(a) > 2 and ra.std() > 0 and rb.std() > 0 else None


def _mean(v: list[float]) -> float | None:
    v = [x for x in v if x is not None]
    return float(np.mean(v)) if v else None


def excess_of(tape: Tape, cols: np.ndarray, fill: np.ndarray, horizon: int) -> np.ndarray:
    """Each stock's total return minus the TRI's over `horizon` days from its fill; NaN where it was not filled."""
    out = np.full(len(cols), np.nan)
    ok = fill >= 0
    entry, exit_ = fill[ok], np.minimum(fill[ok] + horizon, len(tape.dates) - 1)
    out[ok] = (tape.tr[exit_, cols[ok]] / tape.tr[entry, cols[ok]] - 1) - (tape.tri[exit_] / tape.tri[entry] - 1)
    return out


def replay(inputs: Inputs, config: Config, first_year: int = 2010, top: int = TOP, step: int = STEP, floor: float = LIQUIDITY_FLOOR, last_year: int | None = None, tape: Tape | None = None) -> Measure:
    """The measure of `config` over the test years from `first_year` (to `last_year`, else the newest with a complete window). `tape` is the inputs'
    own, built once, when several configurations are measured over the same history."""
    tape = tape or Tape.build(inputs)
    acc: dict[int, dict] = defaultdict(lambda: {"days": 0, "ex63": [], "ex21": [], "hit63": [], "hit21": [], "ic": [], "unc": [], "turn": [], "bins": [[] for _ in range(BINS)]})
    previous: set[int] | None = None
    for w in windows(tape.dates, first_year):
        if last_year and w.year > last_year:
            break
        scorer = config.fit(View(tape, w.train_end, inputs.filings, floor), w.train_end)
        for t in range(w.test_start, w.test_end + 1, step):
            if t + FILL_WAIT + MAIN > len(tape.dates) - 1 or not np.isfinite(tape.tri[t]):
                continue  # an incomplete window is left out, never shortened
            view = View(tape, t, inputs.filings, floor)
            score = np.asarray(scorer(view), dtype=float)
            universe = np.flatnonzero(view.live & np.isfinite(score))
            if len(universe) < top:
                continue
            fill = tape.fill_day(universe, t)
            ex = {h: excess_of(tape, universe, fill, h) for h in (MAIN, SHOWN)}
            order = np.lexsort((np.array(tape.isins, dtype=object)[universe], -score[universe]))  # best first, a tie to the earlier ISIN
            best = order[:top]
            a = acc[w.year]
            a["days"] += 1
            for h in (MAIN, SHOWN):
                got = ex[h][best][np.isfinite(ex[h][best])]
                a[f"ex{h}"].append(float(got.mean()) if len(got) else None)
                a[f"hit{h}"].append(float((got > 0).mean()) if len(got) else None)
            ok = np.isfinite(ex[MAIN])
            a["ic"].append(_spearman(score[universe][ok], ex[MAIN][ok]))
            a["unc"].append(float(np.mean([tape.sector[c] == "" for c in universe])))
            top_set = set(universe[best].tolist())
            if previous is not None:
                a["turn"].append(len(top_set - previous) / len(top_set))
            previous = top_set
            pct = rank01(score[universe][ok])
            bin_of = np.minimum((pct * BINS).astype(int), BINS - 1)
            for b in range(BINS):
                a["bins"][b].extend(ex[MAIN][ok][bin_of == b].tolist())
    years = {}
    for y, a in sorted(acc.items()):
        bins = [Bin(len(v), float(np.mean(np.array(v) > 0)) if v else None, float(np.mean(v)) if v else None) for v in a["bins"]]
        years[y] = YearMeasure(y, a["days"], _mean(a["ex63"]), _mean(a["ex21"]), _mean(a["hit63"]), _mean(a["hit21"]), _mean(a["ic"]), _mean(a["turn"]), _mean(a["unc"]), bins)
    return Measure(config.name, years)
