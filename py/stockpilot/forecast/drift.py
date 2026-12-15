"""Earnings drift, a Factor family: how the market took a stock's last results, from the day the exchange had them and the prices alone.

    filed_days(results_rows) -> {isin: [filed-on day]}
    reactions_of(filed, isins, dates, close, bench) -> Reactions      # built once over a panel
    drift_at(reactions, t) -> (N,)                                    # each stock's newest finished reaction on day `t`

A filing's reaction is the stock's move minus the index's over the three trading days from the filing day (`REACTION_DAYS`), measured from the close before
it: the filing's hour of day is not held, so the window covers a filing in market hours and one after the close alike. It is finished on its third day and
only then readable: a day's drift sees no filing after it and no reaction still running. The newest finished reaction stands for `MAX_AGE` trading days
(two quarters, so a company filing late in one quarter is still read); an older one is stale and the stock has no drift. Both numbers are fixed by this
definition and were not fitted to any years. Dates are the filed-on day of the results row, never `known_from`, which is the day the engine read it."""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

REACTION_DAYS = 3
MAX_AGE = 126  # trading days a finished reaction is read for


@dataclass(frozen=True)
class Reactions:
    """Per panel column: the day each of its stock's reactions is finished on (ascending) and the abnormal return it showed."""

    finished_on: list[np.ndarray]
    abnormal: list[np.ndarray]


def filed_days(rows: Iterable[dict]) -> dict[str, list[str]]:
    """The days each stock filed results on, from `results` rows (isin, filed_on): each day once, oldest first."""
    out: dict[str, set[str]] = {}
    for r in rows:
        if r.get("filed_on"):
            out.setdefault(r["isin"], set()).add(str(r["filed_on"]))
    return {k: sorted(v) for k, v in out.items()}


def reactions_of(filed: Mapping[str, Sequence[str]], isins: Sequence[str], dates: Sequence[str], close: np.ndarray, bench: np.ndarray) -> Reactions:
    """The reactions of every filing of the stocks in `isins` (the panel's columns). A filing on a day off reacts from the next trading day; one with no
    close before it, none three days on, or no close for the stock on either side, shows no reaction."""
    days = np.array(dates)
    last = len(dates) - 1
    finished, abnormal = [], []
    for j, isin in enumerate(isins):
        first = np.searchsorted(days, np.array(filed.get(isin, []), dtype=days.dtype), side="left")  # the first trading day on or after each filing
        first = first[(first >= 1) & (first + REACTION_DAYS - 1 <= last)]
        end = first + REACTION_DAYS - 1
        with np.errstate(invalid="ignore", divide="ignore"):
            move = (close[end, j] / close[first - 1, j] - 1) - (bench[end] / bench[first - 1] - 1)
        ok = np.isfinite(move)
        order = np.argsort(end[ok], kind="stable")
        finished.append(end[ok][order])
        abnormal.append(move[ok][order])
    return Reactions(finished, abnormal)


def drift_at(reactions: Reactions, t: int) -> np.ndarray:
    """Each stock's newest reaction finished on or before day `t` and no older than `MAX_AGE` days; NaN where it has none."""
    out = np.full(len(reactions.finished_on), np.nan)
    for j, (done, move) in enumerate(zip(reactions.finished_on, reactions.abnormal)):
        k = int(np.searchsorted(done, t, side="right")) - 1
        if k >= 0 and t - done[k] <= MAX_AGE:
            out[j] = move[k]
    return out
