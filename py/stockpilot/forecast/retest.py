"""Re-test the Factor families under the pass rule (`pass_rule`) on Real local history and print the comment's table:

    python -m stockpilot.forecast.retest [--folder DIR] [--first-year 2010] [--last-year Y] [--since 2000-01-01] [--only NAME ...] [--judge NAME]

Prices are read from `--since` like `python -m stockpilot.forecast`. `main` is the only reader of the folder; numbers only."""
from __future__ import annotations

import argparse
import sys

from stockpilot.platform.publish import ModelReader
from stockpilot.platform.real_history import DEFAULT_FOLDER, HistoryMissing, RealHistory
from stockpilot.replay import Tape
from stockpilot.replay.inputs import load_inputs

from .families import FAMILIES, sector_levels
from .pass_rule import judge, judged_against, render, retest


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Re-test the Factor families under the pass rule over Real local history")
    ap.add_argument("--folder", default=str(DEFAULT_FOLDER))
    ap.add_argument("--first-year", type=int, default=2010)
    ap.add_argument("--last-year", type=int)
    ap.add_argument("--since", default="2000-01-01")
    ap.add_argument("--only", nargs="*", help="re-test just these families, in the registry's order")
    ap.add_argument("--judge", help="judge this one family against the families that count now (`Family.counts`) and the one it counts alongside, taking their decisions as given")
    a = ap.parse_args(argv)
    history = RealHistory(a.folder)
    try:
        history.store()
    except HistoryMissing as e:
        print(f"STOP {e}", file=sys.stderr)
        return 1
    inputs = load_inputs(history, a.since)
    model = ModelReader(history.store())
    levels = sector_levels(model, [r["industry"] or "" for r in model.rows("master", ["industry"])])
    tape = Tape.build(inputs)
    if a.judge:
        candidate = next(f for f in FAMILIES if f.name == a.judge)
        verdicts = [judge(inputs, levels, candidate, judged_against(candidate, FAMILIES), a.first_year, a.last_year, tape=tape)]
    else:
        candidates = [f for f in FAMILIES if not f.shadow_only and (not a.only or f.name in a.only)]
        verdicts = retest(inputs, levels, candidates, a.first_year, a.last_year, tape=tape)
    print(render(verdicts))
    print("\nTest years: " + ", ".join(str(y) for y in verdicts[0].years))
    return 0


if __name__ == "__main__":
    sys.exit(main())
