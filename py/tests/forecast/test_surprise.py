"""Earnings surprise (Factor family): a quarter's EPS change on the same quarter a year before, over the volatility of the past such changes, read from the
day after the filing. Seam: `surprise.surprises_of` / `surprise_at` over built results rows and a calendar, and the family through `families.inputs_for`.
No network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.analysis import method
from stockpilot.forecast import drift, families, framework, surprise
from stockpilot.replay.inputs import results_filings

nan = float("nan")
DAYS = 1200


def calendar(n=DAYS, start=date(2021, 1, 4)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


QUARTER_ENDS = [date(y, m, d) for y in range(2021, 2026) for m, d in ((3, 31), (6, 30), (9, 30), (12, 31))]


def quarters(isin, eps, basis="consolidated", lag=39, first=0):
    """One filed row per quarter from `QUARTER_ENDS[first]`, each filed `lag` days after its quarter ends."""
    return [{"isin": isin, "period_end": q, "basis": basis, "eps": e, "filed_on": q + timedelta(days=lag)} for q, e in zip(QUARTER_ENDS[first:], eps)]


def surprises(rows, isins=("INE000",), dates=None):
    return surprise.surprises_of(rows, isins, dates or calendar())


def newest(dates):
    """The first day the last quarter's filing is read."""
    return day_of(dates, QUARTER_ENDS[12] + timedelta(days=40))


def day_of(dates, d):
    """The first trading day on or after `d`."""
    return int(np.searchsorted(np.array(dates), d.isoformat()))


# eight quarters of a year-on-year change of +1, +2, +1, +2...: the changes' deviation is known, so the surprise of the ninth is too
EPS = [10, 10, 10, 10, 11, 12, 11, 12, 12, 14, 12, 14, 13]
CHANGES = [1, 2, 1, 2, 1, 2, 1, 2, 1]  # the changes of quarters five to thirteen


def test_the_surprise_is_the_year_on_year_change_over_the_deviation_of_the_past_changes():
    dates = calendar()
    s = surprises(quarters("INE000", EPS), dates=dates)
    got = surprise.surprise_at(s, day_of(dates, QUARTER_ENDS[12] + timedelta(days=40)))  # the 9th May 2024 filing, read from the 10th
    past = np.array(CHANGES[:-1][-8:], dtype=float)  # the eight changes before the newest
    assert got[0] == pytest.approx(CHANGES[-1] / past.std(ddof=1))


def test_a_filing_is_read_from_the_day_after_it_and_not_before():
    dates = calendar()
    s = surprises(quarters("INE000", EPS), dates=dates)
    t = day_of(dates, QUARTER_ENDS[12] + timedelta(days=39))  # a Thursday
    before, on, after = (surprise.surprise_at(s, t - 1)[0], surprise.surprise_at(s, t)[0], surprise.surprise_at(s, t + 1)[0])
    assert before != after and on == before  # the day of the filing still reads the quarter before; the next day reads the new one
    assert after == pytest.approx(1 / np.array(CHANGES[:-1][-8:], dtype=float).std(ddof=1))


def test_later_filings_never_change_what_an_earlier_day_reads():
    dates = calendar()
    rows = quarters("INE000", EPS)
    t = day_of(dates, date(2024, 6, 3))
    base = surprise.surprise_at(surprises(rows, dates=dates), t)
    more = rows + [{"isin": "INE000", "period_end": date(2023, 6, 30), "basis": "consolidated", "eps": 99.0, "filed_on": date(2025, 1, 6)},  # a late restated row of an old quarter
                   {"isin": "INE000", "period_end": QUARTER_ENDS[-1], "basis": "consolidated", "eps": -50.0, "filed_on": date(2025, 2, 3)}]
    assert surprise.surprise_at(surprises(more, dates=dates), t)[0] == base[0]


def test_a_quarter_filed_after_a_later_one_still_counts_only_from_its_own_filed_on_day():
    dates = calendar()
    rows = quarters("INE000", EPS)
    late = rows[8]  # the ninth quarter is filed a year late, after four quarters that follow it
    late["filed_on"] = late["period_end"] + timedelta(days=400)
    s = surprises(rows, dates=dates)
    on = day_of(dates, rows[9]["filed_on"]) + 2  # after the tenth quarter's filing, before the ninth's
    expected = surprises(rows[:8] + rows[9:10], dates=dates)  # as if the late quarter were not there
    assert surprise.surprise_at(s, on)[0] == surprise.surprise_at(expected, on)[0]


