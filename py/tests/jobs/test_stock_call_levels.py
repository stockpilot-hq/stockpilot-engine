"""stock_call, #439: the chance model on a long adjusted history, the 3-month range, and the levels that change our view (the price at which
the verdict moves up or down one step). Seams: `calls.step_levels` (a table of cases), `method.forecast` on a built history, and the call
body and calls-table row a Job publishes. The real NSE history is not in CI (the #435 backfill is blocked), so the history here is a built one
of the real shape: years of daily closes for a few dozen stocks, a market factor, and a Nifty. No network."""
import numpy as np
import pytest

from stockpilot.jobs import stock_call
from stockpilot.analysis import method
from stockpilot.jobs.stock_call import calls, forecast_rows
from stockpilot.platform.calls_history import CALLS

DAY = "2026-12-03"
MULTS = np.array([0.8, 0.9, 0.95, 1.05, 1.1, 1.2])  # price now x each: the prices tried


# -- the levels: the nearest tried price on each side where the verdict is one step better or worse

def levels(price, chance, curve):
    return calls.step_levels(price, chance, MULTS, np.array(curve))


def test_the_up_level_is_the_nearest_price_above_where_the_verdict_improves_and_the_down_level_the_nearest_below_where_it_worsens():
    # Hold now (0.46); Watch (0.52) from 1.1 up; Weak (0.40) from 0.95 down
    assert levels(100.0, 0.46, [0.30, 0.38, 0.40, 0.50, 0.52, 0.60]) == (110.0, 95.0)


def test_a_price_that_moves_the_verdict_the_wrong_way_is_not_a_level():
    # Weak now (0.35): at 1.05 the chance is lower (Sell), at 1.1 it is Hold: the up level is 110, and the down level is 80 (Sell)
    assert levels(100.0, 0.35, [0.2, 0.34, 0.35, 0.25, 0.41, 0.6]) == (110.0, 80.0)


def test_the_ends_have_no_level_past_them():
    assert levels(100.0, 0.7, [0.3, 0.55, 0.6, 0.75, 0.8, 0.85]) == (None, 90.0)  # Buy: no up; Watch below from 0.9
    assert levels(100.0, 0.2, [0.1, 0.15, 0.18, 0.3, 0.4, 0.5])[1] is None  # Sell: no down


def test_a_view_that_no_tried_price_moves_has_no_level_on_that_side():
    assert levels(100.0, 0.46, [0.45, 0.45, 0.46, 0.46, 0.47, 0.47]) == (None, None)


def test_a_price_the_model_could_not_score_is_skipped():
    assert levels(100.0, 0.46, [np.nan, 0.38, 0.40, np.nan, 0.52, 0.60]) == (110.0, 95.0)


def test_no_chance_means_no_levels():
    assert calls.step_levels(100.0, None, MULTS, np.full(6, 0.5)) == (None, None)


# -- the call body and the calls-table row carry them

def test_a_call_body_publishes_both_levels_and_a_no_view_publishes_none():
    b = calls.call_body("TCS", DAY, 0.46, (90.0, 100.0, 120.0), 800, 0.5, levels=(110.0, 95.0))
    assert (b["up_at"], b["down_at"]) == (110.0, 95.0)
    n = calls.no_view("TCS", DAY)
    assert (n["up_at"], n["down_at"]) == (None, None)


def test_the_calls_table_has_columns_for_the_levels_and_a_forecast_row_fills_them(monkeypatch):
    assert {"up_at", "down_at"} <= set(CALLS.columns)
    monkeypatch.setattr(stock_call, "identity_by_symbol", lambda model: {"TCS": ("INE000A01010", "NSE")})
    body = calls.call_body("TCS", DAY, 0.46, (90.0, 100.0, 120.0), 800, 0.5, levels=(123.0, 88.0))
    (r,) = forecast_rows({"TCS": body}, None)
    assert (r["up_at"], r["down_at"]) == (123.0, 88.0)


