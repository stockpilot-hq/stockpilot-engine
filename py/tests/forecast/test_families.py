"""rank families (ADR 0016, #440): the framework's across-sector Methods and abstaining Families, the market-mood tilt, the sector inputs,
and the past-data test that decides whether a Family counts. Seams: pure numpy on built panels (a planted effect a test can know the
answer to), no network, no store. The 20-year real history is not in CI (the #435 backfill failed), so these prove the machinery, not the edge."""
import numpy as np
import pytest

from stockpilot.forecast import families, framework
from stockpilot.forecast import family_test as backtest
from stockpilot.analysis import method

nan = float("nan")


def planted_panel(n=80, months=70, seed=1, edge=0.1):
    """Random-walk stocks whose daily drift is higher the quieter the stock is: a low-volatility Family has a true edge of `edge`."""
    rng = np.random.default_rng(seed)
    t = 252 + 21 * months + 63 + 1
    sigma = rng.permutation(np.linspace(0.008, 0.03, n))
    drift = (0.03 - sigma) * edge
    close = 100 * np.exp(np.cumsum(drift + sigma * rng.standard_normal((t, n)), axis=0))
    bench = 100 * np.exp(np.cumsum(0.0003 + 0.01 * rng.standard_normal(t)))
    dates = [f"d{i:05d}" for i in range(t)]
    return method.Panel(dates, [f"S{i:03d}" for i in range(n)], close, np.full((t, n), 5e7), bench)


def context(panel, sector_of=None, sector_close=None, flows=None):
    t, n = panel.close.shape
    sc = np.full((t, 0), nan) if sector_close is None else sector_close
    return families.Context(panel, np.full(n, -1) if sector_of is None else sector_of, sc, [f"I{i}" for i in range(sc.shape[1])],
                            np.full(t, nan) if flows is None else flows)


# -- the framework

def test_an_across_method_ranks_every_stock_together_and_ties_share_their_rank():
    f = framework.Family("f", (framework.Method("m", lambda i: i["x"], across=True),), grade="B")
    got = framework.family_score(f, {"x": np.array([1.0, 1, 1, 2, 2, 2])}, ["A"] * 3 + ["B"] * 3, min_size=1)
    assert got.tolist() == pytest.approx([0.2] * 3 + [0.8] * 3)  # not ranked inside its sector, and no tie is favoured by its place


def test_a_family_that_scores_no_stock_does_not_vote():
    assert framework.vote([np.array([0.2, 0.8]), np.array([nan, nan])]).tolist() == [0.2, 0.8]
    assert np.isnan(framework.vote([np.array([0.2, nan]), np.array([0.4, 0.6])])[1])  # one missing stock stays unscored
    assert np.isnan(framework.vote([np.array([nan]), np.array([nan])])).all()


def test_a_skippable_method_leaves_a_stock_it_cannot_score_to_the_others():
    f = framework.Family("f", (framework.Method("a", lambda i: i["a"]), framework.Method("b", lambda i: i["b"], skippable=True)), grade="B")
    inputs = {"a": np.array([1.0, 2, 3, 4]), "b": np.array([nan, 2, 3, 1])}
    got = framework.family_score(f, inputs, [""] * 4, min_size=1)
    assert got[0] == pytest.approx(0.0)  # no `b`: its percentile on `a` alone
    assert got[1:].tolist() == pytest.approx([(1 / 3 + 1 / 2) / 2, (2 / 3 + 1.0) / 2, (1.0 + 0.0) / 2])
    assert np.isnan(framework.family_score(f, {"a": np.array([nan, 2, 3, 4.0]), "b": inputs["b"]}, [""] * 4, min_size=1)[0])  # a Method that is not skippable still leaves it unscored
    assert np.isnan(framework.family_score(f, {"a": np.full(4, nan), "b": np.full(4, nan)}, [""] * 4, min_size=1)).all()


def test_a_family_counts_alongside_another_only_while_that_one_counts():
    fams = [framework.Family("quality", ()), framework.Family("value", (), alongside="quality"), framework.Family("momentum", ())]
    assert framework.standing(fams, ["momentum", "value"]) == ("momentum",)
    assert framework.standing(fams, ["momentum", "quality", "value"]) == ("momentum", "quality", "value")


