"""The Forecast (GLOSSARY): one code-driven score for every stock that clears the liquidity floor, and the verdict and chance that follow from it.

    forecast_of(model, calibration=None, counting=()) -> [Row]       # the newest priced day, one row per stock
    WalkForward(levels).config()                                     # the same method as a Replay configuration (`walk_forward`)

The Factor families (`families`) each give a stock a
percentile inside its own sector, and the score is the mean over the families that count. A family counts only after it passed the Replay's pass rule
(`counting_of`, kept in the `Fit`): a failing or untested one does not. The score's percentile among the day's scored stocks becomes a chance through a ten-bin `Calibration`
fitted only on out-of-sample predictions, and the verdict word comes from that chance by `analysis.calls`' lines. Below the liquidity floor a stock
has no score, no chance and no view. Pure numpy over the model tables, no source, no clock.
"""
from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass

import numpy as np

from stockpilot.analysis import calls, method
from . import family_test as backtest
from .families import FAMILIES, Context, build_context, family_scores, inputs_for
from .framework import Family, standing, vote
from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR, panel_of, stocks_by_isin

BINS = 10  # tenths of the score's percentile: the calibration's bins and the published reliability table's
LOW, HIGH = 0.05, 0.95  # the chance a call may state (`calls.check`)
MIN_PAIRS = 300  # out-of-sample (percentile, hit) pairs the calibration needs; fewer and it says nothing
FACTS = ("mom12", "mom6", "near", "vol", "beta", "lead3", "tide6", "mood", "drift", "surprise", "roe", "debt_to_equity", "eps_stability", "earnings_yield", "book_yield", "sales_yield", "dividend_yield", "promoter_change", "delivery", "liq")  # the numbers behind the families, kept on each row


@dataclass(frozen=True)
class Calibration:
    """Ten bins of the score's percentile (lowest first): the share of that tenth's stocks that beat the Nifty 50 TRI over the horizon, out of sample."""

    hit: tuple[float, ...]
    n: tuple[int, ...]

    def chance(self, pct: np.ndarray) -> np.ndarray:
        """The chance at each percentile: the bins' shares joined between the bins' middles, never outside `LOW` to `HIGH`; NaN stays NaN."""
        middles = (np.arange(BINS) + 0.5) / BINS
        return np.clip(np.interp(pct, middles, self.hit), LOW, HIGH)


@dataclass(frozen=True)
class ReliabilityBin:
    """One tenth of the score's percentile in the published reliability table: the chance told for it before the year, and what the year showed."""

    bin: int
    n: int
    predicted: float | None
    observed: float | None


@dataclass(frozen=True)
class Row:
    isin: str
    symbol: str
    score: float | None  # 0 to 1; None below the floor (or with no family counting)
    chance: float | None
    verdict: str
    thin: bool  # traded under the liquidity floor: "Too thinly traded to forecast"
    contributions: dict[str, float]  # each counting family's share of the score; they add up to it
    shadow: dict[str, float]  # the families that do not count, their percentiles kept
    facts: dict[str, float | None]


def counting_of(families: Sequence[Family] = FAMILIES) -> tuple[str, ...]:
    """The Factor families that count: those the Replay's pass rule kept (`Family.counts`), a family that counts only alongside another (`Family.alongside`)
    only while that one does, and never a shadow-only one (`Family.shadow_only`). The rest go to the shadow rank."""
    return standing(families, [f.name for f in families if f.counts])


def _isotonic(hit: np.ndarray, weight: np.ndarray) -> np.ndarray:
    """The nearest non-decreasing shares to `hit` (pool adjacent violators, weighted): a better score is never told a lower chance."""
    blocks: list[list[float]] = []  # [mean, weight, bins pooled]
    for h, w in zip(hit, weight):
        blocks.append([h, w, 1])
        while len(blocks) > 1 and blocks[-2][0] > blocks[-1][0]:
            (h2, w2, k2), (h1, w1, k1) = blocks.pop(), blocks.pop()
            blocks.append([(h1 * w1 + h2 * w2) / (w1 + w2), w1 + w2, k1 + k2])
    return np.repeat([b[0] for b in blocks], [b[2] for b in blocks])


def fit_calibration(pct: np.ndarray, hit: np.ndarray) -> Calibration | None:
    """The ten-bin calibration of out-of-sample predictions: `pct` the score's percentile, `hit` whether the stock beat the TRI. None under `MIN_PAIRS`."""
    pct, hit = np.asarray(pct, dtype=float), np.asarray(hit, dtype=float)
    if len(pct) < MIN_PAIRS:
        return None
    bin_of = np.minimum((pct * BINS).astype(int), BINS - 1)
    n = np.bincount(bin_of, minlength=BINS)
    share = np.where(n > 0, np.bincount(bin_of, weights=hit, minlength=BINS) / np.maximum(n, 1), np.nan)
    if np.isnan(share).any():  # an empty tenth takes its neighbours' (never happens with a percentile; a guard for ties)
        share = np.interp(np.arange(BINS), np.flatnonzero(n > 0), share[n > 0])
    return Calibration(tuple(float(x) for x in _isotonic(share, np.maximum(n, 1))), tuple(int(x) for x in n))


