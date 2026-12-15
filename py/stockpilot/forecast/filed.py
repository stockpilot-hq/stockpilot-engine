"""What the exchange filings said, read as of a day: the one row per quarter the filings families share, and the readings built from them.

    quarters_of(rows) -> {isin: {quarter: row}}                          # the row read for each quarter (consolidated over standalone, then the first filed)
    readings_of(events, isins, dates) -> Readings                        # events: {isin: [(filed-on day, {name: value})]}
    readings.at(t, max_age) -> {name: (N,)}                              # each stock's newest reading readable on day `t`

A reading belongs to its filed-on day and is readable from the next trading day, because the filing's hour is not held; one filed after the last day is
never read. The newest readable one stands for `max_age` trading days, then the stock has none. Dates are the results row's filed-on day, never `known_from`."""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

MAX_AGE = 126  # trading days a filing's reading stands (two quarters), whichever family reads it
HISTORY = 8  # past year-on-year EPS changes the EPS families (surprise, quality) look at
MIN_CHANGES = 4  # fewer than this and their deviation is not known


def month_of(d) -> int:
    """A date's month as a count, so a quarter a year before is 12 less and the one before it 3 less."""
    return d.year * 12 + d.month


def quarters_of(rows: Iterable[dict]) -> dict[str, dict[int, dict]]:
    """Per stock, per quarter (by its end month, `month_of`), the one `results` row read: consolidated over standalone, then the first filed. A row with no
    basic EPS or no filed-on day is not a quarter."""
    best: dict[str, dict[int, dict]] = {}
    for r in rows:
        if r.get("eps") is None or not r.get("filed_on"):
            continue
        mine = best.setdefault(r["isin"], {})
        k = month_of(r["period_end"])
        if k not in mine or (r["basis"] != "consolidated", str(r["filed_on"])) < (mine[k]["basis"] != "consolidated", str(mine[k]["filed_on"])):
            mine[k] = r
    return best


def eps_change(quarters: Mapping[int, dict], k: int) -> float | None:
    """Quarter `k`'s basic EPS minus the same quarter's a year before, both on one basis; None when either quarter is missing or the year-old one is on another basis."""
    now, then = quarters.get(k), quarters.get(k - 12)
    return now["eps"] - then["eps"] if now and then and then["basis"] == now["basis"] else None


def known_at(quarters: Mapping[int, dict], filed: str) -> dict[int, dict]:
    """The quarters whose row was filed on or before the day `filed`."""
    return {k: r for k, r in quarters.items() if str(r["filed_on"]) <= filed}


def read_from(dates: Sequence[str], filed: Sequence[str]) -> np.ndarray:
    """The index of the first trading day each filed-on day is readable on (the next one); `len(dates)` for a day after the last."""
    days = np.array(dates)
    return np.searchsorted(days, np.array(list(filed), dtype=days.dtype), side="right")


@dataclass(frozen=True)
class Readings:
    """Per panel column: the first day each of its stock's readings is readable on (ascending) and its numbers by name."""

    readable_from: list[np.ndarray]
    values: dict[str, list[np.ndarray]]

    def at(self, t: int, max_age: int) -> dict[str, np.ndarray]:
        """Each stock's newest reading readable on or before day `t` and no older than `max_age` days; NaN where it has none."""
        out = {n: np.full(len(self.readable_from), np.nan) for n in self.values}
        for j, at in enumerate(self.readable_from):
            k = int(np.searchsorted(at, t, side="right")) - 1
            if k >= 0 and t - at[k] <= max_age:
                for n, v in self.values.items():
                    out[n][j] = v[j][k]
        return out


def readings_of(events: Mapping[str, Sequence[tuple[str, Mapping[str, float]]]], isins: Sequence[str], dates: Sequence[str], names: Sequence[str]) -> Readings:
    """The readings of the stocks in `isins` (the panel's columns) from their events, each a filed-on day and its numbers; a number an event lacks is NaN."""
    readable, values = [], {n: [] for n in names}
    for isin in isins:
        mine = sorted(events.get(isin, []), key=lambda e: e[0])
        at = read_from(dates, [d for d, _ in mine])
        ok = at < len(dates)
        readable.append(at[ok])
        for n in names:
            values[n].append(np.array([v.get(n, np.nan) for _, v in mine])[ok] if mine else np.zeros(0))
    return Readings(readable, values)


MIN_QUARTERS = 3  # of the year's four quarters a year's figure needs: the exchange's files have holes, and one is made up for


def year_of(known: Mapping[int, dict], k: int, field: str) -> float:
    """The `field` over the year ending at quarter `k`: the sum of the quarters among the four consecutive ones ending at `k` that are on its basis and hold the
    field, scaled up to four; NaN when fewer than `MIN_QUARTERS` do."""
    rows = [known.get(k - 3 * i) for i in range(4)]
    have = [r[field] for r in rows if r and r["basis"] == known[k]["basis"] and r.get(field) is not None]
    return float(sum(have)) * 4 / len(have) if len(have) >= MIN_QUARTERS and rows[0] and rows[0].get(field) is not None else float("nan")


def balance_sheet(known: Mapping[int, dict], k: int, age: int) -> dict | None:
    """The newest quarter's row on `k`'s basis that holds positive owners' equity and is at most `age` months older than quarter `k` (the half-yearly filings
    carry the balance sheet); None when there is none."""
    sheets = [j for j, r in known.items() if k - age <= j <= k and r["basis"] == known[k]["basis"] and r.get("equity_cr") is not None and r["equity_cr"] > 0]
    return known[max(sheets)] if sheets else None
