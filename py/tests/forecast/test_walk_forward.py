"""The Forecast as a Replay configuration. Seam: `WalkForward(...).config()` through `replay` over built tables, then `reliability()`: the measure out and
the out-of-sample reliability table out. A market whose stocks differ in steady drift, so the answer is known; no network, no real data."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.forecast.walk_forward import WalkForward
from stockpilot.replay import Config, Inputs, Stock, replay

DAYS = 1700


def calendar():
    out, d = [], date(2020, 1, 1)
    while len(out) < DAYS:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def market(drift_of, thin=()):
    rng = np.random.default_rng(11)
    cal = calendar()
    tri = np.cumprod(1 + 0.0002 + rng.normal(0, 0.005, DAYS))
    stocks = []
    for i in range(40):
        close = 100 * np.cumprod(1 + drift_of(i) + rng.normal(0, 0.01, DAYS))
        rows = [{"isin": f"S{i:02d}", "date": d, "series": "EQ", "open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "prev_close": p, "volume": 1,
                 "turnover": 1e3 if i in thin else 5e7} for d, c, p in zip(cal, close, [close[0], *close])]
        stocks.append(Stock(f"S{i:02d}", rows))
    return Inputs.of(stocks, {d.isoformat(): 1000 * m for d, m in zip(cal, tri)})


def test_steady_risers_on_top_beat_the_index_and_the_chance_is_honest_out_of_sample():
    wf = WalkForward({}, floor=1e7)
    m = replay(market(lambda i: (i - 20) * 0.0004), wf.config(), first_year=2025, top=5, floor=1e7)
    y = m.years[2025]
    assert y.days > 0 and y.excess63 > 0 and y.hit63 > 0.5 and y.ic63 > 0
    table = wf.reliability(first_year=2025)
    assert len(table) == 10 and sum(b.n for b in table) > 100
    assert table[-1].observed > table[0].observed  # the better the score, the more often it beat the index
    for b in table:  # chance told before the year is what the year then showed, within the noise of a few cases a bin
        assert b.predicted == pytest.approx(b.observed, abs=0.25)


def test_a_stock_under_the_floor_is_not_scored_and_a_year_with_no_past_test_has_no_forecast():
    wf = WalkForward({}, floor=1e7)
    seen = []
    inner = wf.config()
    cfg = Config(inner.name, lambda view, end: (lambda day, s=inner.fit(view, end): seen.append(s(day)) or seen[-1]))
    replay(market(lambda i: (i - 20) * 0.0004, thin=(39,)), cfg, first_year=2025, top=5, floor=1e7)
    assert seen and all(np.isnan(s[39]) for s in seen)  # the thin stock (the top by drift) never gets a score
    early = replay(market(lambda i: (i - 20) * 0.0004), WalkForward({}, floor=1e7).config(), first_year=2022, top=5, floor=1e7)
    assert 2022 not in early.years and 2023 not in early.years  # too little past to test any family: none counts, nothing is scored (never a guess)