def day_scores(ctx: Context, t: int, sector: list[str], families: Sequence[Family] = FAMILIES) -> tuple[dict[str, np.ndarray] | None, dict[str, np.ndarray]]:
    """Every Factor family's score for every stock on day `t` (NaN below the floor), and the numbers they read; None for the numbers before a year of closes."""
    inputs = inputs_for(ctx, t)
    if inputs is None:
        return None, {f.name: np.full(len(ctx.panel.symbols), np.nan) for f in families}
    return inputs, {f.name: s for f, s in zip(families, family_scores(inputs, sector, families))}


def combine(scores: dict[str, np.ndarray], counting: Sequence[str], size: int) -> np.ndarray:
    """The score: the mean of the counting families' sector percentiles; NaN where one has none, and everywhere when no family counts. A family that counts
    only alongside another (`Family.alongside`) is left out while that one is not in `counting`."""
    counting = standing(FAMILIES, counting)
    return vote([scores[n] for n in counting]) if counting else np.full(size, np.nan)


def rank_pct(score: np.ndarray) -> np.ndarray:
    """The score's percentile among the day's scored stocks (0 worst, 1 best); NaN where a stock has no score."""
    return method.rank01(score)


def rows_of(ids: list[tuple[str, str]], inputs: dict[str, np.ndarray] | None, scores: dict[str, np.ndarray], counting: Sequence[str],
            calibration: Calibration | None, challenger=None) -> list[Row]:
    """One row per stock of `ids` ((isin, symbol) pairs): the score, the chance and verdict it gives, the families' contributions and the facts.
    `challenger` (a `challenger.Model`) gives the score in place of the families' average when the registry switches the live Forecast to it."""
    score = challenger.score(scores) if challenger else combine(scores, counting, len(ids))
    speaking = [n for n in standing(FAMILIES, counting) if np.isfinite(scores[n]).any()]
    parts = challenger.contributions(scores) if challenger else None
    chance = calibration.chance(rank_pct(score)) if calibration else np.full(len(ids), np.nan)
    liq = inputs["liq"] if inputs else np.full(len(ids), np.nan)
    num = lambda x: float(x) if np.isfinite(x) else None  # noqa: E731
    names = [f.name for f in FAMILIES]
    shares = (lambda i: {n: float(parts[i, j]) for j, n in enumerate(names) if np.isfinite(parts[i, j])}) if parts is not None else (lambda i: {n: float(scores[n][i]) / len(speaking) for n in speaking})  # noqa: E731
    out = []
    for i, (isin, symbol) in enumerate(ids):
        has = bool(np.isfinite(score[i]))
        c = num(chance[i]) if has else None
        out.append(Row(isin, symbol, num(score[i]), c, calls.verdict(c), bool(np.isfinite(liq[i]) and liq[i] < LIQUIDITY_FLOOR),
                       shares(i) if has else {},
                       {} if challenger else {n: num(s[i]) for n, s in scores.items() if n not in speaking and np.isfinite(s[i])},
                       {k: num(inputs[k][i]) for k in FACTS} if inputs else {}))
    return out


@dataclass(frozen=True)
class Day:
    """The Forecast of the newest priced day with what built it, for the Job that publishes it."""

    as_of: str | None
    rows: list[Row]
    ctx: Context | None
    scores: dict[str, np.ndarray]  # every Factor family's score, counting or not (the shadow rank reads them)
    inputs: dict[str, np.ndarray] | None
    labels: list[str]  # each stock's sector, in `ctx.panel.symbols` order


def day_of(model, calibration: Calibration | None = None, counting: Sequence[str] = (), on_stock: Callable[[str, str, list[dict]], None] | None = None, challenger=None) -> Day:
    """The Forecast of the newest priced day: a row for every stock on the master list still trading, through the stock panel.
    `counting` names the Factor families that count (the Replay's decision, `Fit`), `challenger` the model that scores in their place (`challenger.Model`); `calibration` turns the score into a chance (none: no chance, no view).
    `on_stock(isin, symbol, rows)` sees each stock's price rows as they pass, so a caller reads what it needs of them without a second pass."""
    master = {r["isin"]: r["industry"] or "" for r in model.rows("master", ["isin", "industry"])}
    ids: dict[str, str] = {}
    sector: dict[str, str] = {}

    def passing():  # each stock's ISIN and sector are taken as its rows pass, so twenty years of rows for every stock are never held at once
        for isin, symbol, rows in stocks_by_isin(model):
            ids[symbol], sector[symbol] = isin, master.get(isin, "")
            if on_stock:
                on_stock(isin, symbol, rows)
            yield symbol, rows

    panel = panel_of(model, passing())
    if not panel.symbols:
        return Day(None, [], None, {}, None, [])
    labels = [sector[s] for s in panel.symbols]
    ctx = build_context(model, panel, labels, [ids[s] for s in panel.symbols])
    inputs, scores = day_scores(ctx, len(panel.dates) - 1, labels)
    return Day(panel.dates[-1], rows_of([(ids[s], s) for s in panel.symbols], inputs, scores, counting, calibration, challenger), ctx, scores, inputs, labels)


def forecast_of(model, calibration: Calibration | None = None, counting: Sequence[str] = ()) -> list[Row]:
    """The rows of `day_of`."""
    return day_of(model, calibration, counting).rows
