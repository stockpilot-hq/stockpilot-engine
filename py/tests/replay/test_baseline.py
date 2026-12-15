"""The baseline (GLOSSARY: Replay): today's rank measured by the Replay. Seams: `extend_tri` (rows in, the index out), `todays_rank` through `replay`
(built tables in, the measure out) and `render` (the measure in, the comment's table out). No network, no real data, never the made-up seed."""
from datetime import date, timedelta

import numpy as np

from stockpilot.replay import Bin, Inputs, Measure, Stock, YearMeasure, replay
from stockpilot.replay.baseline import render, todays_rank
from stockpilot.replay.inputs import extend_tri


def test_the_tri_is_extended_past_its_last_day_by_the_settled_formula():
    # TRI_t = TRI_{t-1} x (P_t + P_{t-1} x DY_{t-1} / 100 / 365 x days) / P_{t-1}, days the calendar days between the two closes
    index = [{"date": date(2026, 12, 11), "close": 100.0, "div_yield": 1.46}, {"date": date(2026, 12, 14), "close": 101.0, "div_yield": 1.46},
             {"date": date(2026, 12, 15), "close": 100.0, "div_yield": 0.73}]
    out = extend_tri({"2026-12-10": 990.0, "2026-12-11": 1000.0}, index)
    assert round(out["2026-12-14"], 6) == 1010.12  # 1000 x (101 + 100 x 1.46 / 100 / 365 x 3) / 100
    assert round(out["2026-12-15"], 4) == 1000.1592  # the day before's yield (1.46), one day: 1010.12 x (100 + 101 x 1.46 / 100 / 365) / 101
    assert out["2026-12-11"] == 1000.0 and out["2026-12-10"] == 990.0  # the file's own days are never rewritten


def test_a_tri_that_already_covers_every_index_day_is_left_alone():
    index = [{"date": date(2026, 12, 11), "close": 100.0, "div_yield": 1.0}]
    assert extend_tri({"2026-12-11": 1000.0}, index) == {"2026-12-11": 1000.0}


DAYS = 1000


def _calendar():
    out, d = [], date(2020, 1, 1)
    while len(out) < DAYS:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def _market(drift_of):
    """Forty stocks of one volatility whose daily drift is `drift_of(i)`, over a market with small random moves of its own."""
    rng = np.random.default_rng(7)
    cal = _calendar()
    market = np.cumprod(1 + 0.0002 + rng.normal(0, 0.005, DAYS))
    stocks = []
    for i in range(40):
        close = 100 * np.cumprod(1 + drift_of(i) + rng.normal(0, 0.01, DAYS))
        rows = [{"isin": f"S{i:02d}", "date": d, "series": "EQ", "open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "prev_close": p, "volume": 1, "turnover": 5e7}
                for d, c, p in zip(cal, close, [close[0], *close])]
        stocks.append(Stock(f"S{i:02d}", rows))
    return Inputs.of(stocks, {d.isoformat(): 1000 * m for d, m in zip(cal, market)})


def test_today_s_rank_puts_steady_risers_on_top_so_the_top_beats_the_index():
    m = replay(_market(lambda i: (i - 20) * 0.0004), todays_rank({}), first_year=2023, top=5, floor=1e7)
    y = m.years[2023]
    assert y.days > 0 and y.excess63 > 0 and y.hit63 > 0.5 and y.ic63 > 0
    assert len(y.bins) == 10 and y.unclassified == 1.0  # no master names a sector here


def test_today_s_rank_has_no_edge_when_no_stock_differs_from_another():
    m = replay(_market(lambda i: 0.0), todays_rank({}), first_year=2023, top=5, floor=1e7)
    assert abs(m.years[2023].excess63) < 0.05  # the 63-day spread of a random pick: noise, not an edge


def test_the_comment_table_shows_every_measure_by_year():
    bins = [Bin(10, 0.5, 0.01)] * 10
    year = YearMeasure(2012, 12, 0.034, 0.012, 0.56, 0.52, 0.021, 0.40, 0.25, bins)
    text = render(Measure("rank", {2012: year}))
    assert "| 2012 | 12 | +3.4% | +1.2% | 56% | 52% | +0.021 | 40% | 25% |" in text
    assert text.count("| 2012 |") == 3  # the main table and the two reliability tables (hit share, mean excess)
    assert "| 50% | 50% | 50% | 50% | 50% | 50% | 50% | 50% | 50% | 50% |" in text
