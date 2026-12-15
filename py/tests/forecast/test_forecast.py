"""The Forecast (GLOSSARY): the universe on a date and the model tables in, one row per stock out. Seams: `forecast_of(model)` over a model whose tables
are plain row lists, `counting_of` (the registry in, the Factor families that count out) and `fit_calibration` (out-of-sample pairs in, the
chance map out). No network, no real data, never the made-up seed."""
from datetime import date, timedelta

import numpy as np
import pyarrow as pa
import pytest

from stockpilot.forecast.framework import Family
from stockpilot.forecast import MIN_PAIRS, Calibration, counting_of, fit_calibration, forecast_of


class MemoryModel:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name, columns=None, since=None, as_of=None):
        rows = self.tables.get(name, [])
        cols = columns or (list(rows[0]) if rows else [])
        return pa.table({c: [r[c] for r in rows] for c in cols})

    def rows(self, name, columns=None, since=None, as_of=None):
        return self.table(name, columns).to_pylist()


def trading_days(n):
    day, out = date(2025, 1, 1), []
    while len(out) < n:
        if day.weekday() < 5:
            out.append(day)
        day += timedelta(days=1)
    return out


def market(drifts, turnover=None, days=300):
    """One stock per entry of `drifts` (its daily drift), each in the IT industry; `turnover` is a stock's traded value a day (default 5 crore)."""
    rng = np.random.default_rng(3)
    dates = trading_days(days)
    prices, master = [], []
    for s, drift in enumerate(drifts):
        isin, symbol = f"INE00{s:04d}", f"STK{s:02d}"
        master.append({"isin": isin, "name": f"Stock {s}", "industry": "Information Technology", "kind": "stock"})
        close = 100.0 * np.exp(np.cumsum(rng.normal(drift, 0.01, days)))
        for i, d in enumerate(dates):
            prev = close[i - 1] if i else close[i]
            prices.append({"date": d, "isin": isin, "symbol": symbol, "series": "EQ", "exchange": "NSE", "open": close[i], "high": close[i], "low": close[i], "close": float(close[i]),
                           "prev_close": float(prev), "volume": 1000, "turnover": (turnover or {}).get(s, 5e7), "delivery_pct": 40.0})
    nifty = [{"date": d, "index": "Nifty 50", "close": 20000.0 + i} for i, d in enumerate(dates)]
    return MemoryModel({"prices_raw": prices, "master": master, "index_levels": nifty, "flows": [], "surveillance": [], "corporate_actions": []})


DRIFTS = [0.0005 * (s - 6) for s in range(12)]
ALL = ("momentum", "low_volatility", "near_high", "sector_leader", "sector_tide", "market_mood", "earnings_drift", "earnings_surprise", "quality", "value")


def test_every_liquid_stock_has_one_score_and_a_thin_one_has_none():
    rows = forecast_of(market(DRIFTS, turnover={3: 1e5}), counting=ALL)
    assert len(rows) == 12 and len({r.isin for r in rows}) == 12  # one row per stock
    thin = next(r for r in rows if r.symbol == "STK03")
    assert thin.thin and thin.score is None and thin.chance is None and thin.verdict == "No view yet"
    scored = [r for r in rows if not r.thin]
    assert len(scored) == 11 and all(0 <= r.score <= 1 for r in scored)


def test_a_score_is_the_sum_of_the_counting_families_contributions_and_the_rest_stay_in_the_shadow():
    rows = forecast_of(market(DRIFTS), counting=("momentum", "near_high"))
    r = next(r for r in rows if not r.thin)
    assert set(r.contributions) == {"momentum", "near_high"}
    assert r.score == pytest.approx(sum(r.contributions.values()))
    assert "low_volatility" in r.shadow and "momentum" not in r.shadow  # failing families keep their scores outside the vote
    assert {"mom12", "mom6", "near", "vol"} <= set(r.facts)  # the numbers behind them


def test_a_steady_riser_outscores_a_steady_faller():
    rows = {r.symbol: r for r in forecast_of(market(DRIFTS), counting=("momentum",))}
    assert rows["STK11"].score > rows["STK00"].score


def test_a_family_with_no_passed_test_does_not_count():
    # 300 days are too few for any past-data test: every family is untested, so none counts and no stock has a score
    rows = forecast_of(market(DRIFTS))
    assert len(rows) == 12 and all(r.score is None and r.verdict == "No view yet" for r in rows)


def test_only_the_families_the_pass_rule_kept_count():
    assert counting_of() == ("momentum", "sector_leader")  # the Replay's decision of 15 Dec 2026 (spec #641, ticket #681)
    assert counting_of([Family("a", (), counts=False), Family("b", ())]) == ("b",)


# -- the chance

def pairs(n, rate_of):
    """`n` (percentile, hit) pairs, the hit share at a percentile `rate_of(pct)`."""
    rng = np.random.default_rng(5)
    pct = rng.uniform(0, 1, n)
    return pct, rng.uniform(0, 1, n) < rate_of(pct)


def test_the_chance_follows_the_observed_hit_share_of_each_tenth():
    cal = fit_calibration(*pairs(20_000, lambda p: 0.3 + 0.3 * p))
    assert cal.chance(np.array([0.05, 0.5, 0.95])) == pytest.approx([0.315, 0.45, 0.585], abs=0.02)
    assert len(cal.hit) == 10 and sum(cal.n) == 20_000


def test_a_better_score_never_gets_a_lower_chance_and_the_chance_stays_inside_five_to_ninety_five():
    wobble = lambda p: np.where(p < 0.5, 0.5 - 0.3 * p, 0.2 + 0.7 * p)  # a dip in the middle: noise to smooth, not to believe
    cal = fit_calibration(*pairs(20_000, wobble))
    got = cal.chance(np.linspace(0, 1, 101))
    assert np.all(np.diff(got) >= -1e-12) and got.min() >= 0.05 and got.max() <= 0.95
    certain = fit_calibration(np.linspace(0, 1, 1000), np.ones(1000, dtype=bool))
    assert certain.chance(np.array([0.5]))[0] == 0.95


def test_too_few_pairs_give_no_calibration_so_no_chance():
    assert fit_calibration(*pairs(MIN_PAIRS - 1, lambda p: 0.5)) is None
    rows = forecast_of(market(DRIFTS), counting=ALL, calibration=None)
    assert all(r.chance is None for r in rows)


def test_a_calibrated_chance_gives_the_verdict_by_today_s_lines():
    cal = Calibration(hit=(0.2, 0.3, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.8), n=(100,) * 10)
    rows = {r.symbol: r for r in forecast_of(market(DRIFTS), counting=("momentum",), calibration=cal)}
    best, worst = max((r for r in rows.values() if r.score is not None), key=lambda r: r.score), min((r for r in rows.values() if r.score is not None), key=lambda r: r.score)
    assert best.chance > 0.7 and best.verdict == "Buy"
    assert worst.chance < 0.3 and worst.verdict in ("Sell", "Weak")
