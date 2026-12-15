"""Earnings surprise, a Factor family (SUE): how far a quarter's earnings per share beat the same quarter a year before, against how much that change has
varied.

    surprises_of(results_rows, isins, dates) -> Readings     # built once over a panel
    surprise_at(surprises, t) -> (N,)                         # each stock's newest readable surprise on day `t`

A quarter's surprise is its basic EPS minus the same quarter's a year earlier, over the deviation (sample, n-1) of the stock's last `HISTORY` such changes
before it. It needs `MIN_CHANGES` of them, and a deviation of zero says nothing. A quarter is one row of `results`, consolidated over standalone, then the
first filed; both quarters of a change are on the same basis. The surprise belongs to its filed-on day and is read from the next trading day on, because the
filing's hour is not held; it uses only quarters filed on or before that day, so a later filing or restatement never reaches back. The newest readable one
stands for `MAX_AGE` trading days (two quarters). All of these numbers are fixed by this definition and were not fitted to any years."""
from __future__ import annotations

from collections.abc import Iterable, Sequence

import numpy as np

from .filed import Readings, quarters_of, readings_of

HISTORY = 8  # past year-on-year changes whose deviation scales a surprise
MIN_CHANGES = 4  # fewer than this and the deviation is not known
MAX_AGE = 126  # trading days a readable surprise stands


def _events(quarters: dict[int, dict]) -> list[tuple[str, float]]:
    """One stock's surprises as (filed-on day, value), the day ascending."""
    change: dict[int, float] = {}
    for k, r in quarters.items():
        base = quarters.get(k - 12)
        if base and base["basis"] == r["basis"] and str(base["filed_on"]) <= str(r["filed_on"]):
            change[k] = r["eps"] - base["eps"]
    out = []
    for k in sorted(change):
        known = [change[j] for j in sorted(change) if j < k and str(quarters[j]["filed_on"]) <= str(quarters[k]["filed_on"])][-HISTORY:]
        if len(known) >= MIN_CHANGES and (sd := float(np.std(known, ddof=1))) > 0:
            out.append((str(quarters[k]["filed_on"]), change[k] / sd))
    return sorted(out)


def surprises_of(rows: Iterable[dict], isins: Sequence[str], dates: Sequence[str]) -> Readings:
    """The surprises of the stocks in `isins` (the panel's columns) from `results` rows (isin, period_end, basis, eps, filed_on), each read from the first
    trading day after its filed-on day; one filed after the last day is never read."""
    by_stock = quarters_of(rows)
    return readings_of({isin: [(d, {"surprise": v}) for d, v in _events(by_stock.get(isin, {}))] for isin in isins}, isins, dates, ["surprise"])


def surprise_at(s: Readings, t: int) -> np.ndarray:
    """Each stock's newest surprise readable on or before day `t` and no older than `MAX_AGE` days; NaN where it has none."""
    return s.at(t, MAX_AGE)["surprise"]
