"""The baseline (GLOSSARY: Replay): today's rank measured by the Replay over Real local history, the number every later change is compared with.

    python -m stockpilot.replay.baseline [--folder DIR] [--first-year 2010] [--last-year Y]    # prints the comment's tables

`todays_rank` is the rank Job's method (ADR 0016) as a `Config`: fitted on the days before a test year it runs each Family's past-data test
(`backtest.past_test`, that window only) and keeps the Families that have not failed, then scores every replayed day with their vote.
What the replay cannot give it, it does without, as the Replay's spec settles: the Nifty 50 side is the TRI (the one index source), a sector index
is read where `index_levels` has it (from late 2023) and a stock takes the market as its sector before, institutional flows are left out of the
market mood, and red flags (surveillance, thin trading) are not applied. Pure numpy over the tape; `main` is the only reader.
"""
from __future__ import annotations

import argparse
import sys

import numpy as np

from stockpilot.analysis import method
from stockpilot.forecast import family_test as backtest
from stockpilot.forecast.families import FAMILIES, context_of, inputs_for, score_stocks, sector_levels
from stockpilot.platform.publish import ModelReader
from stockpilot.platform.real_history import DEFAULT_FOLDER, HistoryMissing, RealHistory

from . import Config, Measure, Scorer, Tape, View, replay
from .inputs import load_inputs


def todays_rank(levels: dict[str, dict[str, float]]) -> Config:
    """Today's rank as a configuration. `levels` are the sector indices' closes by day (`sector_levels`)."""

    def context(tape: Tape, last: int):
        panel = method.Panel(tape.dates[: last + 1], tape.isins, tape.close[: last + 1], tape.value[: last + 1], tape.tri[: last + 1])
        return context_of(levels, panel, tape.sector, np.full(last + 1, np.nan))

    def fit(view: View, train_end: int) -> Scorer:
        counting = [f for f, r in zip(FAMILIES, backtest.past_test(context(view.tape, train_end), FAMILIES, list(view.sector))) if backtest.counted(r)]
        whole = context(view.tape, len(view.tape.dates) - 1)  # a day's inputs read only the days up to it

        def score(day: View) -> np.ndarray:
            inputs = inputs_for(whole, day.t) if counting else None
            return score_stocks(inputs, list(day.sector), counting) if inputs else np.full(len(day.isins), np.nan)

        return score

    return Config("today's rank", fit)


def pct(x: float | None, sign: bool = True, dp: int = 1) -> str:
    """A fraction as a percent for the reports: `n/a` for none; `sign` shows +; `dp` decimals."""
    return "n/a" if x is None else f"{x * 100:{'+' if sign else ''}.{dp}f}%"


def render(m: Measure) -> str:
    """The measure by year as Markdown: the main table, then the reliability bins (hit share, mean 63-day excess) by year; numbers only."""
    rows = ["| Year | Days | Excess 63d | Excess 21d | Hit 63d | Hit 21d | Rank IC | Turnover | Unclassified |", "|---|---|---|---|---|---|---|---|---|"]
    for y, v in sorted(m.years.items()):
        ic = "n/a" if v.ic63 is None else f"{v.ic63:+.3f}"
        rows.append(f"| {y} | {v.days} | {pct(v.excess63)} | {pct(v.excess21)} | {pct(v.hit63, False, 0)} | {pct(v.hit21, False, 0)} | {ic} | {pct(v.turnover, False, 0)} | {pct(v.unclassified, False, 0)} |")
    head = "| Year | " + " | ".join(f"Bin {i}" for i in range(1, 11)) + " |\n|---|" + "---|" * 10
    hit = [head] + [f"| {y} | " + " | ".join("n/a" if b.hit_share is None else pct(b.hit_share, False, 0) for b in v.bins) + " |" for y, v in sorted(m.years.items())]
    exc = [head] + [f"| {y} | " + " | ".join(pct(b.mean_excess) for b in v.bins) + " |" for y, v in sorted(m.years.items())]
    mean63, mean21, pos = m.mean_excess(63), m.mean_excess(21), m.positive_years(63)
    summary = f"Mean excess over the years: {pct(mean63)} at 63 days, {pct(mean21)} at 21 days; the 63-day excess is positive in {pct(pos, False, 0)} of the years."
    return "\n".join([*rows, "", summary, "", "Reliability bins, the score's percentile in tenths (Bin 1 lowest), share of picks beating the TRI at 63 days:", "", *hit,
                      "", "Reliability bins, mean 63-day excess return over the TRI:", "", *exc])


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Measure today's rank with the Replay over Real local history")
    ap.add_argument("--folder", default=str(DEFAULT_FOLDER), help="the local release folder (python -m stockpilot.platform.real_history fills it)")
    ap.add_argument("--first-year", type=int, default=2010)
    ap.add_argument("--last-year", type=int)
    a = ap.parse_args(argv)
    history = RealHistory(a.folder)
    try:
        history.store()
    except HistoryMissing as e:
        print(f"STOP {e}", file=sys.stderr)
        return 1
    inputs = load_inputs(history)
    industry = [r["industry"] or "" for r in ModelReader(history.store()).rows("master", ["industry"])]
    measure = replay(inputs, todays_rank(sector_levels(ModelReader(history.store()), industry)), first_year=a.first_year, last_year=a.last_year)
    print(render(measure))
    return 0


if __name__ == "__main__":
    sys.exit(main())
