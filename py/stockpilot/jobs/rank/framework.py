"""The method framework of ADR 0016. A Method turns the day's numbers into one score a stock; a Family is a group of related
Methods. Each score is made a percentile inside the stock's own sector (a sector too small to rank inside is ranked against
every stock), Methods in a Family weigh the same, and Families vote equally. A stock any Method cannot score is not scored.
Pure numpy: no source, no clock."""
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from stockpilot.jobs.stock_call.method import rank01

MIN_SECTOR = 10  # a sector with fewer scored stocks than this says too little: its stocks are ranked against every stock


@dataclass(frozen=True)
class Method:
    name: str
    score: Callable[[dict[str, np.ndarray]], np.ndarray]  # the day's inputs -> a score a stock, higher is better; NaN when it cannot say


@dataclass(frozen=True)
class Family:
    name: str
    methods: tuple[Method, ...]


def rank_in_sector(x: np.ndarray, sector: list[str], min_size: int = MIN_SECTOR) -> np.ndarray:
    """Each stock's percentile (0 worst, 1 best) among the scored stocks of its sector; NaN where it has no score."""
    out = rank01(x)  # against every stock: the answer for a stock with no sector or in a small one
    labels = np.asarray(sector, dtype=object)
    for name in {s for s in sector if s}:
        idx = np.flatnonzero((labels == name) & np.isfinite(x))
        if len(idx) >= min_size:
            out[idx] = rank01(x[idx])
    return out


def family_score(family: Family, inputs: dict[str, np.ndarray], sector: list[str], min_size: int = MIN_SECTOR) -> np.ndarray:
    """The mean of the Family's Methods' sector percentiles; NaN where any Method gave none."""
    return np.mean([rank_in_sector(m.score(inputs), sector, min_size) for m in family.methods], axis=0)


def vote(scores: list[np.ndarray]) -> np.ndarray:
    """Families vote equally: the mean of their scores; NaN where any Family gave none."""
    return np.mean(scores, axis=0)


def ranks_of(score: np.ndarray, symbols: list[str]) -> np.ndarray:
    """1 for the best score, 2 for the next; 0 for a stock with no score. A tie goes to the earlier symbol."""
    out = np.zeros(len(score), dtype=int)
    idx = [i for i in range(len(score)) if np.isfinite(score[i])]
    idx.sort(key=lambda i: (-score[i], symbols[i]))
    out[idx] = np.arange(1, len(idx) + 1)
    return out
