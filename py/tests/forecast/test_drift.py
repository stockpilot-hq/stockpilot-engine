"""Earnings drift (Factor family): the 3-day abnormal return after each results filing, read from the filed-on day and the prices only.
Seam: `drift.reactions_of` / `drift_at` over a built panel, and the family through `families.inputs_for` / `family_score`. No network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.analysis import method
from stockpilot.forecast import drift, families, framework

nan = float("nan")
DAYS = 400


def calendar(n=DAYS, start=date(2022, 1, 3)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def panel_of_flat(n_stocks=3, days=DAYS):
    dates = calendar(days)
    return method.Panel(dates, [f"INE{i:03d}" for i in range(n_stocks)], np.full((days, n_stocks), 100.0), np.full((days, n_stocks), 5e7), np.full(days, 1000.0))


def reactions(panel, filed, isins=None):
    return drift.reactions_of(filed, isins or panel.symbols, panel.dates, panel.close, panel.bench)


def test_the_reaction_is_the_stock_s_move_over_the_three_days_from_the_filing_minus_the_index_s():
    p = panel_of_flat()
    f = 300
    p.close[f + 0 :, 0] = 100.0 * 1.04  # the stock steps up on the filing day...
    p.close[f + 2 :, 0] = 100.0 * 1.10  # ...and on the third day
    p.close[f + 3 :, 0] = 100.0 * 1.50  # a move after the window is not the reaction
    p.bench[f + 0 :] = 1000.0 * 1.01
    r = reactions(p, {"INE000": [p.dates[f]]})
    got = drift.drift_at(r, f + 2)
    assert got[0] == pytest.approx(0.10 - 0.01) and np.isnan(got[1:]).all()  # stocks with no filing have none


def test_a_filing_after_the_day_is_invisible_and_so_is_one_whose_three_days_have_not_ended():
    p = panel_of_flat()
    f = 300
    p.close[f:, 0] = 110.0
    r = reactions(p, {"INE000": [p.dates[f]]})
    assert np.isnan(drift.drift_at(r, f - 1)).all()  # not yet filed
    assert np.isnan(drift.drift_at(r, f)).all() and np.isnan(drift.drift_at(r, f + 1)).all()  # filed, the reaction still running
    assert drift.drift_at(r, f + 2)[0] == pytest.approx(0.10)


def test_a_day_s_drift_does_not_see_prices_or_filings_after_it():
    p = panel_of_flat()
    t = 320
    filed = {"INE000": [p.dates[250]], "INE001": [p.dates[260]]}
    before = drift.drift_at(reactions(p, filed), t)
    p.close[t + 1 :] *= 9.0
    p.bench[t + 1 :] *= 4.0
    p.close[t - 10 :, 2] = 500.0
    late = {**filed, "INE001": [*filed["INE001"], p.dates[t + 1]], "INE002": [p.dates[t + 5]]}  # filed after the day
    after = drift.drift_at(reactions(p, late), t)
    assert np.array_equal(before[[0, 1]], after[[0, 1]]) and np.isnan(after[2])


def test_the_newest_finished_filing_is_the_one_read_and_a_stale_one_is_dropped():
    p = panel_of_flat(n_stocks=1)
    p.close[100:, 0] = 120.0  # +20% on the first filing
    p.close[200:, 0] = 114.0  # -5% on the second
    r = reactions(p, {"INE000": [p.dates[100], p.dates[200]]})
    assert drift.drift_at(r, 150)[0] == pytest.approx(0.20)
    assert drift.drift_at(r, 210)[0] == pytest.approx(114 / 120 - 1)
    assert drift.drift_at(r, 202 + drift.MAX_AGE)[0] == pytest.approx(114 / 120 - 1)
    assert np.isnan(drift.drift_at(r, 203 + drift.MAX_AGE)).all()


def test_a_filing_on_a_day_off_reacts_from_the_next_trading_day_and_one_with_no_prices_around_it_gives_nothing():
    p = panel_of_flat(n_stocks=1)
    saturday = (date.fromisoformat(p.dates[100]) + timedelta(days=(5 - date.fromisoformat(p.dates[100]).weekday()) % 7)).isoformat()
    first_open = next(i for i, d in enumerate(p.dates) if d > saturday)
    p.close[first_open:, 0] = 108.0
    got = drift.drift_at(reactions(p, {"INE000": [saturday, p.dates[0], "2999-01-01"]}), first_open + 2)
    assert got[0] == pytest.approx(0.08)  # before the first priced day, or after the last: no reaction to read
    p.close[first_open - 1, 0] = nan
    assert np.isnan(drift.drift_at(reactions(p, {"INE000": [saturday]}), first_open + 2)).all()


def test_results_rows_become_one_list_of_filed_on_days_a_stock_with_a_repeated_filing_counted_once():
    rows = [{"isin": "INE000", "filed_on": date(2023, 5, 2), "known_from": date(2026, 12, 10)}, {"isin": "INE000", "filed_on": date(2023, 5, 2), "known_from": date(2026, 12, 8)},
            {"isin": "INE001", "filed_on": "2023-02-01", "known_from": date(2026, 12, 10)}, {"isin": "INE001", "filed_on": None}]
    assert drift.filed_days(rows) == {"INE000": ["2023-05-02"], "INE001": ["2023-02-01"]}  # the day the exchange had it, never the day the engine read it


def test_the_family_ranks_a_stock_that_jumped_on_its_results_above_one_that_fell():
    p = panel_of_flat(n_stocks=12, days=DAYS)
    rng = np.random.default_rng(3)
    p.close *= np.exp(np.cumsum(rng.normal(0, 0.003, p.close.shape), axis=0))  # a little noise: momentum inputs need prices that move
    t = 380
    jump = np.linspace(-0.08, 0.08, 12)
    for j, x in enumerate(jump):
        p.close[360:, j] *= 1 + x
    filed = {isin: [p.dates[360]] for isin in p.symbols}
    n = len(p.symbols)
    ctx = families.Context(p, np.full(n, -1), np.full((DAYS, 0), nan), [], np.full(DAYS, nan), reactions_of_panel(p, filed))
    inputs = families.inputs_for(ctx, t)
    family = next(f for f in families.FAMILIES if f.name == "earnings_drift")
    got = framework.family_score(family, {**inputs, "liq": np.full(n, 5e7)}, [""] * n, min_size=1)
    assert np.all(np.diff(got) > 0)  # the better the reaction, the higher the percentile
    assert np.isnan(families.inputs_for(families.Context(p, np.full(n, -1), np.full((DAYS, 0), nan), [], np.full(DAYS, nan)), t)["drift"]).all()  # no filings held: nothing to say


def reactions_of_panel(p, filed):
    return drift.reactions_of(filed, p.symbols, p.dates, p.close, p.bench)
