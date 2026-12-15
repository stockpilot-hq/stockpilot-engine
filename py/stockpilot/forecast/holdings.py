"""Promoter holding change, a shadow-only Factor family: how far the promoters' share moved on the quarter before, from the quarterly shareholding filings.

    promoter_change_of(rows, isins, dates) -> Readings          # built once over a panel
    promoter_change_at(readings, t) -> {"promoter_change": (N,)}  # each stock's newest readable change on day `t`

`rows` are the `shareholding` rows (isin, period_end, promoter_pct, filed_on). A filing's change is its quarter's promoter percent less the quarter three
months before's, both filed by then; a stock missing that quarter has no change. It belongs to the filed-on day and is read from the next trading day
(`filed`); it stands for `MAX_AGE` trading days. A filing with no filed-on day is not read. Promoter pledge is not here: it caps a rank (`flags`).
Evidence is weak at a 3-month horizon (docs/research/forecast-factors-india.md), so the family never counts."""
from __future__ import annotations

from collections.abc import Iterable, Sequence

import numpy as np

from .filed import Readings, month_of, readings_of

NAMES = ("promoter_change",)
MAX_AGE = 126  # trading days a reading stands


def promoter_change_of(rows: Iterable[dict], isins: Sequence[str], dates: Sequence[str]) -> Readings:
    by_stock: dict[str, dict[int, dict]] = {}
    for r in rows:
        if r.get("filed_on") is None or r.get("promoter_pct") is None:
            continue
        mine = by_stock.setdefault(r["isin"], {})
        k = month_of(r["period_end"])
        if k not in mine or str(r["filed_on"]) < str(mine[k]["filed_on"]):  # the first filing of a quarter
            mine[k] = r
    events = {}
    for isin in isins:
        quarters = by_stock.get(isin, {})
        out = []
        for k, r in quarters.items():
            before = quarters.get(k - 3)
            if before is not None and str(before["filed_on"]) <= str(r["filed_on"]):
                out.append((str(r["filed_on"]), {"promoter_change": r["promoter_pct"] - before["promoter_pct"]}))
        events[isin] = out
    return readings_of(events, isins, dates, NAMES)


def promoter_change_at(readings: Readings, t: int) -> dict[str, np.ndarray]:
    return readings.at(t, MAX_AGE)
