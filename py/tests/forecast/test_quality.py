"""Quality (Factor family): return on equity, debt to equity (financials skip it), EPS stability, read from filed-on time. Seam: `quality.quality_of` /
`quality_at` over built results rows and a calendar, and the family through `families.inputs_for`. No network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.analysis import method
from stockpilot.forecast import families, framework, quality

nan = float("nan")
DAYS = 1200
FINANCIAL = "Financial Services"


def calendar(n=DAYS, start=date(2021, 1, 4)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


QUARTER_ENDS = [date(y, m, d) for y in range(2021, 2026) for m, d in ((3, 31), (6, 30), (9, 30), (12, 31))]


def filings(isin, eps, profit=None, equity=None, borrowings=None, basis="consolidated", lag=39):
    """One filed row per quarter from the first quarter end, each filed `lag` days after it ends. `equity` and `borrowings` give the balance sheet of the
    quarters at the end of a half year (the March and September ones), as the exchange's half-yearly filings do; one number for every sheet."""
    profit = profit or [10.0] * len(eps)
    rows = []
    for i, (q, e, p) in enumerate(zip(QUARTER_ENDS, eps, profit)):
        sheet = q.month in (3, 9)
        rows.append({"isin": isin, "period_end": q, "basis": basis, "eps": e, "profit_cr": p, "filed_on": q + timedelta(days=lag),
                     "equity_cr": equity if sheet else None, "borrowings_cr": borrowings if sheet else None})
    return rows


def day_of(dates, d):
    return int(np.searchsorted(np.array(dates), d.isoformat()))


STEADY = [10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10]
WILD = [10, 15, 4, 20, 10, 2, 18, 9, 30, 1, 22, 3, 25]
LAST = QUARTER_ENDS[12] + timedelta(days=40)  # the first day the 13th quarter's filing is readable


def at_last(rows, dates=None, isins=("INE000",)):
    dates = dates or calendar()
    return quality.quality_at(quality.quality_of(rows, isins, dates), day_of(dates, LAST))


def test_return_on_equity_is_the_year_s_profit_over_the_newest_balance_sheet_s_equity():
    profit = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 20, 30]  # the last four quarters: 10 + 10 + 20 + 30 = 70; the newest sheet is the March one
    got = at_last(filings("INE000", STEADY, profit, equity=200.0, borrowings=100.0))
    assert got["roe"][0] == pytest.approx(70 / 200)
    assert got["debt_to_equity"][0] == pytest.approx(100 / 200)


def test_a_balance_sheet_too_old_or_with_no_equity_gives_no_return_on_equity():
    assert np.isnan(at_last(filings("INE000", STEADY, equity=-5.0, borrowings=1.0))["roe"][0])
    old = [r if r["period_end"] < date(2023, 6, 1) else {**r, "equity_cr": None, "borrowings_cr": None} for r in filings("INE000", STEADY, equity=200.0, borrowings=1.0)]
    assert np.isnan(at_last(old)["roe"][0])  # the newest sheet is a year older than the newest quarter


def test_a_year_with_one_quarter_missing_is_scaled_up_and_with_two_gives_no_return_on_equity():
    rows = filings("INE000", STEADY, [10.0] * 13, equity=200.0, borrowings=1.0)
    one = [r for r in rows if r["period_end"] != date(2023, 9, 30)]  # the exchange's files have holes
    two = [r for r in one if r["period_end"] != date(2023, 6, 30)]
    mixed = [r if r["period_end"] not in (date(2023, 12, 31), date(2023, 6, 30)) else {**r, "basis": "standalone"} for r in rows]  # two on another basis
    assert at_last(one)["roe"][0] == pytest.approx(40 / 200)  # three quarters of 10, scaled to four
    assert np.isnan(at_last(two)["roe"][0]) and np.isnan(at_last(mixed)["roe"][0])


def test_no_borrowings_figure_leaves_the_debt_ratio_unsaid_but_not_the_return():
    got = at_last(filings("INE000", STEADY, equity=200.0, borrowings=None))
    assert np.isnan(got["debt_to_equity"][0]) and np.isfinite(got["roe"][0])


