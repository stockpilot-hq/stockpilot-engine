"""Earnings surprise, a Factor family (SUE): how far a quarter's earnings per share beat the same quarter a year before, against how much that change has
varied.

    surprises_of(results_rows, isins, dates) -> Surprises     # built once over a panel
    surprise_at(surprises, t) -> (N,)                         # each stock's newest readable surprise on day `t`

A quarter's surprise is its basic EPS minus the same quarter's a year earlier, over the deviation (sample, n-1) of the stock's last `HISTORY` such changes
before it. It needs `MIN_CHANGES` of them, and a deviation of zero says nothing. A quarter is one row of `results`, consolidated over standalone, then the
first filed; both quarters of a change are on the same basis. The surprise belongs to its filed-on day and is read from the next trading day on, because the
filing's hour is not held; it uses only quarters filed on or before that day, so a later filing or restatement never reaches back. The newest readable one
stands for `MAX_AGE` trading days (two quarters). All of these numbers are fixed by this definition and were not fitted to any years."""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import numpy as np

HISTORY = 8  # past year-on-year changes whose deviation scales a surprise
MIN_CHANGES = 4  # fewer than this and the deviation is not known
MAX_AGE = 126  # trading days a readable surprise stands


@dataclass(frozen=True)
class Surprises:
    """Per panel column: the first day each of its stock's surprises is readable on (ascending) and its value."""

    readable_from: list[np.ndarray]
    value: list[np.ndarray]


def _month(d) -> int:
    return d.year * 12 + d.month


def _quarters(rows: Iterable[dict]) -> dict[str, dict[int, dict]]:
    """Per stock, per quarter (by its end month), the one row read: consolidated over standalone, then the first filed."""
    best: dict[str, dict[int, dict]] = {}
    for r in rows:
        if r.get("eps") is None or not r.get("filed_on"):
            continue
        mine = best.setdefault(r["isin"], {})
        k = _month(r["period_end"])
        if k not in mine or (r["basis"] != "consolidated", str(r["filed_on"])) < (mine[k]["basis"] != "consolidated", str(mine[k]["filed_on"])):
            mine[k] = r
    return best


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


def surprises_of(rows: Iterable[dict], isins: Sequence[str], dates: Sequence[str]) -> Surprises:
    """The surprises of the stocks in `isins` (the panel's columns) from `results` rows (isin, period_end, basis, eps, filed_on), each read from the first
    trading day after its filed-on day; one filed after the last day is never read."""
    days = np.array(dates)
    by_stock = _quarters(rows)
    readable, value = [], []
    for isin in isins:
        events = _events(by_stock.get(isin, {}))
        at = np.searchsorted(days, np.array([d for d, _ in events], dtype=days.dtype), side="right")
        v = np.array([x for _, x in events])
        ok = at < len(days)
        readable.append(at[ok])
        value.append(v[ok])
    return Surprises(readable, value)


def surprise_at(s: Surprises, t: int) -> np.ndarray:
    """Each stock's newest surprise readable on or before day `t` and no older than `MAX_AGE` days; NaN where it has none."""
    out = np.full(len(s.readable_from), np.nan)
    for j, (at, v) in enumerate(zip(s.readable_from, s.value)):
        k = int(np.searchsorted(at, t, side="right")) - 1
        if k >= 0 and t - at[k] <= MAX_AGE:
            out[j] = v[k]
    return out