def test_a_stale_surprise_is_dropped_and_too_little_history_gives_none():
    dates = calendar()
    s = surprises(quarters("INE000", EPS), dates=dates)
    filed = day_of(dates, QUARTER_ENDS[12] + timedelta(days=40))
    assert np.isfinite(surprise.surprise_at(s, filed + surprise.MAX_AGE)[0])
    assert np.isnan(surprise.surprise_at(s, filed + surprise.MAX_AGE + 5)[0])  # a newer quarter is due by then; this one is stale
    short = surprises(quarters("INE000", EPS[:8]), dates=dates)  # four changes only: the volatility of past changes is not known yet
    assert np.isnan(surprise.surprise_at(short, len(dates) - 1)).all()


def test_a_quarter_is_compared_on_one_basis_and_consolidated_wins():
    dates = calendar()
    cons = quarters("INE000", EPS)
    stand = quarters("INE000", [e * 100 for e in EPS], basis="standalone")
    mixed = surprises(stand + cons, dates=dates)
    assert surprise.surprise_at(mixed, newest(dates))[0] == pytest.approx(surprise.surprise_at(surprises(cons, dates=dates), newest(dates))[0])
    broken = [r if i != 4 else {**r, "basis": "standalone"} for i, r in enumerate(cons)]  # one year-ago quarter on another basis: no change to read for the quarter after it
    only_cons = surprises([r for r in broken if r["basis"] == "consolidated"], dates=dates)
    assert surprise.surprise_at(surprises(broken, dates=dates), newest(dates))[0] == surprise.surprise_at(only_cons, newest(dates))[0]


def test_a_flat_history_a_missing_eps_and_a_stock_with_no_rows_say_nothing():
    dates = calendar()
    flat = surprises(quarters("INE000", [5.0] * 13), dates=dates)  # no deviation to scale by
    holes = surprises([{**r, "eps": None} for r in quarters("INE000", EPS)], dates=dates)
    none = surprises(quarters("INE000", EPS), isins=("INE000", "INE001"), dates=dates)
    last = newest(dates)
    assert np.isnan(surprise.surprise_at(flat, last)).all() and np.isnan(surprise.surprise_at(holes, last)).all()
    assert np.isfinite(surprise.surprise_at(none, last)[0]) and np.isnan(surprise.surprise_at(none, last)[1])


def test_the_replay_reads_a_results_row_from_its_filed_on_day_with_its_basis_and_eps():
    row = {"isin": "INE000", "period_end": date(2023, 3, 31), "basis": "standalone", "eps": 4.5, "filed_on": date(2023, 5, 10), "known_from": date(2026, 12, 10)}
    assert results_filings([row, {**row, "filed_on": None}]) == [{**row, "known_from": date(2023, 5, 10)}]


def test_the_family_ranks_a_stock_that_beat_last_year_s_quarter_above_one_that_missed():
    dates = calendar()
    n = 12
    isins = [f"INE{i:03d}" for i in range(n)]
    rows = []
    for i, isin in enumerate(isins):
        eps = list(EPS)
        eps[-1] = EPS[-2] + (i - 5.5)  # the newest quarter's change runs from far below to far above the usual
        rows += quarters(isin, eps)
    p = method.Panel(dates, isins, np.full((DAYS, n), 100.0), np.full((DAYS, n), 5e7), np.full(DAYS, 1000.0))
    p.close *= np.exp(np.cumsum(np.random.default_rng(3).normal(0, 0.003, p.close.shape), axis=0))
    t = day_of(dates, QUARTER_ENDS[12] + timedelta(days=39)) + 10
    ctx = families.context_of({}, p, [""] * n, np.full(DAYS, nan), rows)
    inputs = families.inputs_for(ctx, t)
    family = next(f for f in families.FAMILIES if f.name == "earnings_surprise")
    got = framework.family_score(family, {**inputs, "liq": np.full(n, 5e7)}, [""] * n, min_size=1)
    assert np.all(np.diff(got) > 0)
    assert np.isnan(families.inputs_for(families.context_of({}, p, [""] * n, np.full(DAYS, nan)), t)["surprise"]).all()  # no filings held: nothing to say
    assert drift.filed_days(rows)["INE000"]  # the same rows serve the drift family
