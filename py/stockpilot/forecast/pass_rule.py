"""The pass rule for a Factor family (GLOSSARY: Replay; spec #641): a family counts only if, on the Replay's test years, adding it raises the top 25's mean
3-month excess return over the TRI AND that excess is positive in at least half the test years. Otherwise it goes to the shadow rank, its scores kept.

    retest(inputs, levels, candidates) -> [Verdict]       # one per candidate
    judge(inputs, levels, candidate, counting) -> Verdict   # one new family against the ones already counting
    decide(name, with_family, without) -> Verdict         # the rule on two measures

`retest` judges every candidate still counting against the others: the Replay of that set with the family against the same set without it (alone, against
the index), over one tape and one set of replayed days. The failing family with the lowest lift goes to the shadow rank, and the rest are judged again, until
every family left passes, so the answer does not depend on the order the candidates are given and each kept family earns its place beside the others kept.
A dropped family's verdict is the one it was dropped on. The test years are the Replay's own (every year from `first_year` with a complete window): choosing the set on
them is the spec's rule, so the numbers carry that selection and are not an out-of-sample promise. Pure numpy over the tape; `python -m stockpilot.forecast.retest` is the reader."""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from stockpilot.analysis import method
from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR
from stockpilot.replay import TOP, Config, Inputs, Measure, Tape, replay

from . import combine, day_scores
from .families import context_of
from .framework import Family

MIN_POSITIVE = 0.5  # the share of test years the result must be positive in


@dataclass(frozen=True)
class Verdict:
    name: str
    with_excess: float  # mean 3-month excess over the common years, with the family
    without_excess: float
    lift: float  # the first minus the second
    positive_share: float  # share of the common years the excess was positive in, with the family
    passed: bool
    years: tuple[int, ...]  # the test years both were scored in


def decide(name: str, with_family: Measure, without: Measure | None) -> Verdict:
    """The pass rule on the two measures, over the years both have a 3-month excess for. `without` None: nothing else counts, so the alternative is the index (excess 0)."""
    scored = lambda m, y: m.years[y].excess63 if y in m.years else None  # noqa: E731
    years = tuple(sorted(y for y in with_family.years if scored(with_family, y) is not None and (without is None or scored(without, y) is not None)))
    a = np.array([scored(with_family, y) for y in years])
    b = np.zeros(len(years)) if without is None else np.array([scored(without, y) for y in years])
    if not years:
        return Verdict(name, float("nan"), float("nan"), float("nan"), 0.0, False, ())
    share = float((a > 0).mean())
    return Verdict(name, float(a.mean()), float(b.mean()), float(a.mean() - b.mean()), share, bool(a.mean() > b.mean() and share >= MIN_POSITIVE), years)


class _Scores:
    """Each family's score on a replayed day, worked out once however many sets are measured."""

    def __init__(self, tape: Tape, levels: dict[str, dict[str, float]], families: Sequence[Family], results: list[dict], dividends: list[dict], shareholdings: list[dict] | None = None):
        self.tape, self.families = tape, families
        panel = method.Panel(tape.dates, tape.isins, tape.close, tape.value, tape.tri, tape.raw, tape.delivery)
        self._ctx = context_of(levels, panel, tape.sector, np.full(len(tape.dates), np.nan), results, dividends=dividends, shareholdings=shareholdings)
        self._day: dict[int, dict[str, np.ndarray]] = {}

    def of(self, t: int) -> dict[str, np.ndarray]:
        if t not in self._day:
            _, scores = day_scores(self._ctx, t, list(self.tape.sector), self.families)
            self._day[t] = {n: s.astype(np.float32) for n, s in scores.items()}
        return self._day[t]

    def config(self, names: Sequence[str]) -> Config:
        size = len(self.tape.isins)
        return Config("+".join(names), lambda view, train_end: lambda day: combine(self.of(day.t), names, size))


def retest(inputs: Inputs, levels: dict[str, dict[str, float]], candidates: Sequence[Family], first_year: int = 2010, last_year: int | None = None,
           top: int = TOP, floor: float = LIQUIDITY_FLOOR, tape: Tape | None = None) -> list[Verdict]:
    """One verdict per candidate, in order, each against the candidates still counting (see the module)."""
    tape = tape or Tape.build(inputs)
    scores = _Scores(tape, levels, candidates, inputs.filings.get("results", []), inputs.filings.get("dividends", []), inputs.filings.get("shareholding", []))
    measure = lambda names: replay(inputs, scores.config(names), first_year, top, floor=floor, last_year=last_year, tape=tape)  # noqa: E731
    counting = [f.name for f in candidates]
    done: dict[str, Verdict] = {}
    while counting:
        whole = measure(counting)
        verdicts = {n: decide(n, whole, measure([m for m in counting if m != n]) if len(counting) > 1 else None) for n in counting}
        failing = [v for v in verdicts.values() if not v.passed]
        if not failing:
            done.update(verdicts)
            break
        worst = min(failing, key=lambda v: (v.lift if v.lift == v.lift else float("-inf"), v.name))  # a NaN lift (no scored year) drops first
        done[worst.name] = worst
        counting.remove(worst.name)
    return [done[f.name] for f in candidates]


def judge(inputs: Inputs, levels: dict[str, dict[str, float]], candidate: Family, counting: Sequence[Family], first_year: int = 2010, last_year: int | None = None,
          top: int = TOP, floor: float = LIQUIDITY_FLOOR, tape: Tape | None = None) -> Verdict:
    """The pass rule for one family against the families already counting: the Replay of `counting` plus the candidate against `counting` alone (the index
    itself when none count). The counting set is taken as given, so a family whose test years are fewer than the set's (filings from 2021) is judged on
    its own years without re-opening the others' decisions."""
    tape = tape or Tape.build(inputs)
    scores = _Scores(tape, levels, [*counting, candidate], inputs.filings.get("results", []), inputs.filings.get("dividends", []), inputs.filings.get("shareholding", []))
    measure = lambda names: replay(inputs, scores.config(names), first_year, top, floor=floor, last_year=last_year, tape=tape)  # noqa: E731
    base = [f.name for f in counting]
    return decide(candidate.name, measure([*base, candidate.name]), measure(base) if base else None)


def judged_against(candidate: Family, families: Sequence[Family]) -> list[Family]:
    """The families a candidate is judged against: those that count now, and the one it counts only alongside (`Family.alongside`) even when that one does not
    count, so the lift measured is the one it would add beside it."""
    return [f for f in families if f is not candidate and (f.counts or f.name == candidate.alongside)]


def render(verdicts: Sequence[Verdict]) -> str:
    """The verdicts as the comment's table; numbers only."""
    pct = lambda x, sign=True: f"{x * 100:{'+' if sign else ''}.1f}%" if sign else f"{x * 100:.0f}%"  # noqa: E731
    rows = ["| Family | Mean excess 63d with it | Without it | Lift | Positive years | Decision |", "|---|---|---|---|---|---|"]
    rows += [f"| {v.name} | {pct(v.with_excess)} | {pct(v.without_excess)} | {pct(v.lift)} | {pct(v.positive_share, False)} | {'counts' if v.passed else 'shadow rank'} |" for v in verdicts]
    return "\n".join(rows)