def test_a_steady_earner_is_more_stable_than_an_erratic_one():
    dates = calendar()
    rows = filings("INE000", STEADY) + filings("INE001", WILD)
    got = at_last(rows, dates, ("INE000", "INE001"))["eps_stability"]
    assert got[0] > got[1] and got[0] <= 0
    assert np.isnan(at_last(filings("INE000", STEADY[:7]))["eps_stability"][0])  # three changes: too few to say
    assert np.isnan(at_last(filings("INE000", [0.0] * 13))["eps_stability"][0])  # no earnings to measure against


def test_a_filing_is_read_from_the_day_after_it_and_later_ones_never_reach_back():
    dates = calendar()
    rows = filings("INE000", STEADY, [10.0] * 12 + [90.0], equity=200.0, borrowings=100.0)
    t = day_of(dates, QUARTER_ENDS[12] + timedelta(days=39))  # the filing day, a Thursday
    q = quality.quality_of(rows, ("INE000",), dates)
    assert np.isfinite(quality.quality_at(q, t)["roe"][0]) and quality.quality_at(q, t)["roe"][0] == pytest.approx(40 / 200)  # still the quarter before
    assert quality.quality_at(q, t + 1)["roe"][0] == pytest.approx((30 + 90) / 200)
    later = rows + [{**rows[3], "profit_cr": 999.0, "eps": 99.0, "filed_on": date(2026, 6, 1)}]  # a restatement of an old quarter, filed long after
    assert quality.quality_at(quality.quality_of(later, ("INE000",), dates), t + 1)["roe"][0] == pytest.approx((30 + 90) / 200)


def test_a_reading_stands_for_two_quarters_and_then_goes_stale():
    dates = calendar()
    q = quality.quality_of(filings("INE000", STEADY, equity=200.0, borrowings=1.0), ("INE000",), dates)
    first = day_of(dates, LAST)
    assert np.isfinite(quality.quality_at(q, first + quality.MAX_AGE)["roe"][0]) and np.isnan(quality.quality_at(q, first + quality.MAX_AGE + 5)["roe"][0])


def panel(n):
    dates = calendar()
    p = method.Panel(dates, [f"INE{i:03d}" for i in range(n)], np.full((DAYS, n), 100.0), np.full((DAYS, n), 5e7), np.full(DAYS, 1000.0))
    p.close *= np.exp(np.cumsum(np.random.default_rng(3).normal(0, 0.003, p.close.shape), axis=0))
    return p


def score(rows, industry, n):
    p = panel(n)
    ctx = families.context_of({}, p, industry, np.full(DAYS, nan), rows)
    inputs = families.inputs_for(ctx, day_of(p.dates, LAST) + 10)
    family = next(f for f in families.FAMILIES if f.name == "quality")
    return framework.family_score(family, {**inputs, "liq": np.full(n, 5e7)}, ["" if i == "" else "x" for i in industry], min_size=1), inputs


def test_the_family_ranks_a_profitable_steady_low_debt_stock_above_a_poor_one():
    n = 12
    rows = []
    for i in range(n):  # the better the stock the higher its profit, the lower its borrowings
        rows += filings(f"INE{i:03d}", STEADY, [5.0 + 3 * i] * 13, equity=200.0, borrowings=300.0 - 20 * i)
    got, inputs = score(rows, [""] * n, n)
    assert np.all(np.diff(got) > 0)
    assert np.isnan(families.inputs_for(families.context_of({}, panel(n), [""] * n, np.full(DAYS, nan)), 900)["roe"]).all()  # no filings held: nothing to say


def test_financials_skip_the_debt_rule():
    n = 12
    rows = []
    for i in range(n):  # profit rises with the stock; the last one is by far the most indebted
        rows += filings(f"INE{i:03d}", STEADY, [10.0 + i] * 13, equity=200.0, borrowings=100.0 + (5000.0 if i == n - 1 else i))
    industry = [FINANCIAL if i in (0, n - 1) else "" for i in range(n)]
    got, inputs = score(rows, industry, n)
    assert np.isnan(inputs["debt_to_equity"][[0, n - 1]]).all() and np.isfinite(inputs["debt_to_equity"][1:n - 1]).all()  # a financial has no debt ratio read
    assert np.isfinite(got).all()  # and is still scored, on return and stability alone
    plain, _ = score(rows, [""] * n, n)
    assert plain[n - 1] < got[n - 1]  # the same heavy borrower outside financials is marked down on debt: its worst percentile is in the mean
