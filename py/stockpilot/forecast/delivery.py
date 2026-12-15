"""Delivery %, a shadow-only Factor family: the share of a stock's traded volume taken for delivery, from the exchange's daily file.

    delivery_at(delivery, t) -> (N,)        # the mean of the last `DAYS` days' share on day `t`; NaN under `MIN_DAYS` of them

`delivery` is the panel's (T, N) matrix of the daily share in percent, NaN where the file gave none; None (no delivery column read) says nothing.
The one study found has no predictive power (docs/research/forecast-factors-india.md), so the family never counts."""
from __future__ import annotations

import numpy as np

DAYS, MIN_DAYS = 20, 10


def delivery_at(delivery: np.ndarray | None, t: int, n: int | None = None) -> np.ndarray:
    if delivery is None:
        return np.full(n or 0, np.nan)
    span = delivery[max(t - DAYS + 1, 0) : t + 1]
    seen = np.isfinite(span).sum(axis=0)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(seen >= MIN_DAYS, np.nansum(span, axis=0) / np.maximum(seen, 1), np.nan)
