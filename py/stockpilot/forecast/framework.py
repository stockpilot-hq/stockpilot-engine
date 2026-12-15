"""The method framework of ADR 0016. A Method turns the day's numbers into one score a stock; a Family is a group of related
Methods. Each score is made a percentile inside the stock's own sector (a sector too small to rank inside is ranked against
every stock), Methods in a Family weigh the same, and Families vote equally. A stock any Method cannot score is not scored.
Pure numpy: no source, no clock."""
from collections.abc import Callable, Sequence
from dataclasses import dataclass

import numpy as np

from stockpilot.analysis.method import rank01

MIN_SECTOR = 10  # a sector with fewer scored stocks than this says too little: its stocks are ranked against every stock


@dataclass(frozen=True)
class Method:
    name: str
    score: Callable[[dict[str, np.ndarray]], np.ndarray]  # the day's inputs -> a score a stock, higher is better; NaN when it cannot say
    across: bool = False  # the score is a fact about a whole sector or the market: rank it against every stock, not inside the sector
    skippable: bool = False  # a stock it cannot score is scored on the Family's other Methods: the rule does not apply to it (a bank has no debt rule)


@dataclass(frozen=True)
class Family:
    name: str
    methods: tuple[Method, ...]
    grade: str = "A"  # the evidence grade of ADR 0016 (docs/research/signals.md): "A" replicated, "B" published and plausible; "" none
    counts: bool = True  # the Replay's pass-rule decision (`pass_rule`): False sends the Family to the shadow rank, its scores kept
    alongside: str = ""  # the Family it counts only beside: while that one does not count, this one does not either (value beside quality)
    shadow_only: bool = False  # scored and kept in the shadow rank but never counted, whatever a past-data test says: weak evidence, no pass rule to run (`standing` leaves it out)


def rank_across(x: np.ndarray) -> np.ndarray:
    """Each stock's percentile among every scored stock, a tie sharing the average of its places; NaN where it has no score."""
    out = np.full(x.shape, np.nan)
    ok = np.isfinite(x)
    n = int(ok.sum())
    if n:
        _, inverse, counts = np.unique(x[ok], return_inverse=True, return_counts=True)
        first = np.cumsum(counts) - counts
        out[ok] = (first + (counts - 1) / 2)[inverse] / (n - 1) if n > 1 else 0.5
    return out


def rank_in_sector(x: np.ndarray, sector: list[str], min_size: int = MIN_SECTOR) -> np.ndarray:
    """Each stock's percentile (0 worst, 1 best) among the scored stocks of its sector; NaN where it has no score."""
    out = rank01(x)  # against every stock: the answer for a stock with no sector or in a small one
    labels = np.asarray(sector, dtype=object)
    for name in {s for s in sector if s}:
        idx = np.flatnonzero((labels == name) & np.isfinite(x))
        if len(idx) >= min_size:
            out[idx] = rank01(x[idx])
    return out


def standing(families: Sequence[Family], counting: Sequence[str]) -> tuple[str, ...]:
    """`counting` less the shadow-only Families and the Families that count only alongside one that is not in it."""
    need = {f.name: f.alongside for f in families}
    never = {f.name for f in families if f.shadow_only}
    return tuple(n for n in counting if n not in never and (not need.get(n) or need[n] in counting))


def family_score(family: Family, inputs: dict[str, np.ndarray], sector: list[str], min_size: int = MIN_SECTOR) -> np.ndarray:
    """The mean of the Family's Methods' sector percentiles; NaN where any Method gave none, except a skippable Method, which a stock it cannot score goes without."""
    parts = np.array([rank_across(m.score(inputs)) if m.across else rank_in_sector(m.score(inputs), sector, min_size) for m in family.methods])
    missing = np.isnan(parts)
    kept = (~missing).sum(axis=0)
    needed = np.array([not m.skippable for m in family.methods])[:, None]
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(missing, 0.0, parts).sum(axis=0) / kept
    return np.where((missing & needed).any(axis=0) | (kept == 0), np.nan, mean)


def vote(scores: list[np.ndarray]) -> np.ndarray:
    """Families vote equally: the mean of their scores; NaN where any Family gave none. A Family that scores no stock today (its data is
    not there yet) abstains rather than leaving every stock unscored."""
    speaking = [s for s in scores if np.isfinite(s).any()]
    return np.mean(speaking, axis=0) if speaking else np.full(scores[0].shape, np.nan)


def ranks_of(score: np.ndarray, symbols: list[str]) -> np.ndarray:
    """1 for the best score, 2 for the next; 0 for a stock with no score. A tie goes to the earlier symbol."""
    out = np.zeros(len(score), dtype=int)
    idx = [i for i in range(len(score)) if np.isfinite(score[i])]
    idx.sort(key=lambda i: (-score[i], symbols[i]))
    out[idx] = np.arange(1, len(idx) + 1)
    return out