def test_every_family_is_graded_a_or_b_unless_shadow_only_and_named_once():
    names = [f.name for f in families.FAMILIES]
    assert names == ["momentum", "low_volatility", "near_high", "sector_leader", "sector_tide", "market_mood", "earnings_drift", "earnings_surprise", "quality", "value",
                     "promoter_holding_change", "delivery"]
    assert len(set(names)) == len(names) and {f.grade for f in families.FAMILIES if not f.shadow_only} <= {"A", "B"}
    assert {f.grade for f in families.FAMILIES if f.shadow_only} == {""}  # the pass rule never ran on them


# -- the inputs

def test_the_sector_inputs_are_the_stock_and_its_sector_index_against_the_market():
    p = planted_panel(n=4, months=0)
    t = len(p.dates) - 1
    sector = np.full((t + 1, 1), nan)
    sector[:, 0] = np.exp(np.linspace(0, 0.3, t + 1))
    ctx = context(p, np.array([0, 0, -1, -1]), sector)
    got = families.inputs_for(ctx, t)
    sec6 = sector[t, 0] / sector[t - 126, 0] - 1
    bench6 = p.bench[t] / p.bench[t - 126] - 1
    assert got["tide6"][:2] == pytest.approx([sec6 - bench6] * 2)
    assert got["tide6"][2:].tolist() == [0.0, 0.0]  # no sector index: the sector is the market
    r63 = p.close[t] / p.close[t - 63] - 1
    assert got["lead3"][0] == pytest.approx(r63[0] - (sector[t, 0] / sector[t - 63, 0] - 1))
    assert got["lead3"][2] == pytest.approx(r63[2] - (p.bench[t] / p.bench[t - 63] - 1))


def test_a_day_s_inputs_do_not_see_the_days_after_it():
    p = planted_panel(n=20, months=2)
    t = 252 + 21
    sector = np.exp(np.linspace(0, 0.3, len(p.dates)))[:, None]
    flows = np.full(len(p.dates), 100.0)
    before = families.inputs_for(context(p, np.zeros(20, dtype=int), sector, flows), t)
    p.close[t + 1 :] *= 7.0
    p.bench[t + 1 :] *= 3.0
    sector = sector.copy()
    sector[t + 1 :] *= 5.0
    flows[t + 1 :] = -9e9
    after = families.inputs_for(context(p, np.zeros(20, dtype=int), sector, flows), t)
    assert before.keys() == after.keys()
    for k in before:
        assert np.array_equal(before[k], after[k], equal_nan=True), k


def test_momentum_is_each_rise_divided_by_the_volatility_of_the_days_it_spans_and_a_quiet_riser_beats_a_loud_one():
    p = planted_panel(n=3, months=0)
    t = len(p.dates) - 1
    days = np.arange(t + 1)
    zigzag = lambda amp: np.where(days % 2, amp, -amp)  # noqa: E731
    base = 0.0015 * days  # the same drift for every stock, so the same 12-1 and 6-1 rise before volatility
    p.close[:, 0] = 100 * np.exp(base + zigzag(0.002))  # steady riser
    p.close[:, 1] = 100 * np.exp(base + zigzag(0.03))  # the same rise, loud
    p.close[:, 2] = 100 * np.exp(0.0004 * days + zigzag(0.002))  # quiet but a small rise
    inputs = families.inputs_for(context(p), t)
    assert min(inputs["mom12"][:2]) > 0.3 and inputs["vol12"][1] > 5 * inputs["vol12"][0]  # both rose alike
    c = p.close[t - 252 : t - 20, 0]
    r = c[1:] / c[:-1] - 1  # the 12-1 rise spans the closes from a year to a month ago
    assert inputs["vol12"][0] == pytest.approx(np.std(r, ddof=1))
    momentum = next(f for f in families.FAMILIES if f.name == "momentum")
    got = framework.family_score(momentum, inputs, [""] * 3, min_size=1)
    assert got[0] > got[1] and got[0] > got[2]  # raw momentum would rank the loud stock level with the quiet one


