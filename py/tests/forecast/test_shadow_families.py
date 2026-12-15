"""The shadow-only Factor families: promoter holding change (from the quarterly shareholding filings) and delivery % (from the exchange's daily file). Their
scores are recorded in the shadow rank and never count, whatever a past-data test says of them. Seam: `holdings` / `delivery` over built rows and a calendar,
the families through `families.inputs_for`, the Forecast's rows and the pass rule's candidates. No network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.analysis import method
from stockpilot.forecast import counting_of, delivery, families, framework, holdings, rows_of

nan = float("nan")
DAYS = 700


def calendar(n=DAYS, start=date(2023, 1, 2)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def day_of(dates, d):
    return int(np.searchsorted(np.array(dates), d.isoformat()))


def filings(isin, pcts, lag=30):
    """A promoter share per quarter from the March quarter of 2023, each filed `lag` days after its quarter ends."""
    ends = [date(2023 + (m - 1) // 4, (m - 1) % 4 * 3 + 3, (31, 30, 30, 31)[(m - 1) % 4]) for m in range(1, len(pcts) + 1)]
    return [{"isin": isin, "period_end": q, "promoter_pct": p, "filed_on": q + timedelta(days=lag)} for q, p in zip(ends, pcts)]


# -- promoter holding change

def test_the_change_is_the_newest_quarters_share_less_the_one_before_it_and_readable_from_the_next_day():
    dates = calendar()
    rows = filings("INE000", [60.0, 59.0, 57.5, 58.0])
    got = holdings.promoter_change_of(rows, ("INE000",), dates)
    filed = date(2023, 12, 31) + timedelta(days=30)
    t = day_of(dates, filed)
    assert holdings.promoter_change_at(got, t)["promoter_change"][0] == pytest.approx(-1.5)  # the filing day still reads the quarter before's change
    assert holdings.promoter_change_at(got, t + 1)["promoter_change"][0] == pytest.approx(0.5)
    assert np.isnan(holdings.promoter_change_at(got, day_of(dates, date(2023, 6, 20)))["promoter_change"][0])  # one quarter filed: no change yet


def test_a_missing_quarter_in_between_or_no_filed_day_gives_no_change():
    dates = calendar()
    rows = filings("INE000", [60.0, 59.0, 57.5, 58.0])
    gap = [r for r in rows if r["period_end"] != date(2023, 9, 30)]
    t = day_of(dates, date(2024, 2, 20))
    assert np.isnan(holdings.promoter_change_at(holdings.promoter_change_of(gap, ("INE000",), dates), t)["promoter_change"][0])
    undated = [{**r, "filed_on": None} for r in rows]
    assert np.isnan(holdings.promoter_change_at(holdings.promoter_change_of(undated, ("INE000",), dates), t)["promoter_change"][0])


def test_a_change_stands_for_two_quarters_then_goes_stale():
    dates = calendar()
    got = holdings.promoter_change_of(filings("INE000", [60.0, 59.0]), ("INE000",), dates)
    first = int(np.searchsorted(np.array(dates), (date(2023, 6, 30) + timedelta(days=30)).isoformat(), side="right"))  # the first day it is readable
    assert np.isfinite(holdings.promoter_change_at(got, first + holdings.MAX_AGE)["promoter_change"][0])
    assert np.isnan(holdings.promoter_change_at(got, first + holdings.MAX_AGE + 5)["promoter_change"][0])


# -- delivery

def test_the_delivery_reading_is_the_mean_share_of_the_last_twenty_days_and_needs_ten_of_them():
    d = np.full((60, 3), nan)
    d[:, 0] = np.linspace(20, 80, 60)
    d[45:, 1] = 50.0  # 15 days of the last 20
    d[55:, 2] = 50.0  # only 5
    got = delivery.delivery_at(d, 59)
    assert got[0] == pytest.approx(np.mean(d[40:60, 0])) and got[1] == pytest.approx(50.0) and np.isnan(got[2])


# -- the families

def shadow(name):
    return next(f for f in families.FAMILIES if f.name == name)


def test_both_shadow_only_families_are_registered_and_never_count_even_when_flagged_to():
    assert {f.name for f in families.FAMILIES if f.shadow_only} == {"promoter_holding_change", "delivery"}
    assert all(not f.counts for f in families.FAMILIES if f.shadow_only)
    forced = [framework.Family("momentum", ()), framework.Family("delivery", (), counts=True, shadow_only=True)]
    assert counting_of(forced) == ("momentum",)
    assert framework.standing(forced, ["momentum", "delivery"]) == ("momentum",)


def panel(n):
    dates = calendar()
    p = method.Panel(dates, [f"INE{i:03d}" for i in range(n)], np.full((DAYS, n), 100.0), np.full((DAYS, n), 5e7), np.full(DAYS, 1000.0))
    p.close *= np.exp(np.cumsum(np.random.default_rng(3).normal(0, 0.003, p.close.shape), axis=0))
    p.delivery = np.tile(np.linspace(30, 70, n), (DAYS, 1))  # the higher the stock, the larger its delivery share
    return p


def test_the_families_score_the_stocks_the_filings_and_the_file_say_a_bigger_stake_and_delivery_higher():
    n = 12
    p = panel(n)
    rows = [r for i in range(n) for r in filings(f"INE{i:03d}", [50.0, 50.0, 50.0 + i - 5])]  # the stake grows more the higher the stock
    ctx = families.context_of({}, p, [""] * n, np.full(DAYS, nan), shareholdings=rows)
    inputs = families.inputs_for(ctx, day_of(p.dates, date(2024, 1, 15)))
    gated = {**inputs, "liq": np.full(n, 5e7)}
    change = framework.family_score(shadow("promoter_holding_change"), gated, [""] * n, min_size=1)
    share = framework.family_score(shadow("delivery"), gated, [""] * n, min_size=1)
    assert np.all(np.diff(change) >= 0) and change[-1] > change[0] and np.all(np.diff(share) > 0)


def test_no_shareholding_and_no_delivery_file_leave_both_families_without_a_score():
    n = 12
    p = panel(n)
    p.delivery = None
    inputs = families.inputs_for(families.context_of({}, p, [""] * n, np.full(DAYS, nan)), 500)
    assert np.isnan(inputs["promoter_change"]).all() and np.isnan(inputs["delivery"]).all()


def test_a_shadow_only_score_is_kept_on_the_row_and_never_in_its_score():
    scores = {"momentum": np.array([0.2, 0.8]), "delivery": np.array([0.9, 0.1])}
    out = rows_of([("A", "A"), ("B", "B")], None, scores, ("momentum", "delivery"), None)
    assert [r.score for r in out] == [0.2, 0.8] and set(out[0].contributions) == {"momentum"}
    assert out[0].shadow == {"delivery": 0.9}
