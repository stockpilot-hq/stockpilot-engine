"""Value (Factor family, only alongside quality): earnings, book, sales and dividend yields on one share count. Seam: `value.values_of` / `value_at` over built
results rows, dividends and price arrays, and the family through `families.inputs_for`. No network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.analysis import method
from stockpilot.forecast import counting_of, families, framework, value
from stockpilot.forecast.framework import Family

nan = float("nan")
DAYS = 1200
QUARTER_ENDS = [date(y, m, d) for y in range(2021, 2026) for m, d in ((3, 31), (6, 30), (9, 30), (12, 31))]


def calendar(n=DAYS, start=date(2021, 1, 4)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


DATES = calendar()


def filings(isin, eps=2.5, revenue=100.0, equity=400.0, paid_up=10.0, face=10.0, lag=39):
    """Thirteen filed quarters, EPS and revenue as given for each; a balance sheet in the March and September ones."""
    return [{"isin": isin, "period_end": q, "basis": "consolidated", "eps": eps, "revenue_cr": revenue, "filed_on": q + timedelta(days=lag), "paid_up_cr": paid_up,
             "face_value": face, "equity_cr": equity if q.month in (3, 9) else None} for q in QUARTER_ENDS[:13]]


def day_of(d):
    return int(np.searchsorted(np.array(DATES), d.isoformat()))


T = day_of(QUARTER_ENDS[12] + timedelta(days=60))  # a day after the 13th quarter's filing is readable


def prices(n=1, price=100.0):
    raw = np.full((DAYS, n), price)
    return raw, raw.copy()


def values(rows, raw, close, dividends=(), isins=("INE000",)):
    return value.values_of(rows, dividends, isins, DATES, raw, close)


def test_the_yields_are_the_year_s_per_share_figures_over_the_price():
    raw, close = prices()
    got = value.value_at(values(filings("INE000"), raw, close), T, close[T])
    assert got["earnings_yield"][0] == pytest.approx(10.0 / 100)  # four quarters of 2.5 a share
    assert got["book_yield"][0] == pytest.approx(4.0)  # 400 crore of equity over 1 crore shares (10 crore paid up at a face of 10): 400 a share
    assert got["sales_yield"][0] == pytest.approx(4.0)  # four quarters of 100 crore


def test_a_cheaper_price_is_a_higher_yield_and_a_loss_a_negative_one():
    raw, close = prices(2)
    close[:, 1] = raw[:, 1] = 50.0
    rows = filings("INE000") + filings("INE001") + [{**r, "isin": "INE002", "eps": -1.0} for r in filings("INE000")]
    raw, close = np.column_stack([raw, np.full(DAYS, 100.0)]), np.column_stack([close, np.full(DAYS, 100.0)])
    got = value.value_at(values(rows, raw, close, isins=("INE000", "INE001", "INE002")), T, close[T])
    assert got["earnings_yield"].tolist() == pytest.approx([0.10, 0.20, -0.04])


def test_a_split_after_the_filing_moves_no_yield():
    raw, close = prices()
    after = day_of(QUARTER_ENDS[12] + timedelta(days=45))  # a five-for-one split after the filing: the price as traded falls to a fifth ...
    raw[after:] = 20.0
    close[:] = 20.0  # ... and the adjusted close, on today's share count, is a fifth throughout
    got = value.value_at(values(filings("INE000"), raw, close), T, close[T])
    assert got["earnings_yield"][0] == pytest.approx(10.0 / 100) and got["book_yield"][0] == pytest.approx(4.0)  # the filing's share count over its own price, as before the split


def test_a_filing_is_read_from_the_day_after_it_and_never_before():
    raw, close = prices()
    v = values(filings("INE000"), raw, close)
    filed = day_of(QUARTER_ENDS[12] + timedelta(days=39))
    newer = [{**r, "eps": 5.0} if r["period_end"] == QUARTER_ENDS[12] else r for r in filings("INE000")]
    w = values(newer, raw, close)
    assert value.value_at(w, filed, close[filed])["earnings_yield"][0] == value.value_at(v, filed, close[filed])["earnings_yield"][0]  # the filing day: the quarter before
    assert value.value_at(w, filed + 1, close[filed + 1])["earnings_yield"][0] == pytest.approx((2.5 * 3 + 5.0) / 100)


def test_a_figure_goes_stale_after_two_quarters_and_a_stock_with_no_price_has_no_yield():
    raw, close = prices()
    v = values(filings("INE000"), raw, close)
    first = day_of(QUARTER_ENDS[12] + timedelta(days=40))
    assert np.isnan(value.value_at(v, first + value.MAX_AGE + 5, close[first])["earnings_yield"][0])
    assert np.isnan(value.value_at(v, T, np.array([nan]))["earnings_yield"][0])


def test_no_balance_sheet_or_no_share_count_leaves_the_book_and_sales_unsaid_but_not_the_earnings():
    raw, close = prices()
    bare = [{**r, "equity_cr": None, "paid_up_cr": None} for r in filings("INE000")]
    got = value.value_at(values(bare, raw, close), T, close[T])
    assert np.isfinite(got["earnings_yield"][0]) and np.isnan(got["book_yield"][0]) and np.isnan(got["sales_yield"][0])


def test_the_dividend_yield_adds_the_year_s_dividends_over_the_price_of_their_ex_days():
    raw, close = prices()
    raw[day_of(date(2024, 8, 1)):] = 200.0  # the price as traded doubles between the two dividends (no split: the adjusted close moves with it)
    close[:] = raw
    divs = [{"isin": "INE000", "ex_date": date(2024, 6, 3), "amount": 2.0}, {"isin": "INE000", "ex_date": date(2024, 9, 2), "amount": 4.0},
            {"isin": "INE000", "ex_date": date(2022, 6, 1), "amount": 50.0}]  # one a year and a half before: out of the window
    t = day_of(date(2024, 10, 1))
    got = value.value_at(values(filings("INE000"), raw, close, divs), t, close[t])
    assert got["dividend_yield"][0] == pytest.approx(2 / 100 + 4 / 200)
    assert np.isnan(value.value_at(values(filings("INE000"), raw, close), t, close[t])["dividend_yield"][0])  # no dividend, none said
    assert np.isnan(value.value_at(values(filings("INE000"), raw, close, divs[2:]), t, close[t])["dividend_yield"][0])  # only one from a year and a half before


def panel(n, raw=True):
    p = method.Panel(DATES, [f"INE{i:03d}" for i in range(n)], np.full((DAYS, n), 100.0), np.full((DAYS, n), 5e7), np.full(DAYS, 1000.0))
    if raw:
        p.raw = p.close.copy()
    return p


def test_the_family_ranks_a_cheap_stock_above_an_expensive_one_and_goes_without_a_dividend_it_does_not_pay():
    n = 12
    p = panel(n)
    p.close *= (1 + np.arange(n))[None, :]  # the price rises from stock to stock, the filings are the same: the cheapest is the first
    p.raw = p.close.copy()
    rows = [r for i in range(n) for r in filings(f"INE{i:03d}")]
    ctx = families.context_of({}, p, [""] * n, np.full(DAYS, nan), rows, dividends=[{"isin": "INE003", "ex_date": date(2024, 6, 3), "amount": 3.0}])
    inputs = families.inputs_for(ctx, T)
    family = next(f for f in families.FAMILIES if f.name == "value")
    got = framework.family_score(family, {**inputs, "liq": np.full(n, 5e7)}, [""] * n, min_size=1)
    assert np.all(np.diff(got) < 0) and np.isfinite(got).all()  # scored on the three yields where a stock pays no dividend
    no_prices = families.inputs_for(families.context_of({}, panel(n, raw=False), [""] * n, np.full(DAYS, nan), rows), T)
    assert np.isnan(no_prices["earnings_yield"]).all()  # no unadjusted close to price a filing: nothing to say


def test_value_never_counts_without_quality():
    registry = [Family("quality", (), counts=False), Family("value", (), alongside="quality"), Family("momentum", ())]
    assert counting_of(registry) == ("momentum",)  # value passed its own test but quality did not
    assert counting_of([Family("quality", ()), *registry[1:]]) == ("quality", "value", "momentum")
    assert [f.alongside for f in families.FAMILIES if f.name == "value"] == ["quality"]