# -- the method on a long built history

def history(n_stocks=60, days=1700, seed=7):
    """`days` trading days (about 6.7 years) of n stocks: a shared market move, each stock's own drift and noise; the Nifty is the market."""
    rng = np.random.default_rng(seed)
    market = rng.normal(0.0004, 0.009, days)
    beta = rng.uniform(0.6, 1.4, n_stocks)
    alpha = rng.normal(0, 0.0004, n_stocks)
    noise = rng.uniform(0.008, 0.02, n_stocks)
    ret = market[:, None] * beta + alpha + rng.normal(0, 1, (days, n_stocks)) * noise
    close = 100 * np.cumprod(1 + ret, axis=0)
    value = rng.uniform(1e6, 1e8, (days, n_stocks))
    dates = [str(d) for d in np.arange(np.datetime64("2020-01-01"), np.datetime64("2020-01-01") + np.timedelta64(days, "D"))]
    return method.Panel(dates, [f"S{i:02d}" for i in range(n_stocks)], close, value, 10_000 * np.cumprod(1 + market))


SETTINGS = method.Settings(min_stocks=50)


@pytest.fixture(scope="module")
def forecast():
    panel = history()
    return panel, method.forecast(panel, SETTINGS)


def test_a_long_history_gives_every_stock_a_chance_a_three_month_range_and_a_curve_of_chances(forecast):
    panel, f = forecast
    assert f is not None and method.refusal(f, SETTINGS) is None and len(f.stocks) == 60
    assert f.cases > 500 and 0 < f.base_rate < 1
    for symbol, (chance, (low, likely, high)) in f.stocks.items():
        assert 0.15 <= chance <= 0.85 and 0 < low <= likely <= high
        assert f.curve[symbol].shape == f.moves.shape and np.isfinite(f.curve[symbol]).any()
    assert method.V2.horizon == 63  # the range is for three months


def test_the_chance_beside_the_price_now_is_close_to_the_chance_now(forecast):
    _, f = forecast
    assert f.moves.min() < 1 < f.moves.max() and 1.0 not in f.moves
    near = int(np.argmin(np.abs(f.moves - 1)))
    for symbol, (chance, _) in list(f.stocks.items())[:10]:
        assert abs(f.curve[symbol][near] - chance) < 0.03


def test_a_stock_moved_to_its_level_price_gets_the_neighbouring_verdict(forecast):
    """Checked against the model itself: put one stock's last close at the published level and ask the fitted model again. The verdict
    there is better (above) or worse (below) than the verdict now."""
    panel, f = forecast
    fitted = method.fit(method.dataset(panel, SETTINGS), SETTINGS)
    t = len(panel.dates) - 1
    order = ["Sell", "Weak", "Hold", "Watch", "Buy"]
    checked = 0
    for i, symbol in enumerate(panel.symbols):
        chance, _ = f.stocks[symbol]
        up, down = calls.step_levels(panel.close[t, i], chance, f.moves, f.curve[symbol])
        for level, step in ((up, 1), (down, -1)):
            if level is None:
                continue
            moved = panel.close.copy()
            moved[t, i] = level
            now = method.rows_at(method.Panel(panel.dates, panel.symbols, moved, panel.value, panel.bench), t)
            at = int(np.flatnonzero(now.stock == i)[0])
            word = calls.verdict(float(fitted.chance(now.X[at:at + 1], now.bucket[at:at + 1])[0]))
            assert (order.index(word) - order.index(calls.verdict(chance))) * step > 0, (symbol, level, word)
            checked += 1
    assert checked >= 20


def test_most_stocks_have_a_level_on_a_side_that_has_a_step(forecast):
    panel, f = forecast
    t = len(panel.dates) - 1
    some = 0
    for i, symbol in enumerate(panel.symbols):
        up, down = calls.step_levels(panel.close[t, i], f.stocks[symbol][0], f.moves, f.curve[symbol])
        some += up is not None or down is not None
    assert some >= 30