def test_beta_is_the_stock_s_move_for_a_move_of_the_market():
    p = planted_panel(n=3, months=0)
    t = len(p.dates) - 1
    ret = np.diff(np.log(p.bench[t - 125 : t + 1]))
    p.close[t - 125 : t + 1, 0] = 100 * np.exp(np.concatenate([[0], np.cumsum(2 * ret)]))  # a stock that moves twice the market
    p.close[t - 125 : t + 1, 1] = 100 * np.exp(np.concatenate([[0], np.cumsum(-ret)]))
    got = families.inputs_for(context(p), t)["beta"]
    assert got[0] == pytest.approx(2, abs=0.05) and got[1] == pytest.approx(-1, abs=0.05)


def test_the_market_is_in_a_good_mood_when_the_index_trends_up_most_stocks_are_up_and_big_investors_buy():
    n = 40
    p = planted_panel(n=n, months=0)
    t = len(p.dates) - 1
    p.bench[:] = np.linspace(100, 200, t + 1)
    p.close[:] = np.linspace(100, 200, t + 1)[:, None]  # every stock above its 50-day average
    up = families.mood_at(context(p, flows=np.where(np.arange(t + 1) > t - 20, 500.0, nan)), t)
    assert up == pytest.approx(1.0)
    p.bench[:] = np.linspace(200, 100, t + 1)
    p.close[:] = np.linspace(200, 100, t + 1)[:, None]
    down = families.mood_at(context(p, flows=np.where(np.arange(t + 1) > t - 20, -500.0, nan)), t)
    assert down == pytest.approx(-1.0)
    assert families.mood_at(context(p), t) == pytest.approx(-1.0)  # no flows file yet: the other two speak


def test_the_mood_family_favours_the_stocks_that_move_most_in_a_good_market_and_least_in_a_bad_one():
    beta = np.array([0.5, 1.0, 1.5, 2.0])
    mood_family = next(f for f in families.FAMILIES if f.name == "market_mood")
    up = framework.family_score(mood_family, {"mood": np.full(4, 0.8), "beta": beta}, [""] * 4, min_size=1)
    down = framework.family_score(mood_family, {"mood": np.full(4, -0.8), "beta": beta}, [""] * 4, min_size=1)
    assert np.argsort(up).tolist() == [0, 1, 2, 3] and np.argsort(down).tolist() == [3, 2, 1, 0]


# -- the past-data test

LOW_VOL = framework.Family("low_volatility", (framework.Method("quiet", lambda i: -i["vol"]),), grade="B")
HIGH_VOL = framework.Family("high_volatility", (framework.Method("loud", lambda i: i["vol"]),), grade="B")


def test_a_family_with_a_real_edge_passes_and_its_opposite_fails_the_past_data_test():
    ctx = context(planted_panel())
    got = {r.name: r for r in backtest.past_test(ctx, (LOW_VOL, HIGH_VOL))}
    assert got["low_volatility"].status == "passed" and got["low_volatility"].months >= 60
    assert got["low_volatility"].ic > 0.05 and got["low_volatility"].hit > 0.6 and got["low_volatility"].spread > 0
    assert got["high_volatility"].status == "failed" and got["high_volatility"].ic < 0 and got["high_volatility"].spread < 0


def test_a_family_with_noise_only_does_not_pass():
    got = backtest.past_test(context(planted_panel(edge=0.0, seed=4)), (LOW_VOL,))[0]
    assert got.status == "failed"


def test_too_little_history_leaves_a_family_untested_not_failed():
    got = backtest.past_test(context(planted_panel(months=6)), (LOW_VOL,))[0]
    assert got.status == "untested" and got.months < backtest.MIN_MONTHS and got.ic is None


def test_only_a_graded_family_that_did_not_fail_counts():
    r = lambda status: backtest.Result("f", "A", status, 30, 0.1, 0.7, 0.01)  # noqa: E731
    assert [backtest.counted(r(s)) for s in ("passed", "untested", "failed")] == [True, True, False]
    assert not backtest.counted(backtest.Result("f", "", "passed", 30, 0.1, 0.7, 0.01))  # no evidence grade: shadow only
