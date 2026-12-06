"""The past-data test of a rank Family (ADR 0016): replay the Family on every month-start of the panel's history, as it would have scored
that day (a Family that sees only the closes up to the day), and set its scores against the stocks' next three months.

Per start day: the information coefficient (the rank correlation of the score with the following 63-day return) and the return of the best
fifth of stocks minus the worst fifth. A Family passes when it was tested on at least `MIN_MONTHS` start days, its mean IC is at least
`MIN_IC` and `MIN_T` standard errors above zero (start days overlap, so only one in `HORIZON / STEP` counts as independent), its IC was
positive in at least `MIN_HIT` of them, and its best fifth beat its worst on average. It fails when it was tested and
does not. With fewer start days it is untested: not enough past to say. The panel holds the stocks still trading today, so the test flatters
every Family by the same survivorship; it ranks Families against each other and against zero, it is not a promise of return."""
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from stockpilot.jobs.stock_call import method

from .families import Context, family_scores, inputs_for
from .framework import Family

HORIZON, STEP = 63, 21  # trading days: the return looked at, and the gap between start days
MIN_MONTHS, MIN_IC, MIN_HIT, MIN_STOCKS, MIN_T = 24, 0.02, 0.55, 30, 2.0


@dataclass(frozen=True)
class Result:
    name: str
    grade: str
    status: str  # "passed" | "failed" | "untested"
    months: int  # start days tested
    ic: float | None  # mean information coefficient
    hit: float | None  # share of start days with a positive IC
    spread: float | None  # mean return of the best fifth of stocks minus the worst fifth (a fraction)
    t_stat: float | None = None  # the mean IC over its standard error, counting independent start days only


def counted(r: Result) -> bool:
    """Only a Family with an evidence grade counts toward the rank, and only while it has not failed its past-data test."""
    return r.grade in ("A", "B") and r.status != "failed"


def _fifths(score: np.ndarray, fwd: np.ndarray) -> float:
    order = np.argsort(score, kind="stable")
    k = max(len(order) // 5, 1)
    return float(fwd[order[-k:]].mean() - fwd[order[:k]].mean())


def past_test(ctx: Context, families: Sequence[Family], sector: list[str] | None = None) -> list[Result]:
    """Every Family's result over the panel's past. `sector` is each stock's sector label for the Families' in-sector ranks."""
    p = ctx.panel
    sector = sector if sector is not None else [""] * len(p.symbols)
    ic: list[list[float]] = [[] for _ in families]
    spread: list[list[float]] = [[] for _ in families]
    for t in range(method.FIRST_DAY, len(p.dates) - HORIZON, STEP):
        inputs = inputs_for(ctx, t)
        if inputs is None:
            continue
        with np.errstate(invalid="ignore", divide="ignore"):
            fwd = p.close[t + HORIZON] / p.close[t] - 1
        for i, score in enumerate(family_scores(inputs, sector, families)):
            ok = np.isfinite(score) & np.isfinite(fwd)
            if ok.sum() < MIN_STOCKS or np.ptp(score[ok]) == 0:
                continue
            ic[i].append(float(np.corrcoef(method.rank01(score[ok]), method.rank01(fwd[ok]))[0, 1]))
            spread[i].append(_fifths(score[ok], fwd[ok]))
    return [_result(f, ic[i], spread[i]) for i, f in enumerate(families)]


def _result(f: Family, ic: list[float], spread: list[float]) -> Result:
    if len(ic) < MIN_MONTHS:
        return Result(f.name, f.grade, "untested", len(ic), None, None, None)
    mean, hit, wide = float(np.mean(ic)), float(np.mean(np.array(ic) > 0)), float(np.mean(spread))
    sd = float(np.std(ic, ddof=1))
    t_stat = mean / (sd / np.sqrt(len(ic) * STEP / HORIZON)) if sd > 0 else None
    passed = mean >= MIN_IC and t_stat is not None and t_stat >= MIN_T and hit >= MIN_HIT and wide > 0
    return Result(f.name, f.grade, "passed" if passed else "failed", len(ic), mean, hit, wide, t_stat)
