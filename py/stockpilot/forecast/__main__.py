"""The Forecast's replay result beside today's rank, on Real local history (GLOSSARY: Replay):

    python -m stockpilot.forecast [--folder DIR] [--first-year 2010] [--last-year Y] [--since 2000-01-01]    # prints the comment's tables


Both are measured over one tape, so the days, the universe and the index side are the same. `--since` is the first priced day read: the Forecast counts a
family only after its past-data test passed, which needs about five years of prices before the first test year, so prices are read from 2000 (the baseline of #674 read from 2008; with 2005 no family had passed by 2010, 2011 and 2013 and the Forecast gave no score in those years). Both sides read the same tape.
Numbers only; `main` is the only reader of the folder.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np

from stockpilot.analysis import calls
from stockpilot.forecast.families import sector_levels
from stockpilot.platform.publish import ModelReader
from stockpilot.platform.real_history import DEFAULT_FOLDER, HistoryMissing, RealHistory
from stockpilot.replay import Measure, Tape, replay
from stockpilot.replay.baseline import _pct, render, todays_rank
from stockpilot.replay.inputs import load_inputs

from . import challenger
from .challenger import Decision, LightGbmWalkForward
from .fit import save
from .walk_forward import WalkForward


def render_reliability(table) -> str:
    rows = ["| Bin | Cases | Chance told | Beat the TRI | Verdict |", "|---|---|---|---|---|"]
    rows += [f"| {b.bin} | {b.n} | {_pct(b.predicted, False, 0)} | {_pct(b.observed, False, 0)} | {calls.verdict(b.predicted)} |" for b in table]
    return "\n".join(rows)


def render_counted(counted: dict[int, tuple[str, ...]]) -> str:
    return "\n".join(["| Year | Counting families |", "|---|---|", *(f"| {y} | {', '.join(c) or 'none'} |" for y, c in sorted(counted.items()))])


def same_years(base: Measure, forecast: Measure) -> str:
    """The main measure over the years both have a score for (the Forecast has none in a year no family counts), and the years it has none."""
    both = sorted(set(base.years) & set(forecast.years))
    mean = lambda m, h: float(np.mean([getattr(m.years[y], f"excess{h}") for y in both]))  # noqa: E731
    pos = lambda m: sum(m.years[y].excess63 > 0 for y in both) / len(both)  # noqa: E731
    missing = ", ".join(str(y) for y in sorted(set(base.years) - set(forecast.years))) or "none"
    return (f"Over the {len(both)} years both have a score for: mean excess at 63 days Forecast {_pct(mean(forecast, 63))} against rank {_pct(mean(base, 63))}, at 21 days "
            f"{_pct(mean(forecast, 21))} against {_pct(mean(base, 21))}; positive in {_pct(pos(forecast), False, 0)} against {_pct(pos(base), False, 0)} of them. "
            f"Years with no score (no family counted): {missing}.")


def side_by_side(average: Measure, challenger_measure: Measure, decision: Decision, holdout_from: int) -> str:
    """The challenger's 63-day excess beside the average's by year, and what the switch decided on the years held out."""
    rows = ["| Year | Average | LightGBM |", "|---|---|---|"]
    for y in sorted(set(average.years) | set(challenger_measure.years)):
        cell = lambda m: _pct(m.years[y].excess63) if y in m.years else "none"  # noqa: E731
        rows.append(f"| {y} | {cell(average)} | {cell(challenger_measure)} |")
    if not decision.years or decision.average is None:
        verdict = f"Held out for the decision: from {holdout_from} on, too few years ({len(decision.years)}; at least {challenger.MIN_YEARS}). Stays a shadow."
    else:
        verdict = (f"Held out for the decision: {decision.years[0]} to {decision.years[-1]} ({len(decision.years)} years, whole years the challenger's choices never read): "
                   f"mean excess at 63 days LightGBM {_pct(decision.challenger)} against the average {_pct(decision.average)}, ahead in {decision.ahead} of {len(decision.years)}, "
                   f"positive in {decision.positive}. " + ("Switches the live Forecast." if decision.switch else "Stays a shadow."))
    return "\n".join([*rows, "", verdict])


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Measure the Forecast and today's rank with the Replay over Real local history")
    ap.add_argument("--folder", default=str(DEFAULT_FOLDER))
    ap.add_argument("--first-year", type=int, default=2010)
    ap.add_argument("--last-year", type=int)
    ap.add_argument("--since", default="2000-01-01")
    ap.add_argument("--write-fit", metavar="PATH", help="also write the fit the live Job runs on (data/forecast_fit.json)")
    ap.add_argument("--holdout-from", type=int, default=2021, help="the first whole year the LightGBM challenger's switch is decided on (nothing was chosen on it or after)")
    ap.add_argument("--write-challenger", metavar="PATH", help="also write the challenger's fit (data/forecast_challenger.json)")
    a = ap.parse_args(argv)
    history = RealHistory(a.folder)
    try:
        history.store()
    except HistoryMissing as e:
        print(f"STOP {e}", file=sys.stderr)
        return 1
    inputs = load_inputs(history, a.since)
    model = ModelReader(history.store())
    industry = [r["industry"] or "" for r in model.rows("master", ["industry"])]
    levels = sector_levels(model, industry)
    tape = Tape.build(inputs)
    kw = dict(first_year=a.first_year, last_year=a.last_year, tape=tape)
    base = replay(inputs, todays_rank(levels), **kw)
    wf = WalkForward(levels, results=inputs.filings["results"], dividends=inputs.filings["dividends"], shareholdings=inputs.filings["shareholding"])
    forecast = replay(inputs, wf.config(), **kw)
    print(f"## Today's rank, read from {a.since}\n\n{render(base)}\n\n## Forecast\n\n{render(forecast)}\n\n## Families counted\n\n{render_counted(wf.counted())}")
    print(f"\n## Reliability of the chance, {a.first_year} on, told before each year\n\n{render_reliability(wf.reliability(a.first_year))}")
    print(f"\n{same_years(base, forecast)}")
    lgbm = LightGbmWalkForward(levels, results=inputs.filings["results"], dividends=inputs.filings["dividends"], shareholdings=inputs.filings["shareholding"])
    boosted = replay(inputs, lgbm.config(), **kw)
    print(f"\n## LightGBM challenger\n\n{render(boosted)}")
    print(f"\n## LightGBM reliability of the chance, {a.first_year} on, told before each year\n\n{render_reliability(lgbm.reliability(a.first_year))}")
    print(f"\n## The challenger beside the Forecast's average\n\n{side_by_side(forecast, boosted, challenger.decide(forecast, boosted, a.holdout_from), a.holdout_from)}")
    if a.write_fit:
        save(Path(a.write_fit), wf.live_fit(tape, a.first_year))
    if a.write_challenger:
        challenger.save(Path(a.write_challenger), lgbm.challenger_fit(tape, a.first_year))
    return 0


if __name__ == "__main__":
    sys.exit(main())
