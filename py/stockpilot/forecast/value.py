"""Value, a Factor family used only alongside quality (`Family.alongside`): how cheap a stock is for what it earns, sells, owns and pays.

    values_of(results_rows, dividends, isins, dates, raw, close) -> Values     # built once over a panel
    value_at(values, t, close) -> {name: (N,)}                                 # each stock's `earnings_yield`, `book_yield`, `sales_yield`, `dividend_yield` on day `t`

Each yield is a per-share figure over the price, both on one share count, so a split or bonus after a filing never moves it:
- `earnings_yield`: the basic EPS of the newest four consecutive quarters (one basis) over the price.
- `book_yield`: the owners' equity of the newest balance sheet (as `quality`'s) per share over the price; the shares are the paid-up capital over the face value.
- `sales_yield`: the revenue of those four quarters per share over the price.
- `dividend_yield`: each cash dividend of the last `DIVIDEND_DAYS` trading days over the unadjusted close of its ex-day, added up; a stock that paid none has none
  (the family goes without it for that stock).
The per-share figures belong to the filed-on day and are priced from the first close at or after the day they are readable (the next trading day), taken
unadjusted: the price on that share count is then the adjusted close times that day's unadjusted-over-adjusted ratio. They stand for `MAX_AGE` trading days
(`filed`). Cash flow is not here: the `results` rows hold none. All of these numbers are fixed by this definition and were not fitted to any years."""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import numpy as np

from .filed import Readings, balance_sheet, known_at, quarters_of, read_from, readings_of, year_of
from .quality import BALANCE_AGE

NAMES = ("earnings_yield", "book_yield", "sales_yield", "dividend_yield")
MAX_AGE = 126  # trading days a filing's per-share figures stand
DIVIDEND_DAYS = 252  # trading days of dividends added up


@dataclass(frozen=True)
class Values:
    """The per-share figures of the filings (each over the adjusted close it stands for) and, per panel column, each dividend's ex-day and its yield then."""

    filed: Readings
    ex_day: list[np.ndarray]
    paid: list[np.ndarray]


def _per_share(row: dict | None, amount: float) -> float:
    """`amount` (rupees crore) per share of `row`'s share count: the paid-up capital over the face value."""
    if row is None or not row.get("paid_up_cr") or row["paid_up_cr"] <= 0 or not row.get("face_value") or row["face_value"] <= 0:
        return np.nan
    return amount * row["face_value"] / row["paid_up_cr"]


def _facts(known: dict[int, dict]) -> dict[str, float]:
    """Per share, on the newest quarter's share count (the balance sheet's own for the book): the year's EPS, book value and sales."""
    k = max(known)
    sheet = balance_sheet(known, k, BALANCE_AGE)
    return {"earnings_yield": year_of(known, k, "eps"), "book_yield": _per_share(sheet, sheet["equity_cr"]) if sheet else np.nan,
            "sales_yield": _per_share(known[k], year_of(known, k, "revenue_cr"))}


def values_of(rows: Iterable[dict], dividends: Iterable[dict], isins: Sequence[str], dates: Sequence[str], raw: np.ndarray, close: np.ndarray) -> Values:
    """The values of the stocks in `isins` (the panel's columns) from `results` rows (isin, period_end, basis, eps, revenue_cr, equity_cr, paid_up_cr, face_value,
    filed_on), `dividends` rows (isin, ex_date, amount), the unadjusted closes `raw` and the split-adjusted `close` (days x stocks)."""
    days = np.array(dates)
    by_stock, paid = quarters_of(rows), {}
    for d in dividends:
        paid.setdefault(d["isin"], []).append(d)
    events, ex_day, cash = {}, [], []
    for j, isin in enumerate(isins):
        priced = np.flatnonzero(np.isfinite(close[:, j]) & np.isfinite(raw[:, j]) & (raw[:, j] > 0))

        def first_priced(at: np.ndarray) -> np.ndarray:  # the first day with both closes on or after each day; len(dates) when none
            k = np.searchsorted(priced, at, side="left")
            return np.where(k < len(priced), priced[np.minimum(k, len(priced) - 1)] if len(priced) else len(dates), len(dates))

        quarters = by_stock.get(isin, {})
        filed = sorted({str(r["filed_on"]) for r in quarters.values()})
        day = first_priced(read_from(dates, filed))
        events[isin] = []
        for f, d in zip(filed, day):
            if d < len(dates):
                scale = raw[d, j] / close[d, j]  # the unadjusted close over the adjusted: one share of the filing's count costs `scale` adjusted closes
                events[isin].append((f, {n: v / scale for n, v in _facts(known_at(quarters, f)).items()}))
        mine = sorted(paid.get(isin, []), key=lambda d: str(d["ex_date"]))
        at = first_priced(np.searchsorted(days, np.array([str(d["ex_date"]) for d in mine], dtype=days.dtype), side="left")) if mine else np.zeros(0, int)
        keep = (at < len(dates)) & np.array([d["amount"] is not None and d["amount"] > 0 for d in mine], dtype=bool)
        at = at[keep]
        ex_day.append(at)
        cash.append(np.array([d["amount"] for d, k in zip(mine, keep) if k]) / raw[at, j] if len(at) else np.zeros(0))
    return Values(readings_of(events, isins, dates, NAMES[:3]), ex_day, cash)


def value_at(v: Values, t: int, close: np.ndarray) -> dict[str, np.ndarray]:
    """Each stock's yields on day `t`: the filings' per-share figures over the adjusted `close` of the day (the stock's, NaN where it did not trade)."""
    got = v.filed.at(t, MAX_AGE)
    with np.errstate(invalid="ignore", divide="ignore"):
        out = {n: np.where(close > 0, x / close, np.nan) for n, x in got.items()}
    yearly = np.full(len(close), np.nan)
    for j, (at, c) in enumerate(zip(v.ex_day, v.paid)):
        lo, hi = np.searchsorted(at, t - DIVIDEND_DAYS, side="right"), np.searchsorted(at, t, side="right")
        if hi > lo:
            yearly[j] = c[lo:hi].sum()
    out["dividend_yield"] = np.where(np.isfinite(close), yearly, np.nan)
    return out
