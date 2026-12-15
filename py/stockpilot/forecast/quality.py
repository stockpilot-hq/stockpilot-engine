"""Quality, a Factor family: how good the business behind a stock is, from what it filed.

    quality_of(results_rows, isins, dates) -> Readings        # built once over a panel
    quality_at(quality, t) -> {name: (N,)}                    # each stock's newest readable `roe`, `debt_to_equity`, `eps_stability` on day `t`

- `roe`: the profit of the newest four consecutive quarters (one basis) over the owners' equity of the newest balance sheet at most `BALANCE_AGE` months older
  than the newest quarter (a balance sheet comes in the half-yearly filings). No positive equity, no ROE.
- `debt_to_equity`: the borrowings over the equity of that balance sheet, lower is better. A bank or other financial has no debt rule: `families` leaves it out
  for the Industry Financial Services, and a stock with no borrowings figure goes without it too.
- `eps_stability`: minus the deviation (sample) of the last `HISTORY` year-on-year changes of quarterly EPS over their quarters' mean absolute EPS, at least
  `MIN_CHANGES` changes; a steadier earner scores higher. A mean of zero says nothing.
Accruals (profit against operating cash flow) are not here: the `results` rows hold no cash flow.

The reading belongs to the filed-on day and is read from the next trading day, from quarters filed on or before it (`filed`); it stands for `MAX_AGE` trading
days. All of these numbers are fixed by this definition and were not fitted to any years."""
from __future__ import annotations

from collections.abc import Iterable, Sequence

import numpy as np

from .filed import Readings, balance_sheet, known_at, quarters_of, readings_of, year_of

NAMES = ("roe", "debt_to_equity", "eps_stability")
HISTORY = 8  # year-on-year EPS changes whose deviation is the instability
MIN_CHANGES = 4
BALANCE_AGE = 6  # months a balance sheet may be older than the newest quarter
MAX_AGE = 126  # trading days a reading stands


def _eps_stability(known: dict[int, dict], basis: str) -> float:
    changes = sorted((k, r["eps"] - known[k - 12]["eps"]) for k, r in known.items() if r["basis"] == basis and (b := known.get(k - 12)) and b["basis"] == basis)[-HISTORY:]
    if len(changes) < MIN_CHANGES:
        return np.nan
    scale = float(np.mean([abs(known[k]["eps"]) for k, _ in changes]))
    return -float(np.std([c for _, c in changes], ddof=1)) / scale if scale > 0 else np.nan


def _facts(known: dict[int, dict]) -> dict[str, float]:
    k = max(known)
    sheet = balance_sheet(known, k, BALANCE_AGE)
    borrowings = sheet.get("borrowings_cr") if sheet else None
    return {"roe": year_of(known, k, "profit_cr") / sheet["equity_cr"] if sheet else np.nan,
            "debt_to_equity": borrowings / sheet["equity_cr"] if borrowings is not None else np.nan,
            "eps_stability": _eps_stability(known, known[k]["basis"])}


def quality_of(rows: Iterable[dict], isins: Sequence[str], dates: Sequence[str]) -> Readings:
    """The quality of the stocks in `isins` (the panel's columns) from `results` rows (isin, period_end, basis, eps, profit_cr, equity_cr, borrowings_cr, filed_on)."""
    by_stock = quarters_of(rows)
    events = {}
    for isin in isins:
        quarters = by_stock.get(isin, {})
        events[isin] = [(f, _facts(known)) for f in sorted({str(r["filed_on"]) for r in quarters.values()}) if (known := known_at(quarters, f))]
    return readings_of(events, isins, dates, NAMES)


def quality_at(q: Readings, t: int) -> dict[str, np.ndarray]:
    """Each stock's newest quality numbers readable on or before day `t` and no older than `MAX_AGE` days; NaN where it has none."""
    return q.at(t, MAX_AGE)
