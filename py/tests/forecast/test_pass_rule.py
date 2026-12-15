"""The pass rule for a Factor family (spec #641): adding it raises the top 25's mean 3-month excess over the TRI AND that excess is positive in at least half
the test years. Seam: `retest` through the Replay over built tables (a market whose answer is known), and `decide` on two measures. No network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.forecast.framework import Family, Method
from stockpilot.forecast.families import FAMILIES
from stockpilot.forecast.pass_rule import Verdict, decide, judge, judged_against, render, retest
from stockpilot.replay import Bin, Inputs, Measure, Stock, YearMeasure

DAYS = 1700


def market(drift_of):
    rng = np.random.default_rng(11)
    cal, d = [], date(2020, 1, 1)
    while len(cal) < DAYS:
        if d.weekday() < 5:
            cal.append(d)
        d += timedelta(days=1)
    tri = np.cumprod(1 + 0.0002 + rng.normal(0, 0.005, DAYS))
    stocks = []
    for i in range(40):
        close = 100 * np.cumprod(1 + drift_of(i) + rng.normal(0, 0.01, DAYS))
        rows = [{"isin": f"S{i:02d}", "date": c, "series": "EQ", "open": p, "high": p * 1.01, "low": p * 0.99, "close": p, "prev_close": q, "volume": 1, "turnover": 5e7}
                for c, p, q in zip(cal, close, [close[0], *close])]
        stocks.append(Stock(f"S{i:02d}", rows))
    return Inputs.of(stocks, {c.isoformat(): 1000 * m for c, m in zip(cal, tri)})


def measure(*excess: float) -> Measure:
    bins = [Bin(1, 0.5, 0.0)] * 10
    return Measure("m", {2020 + k: YearMeasure(2020 + k, 12, x, x, 0.5, 0.5, 0.0, 0.5, 0.0, bins) for k, x in enumerate(excess)})


def test_a_family_passes_when_it_lifts_the_mean_and_the_result_is_positive_in_half_the_years():
    v = decide("f", measure(0.02, -0.01, 0.03, -0.02), measure(0.00, -0.02, 0.01, -0.03))
    assert v.passed and v.lift == pytest.approx(0.015)
    assert v.positive_share == 0.5  # two of four years positive: exactly half is enough


def test_a_family_fails_when_it_does_not_lift_the_mean_or_is_positive_in_fewer_than_half_the_years():
    assert not decide("f", measure(0.01, 0.01), measure(0.02, 0.02)).passed  # lower than without it
    assert not decide("f", measure(0.01, 0.01), measure(0.01, 0.01)).passed  # level is not a raise
    thin = decide("f", measure(0.20, -0.01, -0.01, -0.01), measure(0.00, -0.05, -0.05, -0.05))
    assert thin.lift > 0 and thin.positive_share == 0.25 and not thin.passed  # one big year carries the mean


def test_only_the_years_both_measures_have_a_score_for_are_compared():
    with_, without = measure(0.05, 0.05, 0.05), measure(0.0, 0.0, 0.0)
    del without.years[2020]  # no score without the family in 2020
    v = decide("f", with_, without)
    assert v.years == (2021, 2022) and v.lift == pytest.approx(0.05)


def test_retest_keeps_the_family_that_picks_risers_and_sends_its_opposite_to_the_shadow_rank_in_any_order():
    risers = Family("risers", (Method("rise", lambda i: i["mom12"]),), grade="B")
    fallers = Family("fallers", (Method("fall", lambda i: -i["mom12"]),), grade="B")
    got = retest(market(lambda i: (i - 20) * 0.0004), {}, [fallers, risers], first_year=2024, top=5, floor=1e7)
    assert [(v.name, v.passed) for v in got] == [("fallers", False), ("risers", True)]
    assert got[0].lift < 0  # beside the risers it only dilutes them
    assert got[1].lift > 0 and got[1].without_excess == 0  # once alone, the risers are measured against the index itself
    assert [(v.name, v.passed) for v in retest(market(lambda i: (i - 20) * 0.0004), {}, [risers, fallers], first_year=2024, top=5, floor=1e7)] == [("risers", True), ("fallers", False)]  # whatever the order


def test_a_family_that_counts_alongside_another_is_judged_with_it_even_when_it_does_not_count():
    quality, value, momentum, drift = (Family("quality", (), counts=False), Family("value", (), alongside="quality"), Family("momentum", ()), Family("drift", (), counts=False))
    assert [f.name for f in judged_against(value, [quality, value, momentum, drift])] == ["quality", "momentum"]
    assert [f.name for f in judged_against(drift, [quality, value, momentum, drift])] == ["value", "momentum"]  # no companion: the ones that count


def test_the_comment_table_names_every_family_and_its_decision():
    text = render([Verdict("risers", 0.04, 0.02, 0.02, 1.0, True, (2024, 2025)), Verdict("fallers", 0.01, 0.03, -0.02, 0.5, False, (2024, 2025))])
    assert "| risers | +4.0% | +2.0% | +2.0% | 100% | counts |" in text and "| fallers | +1.0% | +3.0% | -2.0% | 50% | shadow rank |" in text


def market_with_results(follow: float):
    """Every stock files results every 60 days; on the filing day it jumps up or down, and for the 60 days after it keeps moving the same way at `follow` of
    a steady 0.3% a day (negative: it gives the jump back). Filings are rows of `results`, filed on the jump day."""
    inputs = market(lambda i: 0.0)
    rng = np.random.default_rng(5)
    cal = [r["date"] for r in inputs.stocks[0].rows]
    filings = []
    for s in inputs.stocks:
        ret = np.array([r["close"] / p - 1 for r, p in zip(s.rows, [s.rows[0]["close"], *[r["close"] for r in s.rows]])])
        for f in range(40 + int(rng.integers(0, 20)), DAYS - 62, 60):
            jump = float(rng.choice([-0.06, 0.06]))
            filings.append({"isin": s.isin, "filed_on": cal[f].isoformat(), "known_from": cal[f].isoformat()})
            ret[f] += jump
            ret[f + 1 : f + 61] += follow * 0.003 * np.sign(jump)
        close = 100 * np.cumprod(1 + ret)
        for k, r in enumerate(s.rows):
            r["close"], r["open"], r["high"], r["low"] = close[k], close[k], close[k] * 1.01, close[k] * 0.99
            r["prev_close"] = close[k - 1] if k else close[k]
    inputs.filings["results"] = filings
    return inputs


def test_judge_keeps_earnings_drift_when_stocks_go_on_in_the_direction_of_their_results_and_sends_it_to_the_shadow_rank_when_they_give_it_back():
    drift = next(f for f in FAMILIES if f.name == "earnings_drift")
    quiet = Family("quiet", (Method("quiet", lambda i: -i["vol"]),), grade="B")
    follows = judge(market_with_results(+1.0), {}, drift, [quiet], first_year=2024, top=5, floor=1e7)
    reverses = judge(market_with_results(-1.0), {}, drift, [quiet], first_year=2024, top=5, floor=1e7)
    assert follows.passed and follows.lift > 0 and follows.positive_share >= 0.5
    assert not reverses.passed and reverses.lift < 0
    assert judge(market_with_results(+1.0), {}, drift, [], first_year=2024, top=5, floor=1e7).without_excess == 0  # nothing counting: the index is the alternative
