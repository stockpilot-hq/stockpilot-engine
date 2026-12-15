"""The LightGBM challenger (GLOSSARY: Challenger). Seams: the model on built family scores (a tiny market whose answer is known), the challenger as a Replay
configuration beside the averaged score's over built tables, the decision on unseen years over built measures, and the fit's file. No network, no real data."""
import numpy as np
import pytest
from test_walk_forward import market

from stockpilot.forecast import Calibration, ReliabilityBin
from stockpilot.forecast.challenger import ANCHOR, FEATURES, ChallengerFit, LightGbmWalkForward, Model, decide, load, save
from stockpilot.forecast.walk_forward import WalkForward
from stockpilot.replay import Bin, Measure, YearMeasure, replay


def scores_of(anchor, **others):
    """The families' scores of a few stocks: every family NaN but the ones given."""
    nan = np.full(len(anchor), np.nan)
    return {n: np.asarray(anchor if n == ANCHOR else others.get(n, nan), dtype=float) for n in FEATURES}


def trained(reverse=False):
    """A model fitted on the momentum percentile alone: it scores a stock up by it (down when `reverse`)."""
    rng = np.random.default_rng(3)
    x = rng.random(4000)
    y = 1 - x if reverse else x
    return Model.train(np.column_stack([scores_of(x)[n] for n in FEATURES]), y)


def test_a_model_scores_stocks_by_what_the_families_said_and_not_a_stock_without_the_anchor_family():
    got = trained().score(scores_of([0.1, 0.5, 0.9, np.nan]))
    assert got[0] < got[1] < got[2] and np.isnan(got[3])
    assert trained(reverse=True).score(scores_of([0.1, 0.9]))[0] > trained(reverse=True).score(scores_of([0.1, 0.9]))[1]


def test_a_model_survives_its_text_and_its_contributions_add_up_to_its_score():
    model = trained()
    again = Model.loads(model.dumps())
    s = scores_of([0.2, 0.7, np.nan], quality=[0.4, np.nan, 0.5])
    assert np.allclose(again.score(s), model.score(s), equal_nan=True)
    parts = model.contributions(s)
    assert parts.shape == (3, len(FEATURES))
    ok = np.isfinite(model.score(s))
    assert np.allclose(np.nansum(parts[ok], axis=1), model.score(s)[ok])
    assert np.isnan(parts[1, FEATURES.index("quality")])  # a family that said nothing about a stock has no share of its score


def measure(excess):
    return Measure("m", {y: YearMeasure(y, 12, e, e, 0.5, 0.5, 0.0, 0.5, 0.5, [Bin(1, 0.5, e)] * 10) for y, e in excess.items()})


def test_the_challenger_wins_only_on_years_it_never_saw_and_must_be_better_in_most_of_them():
    avg = measure({2019: 0.02, 2020: 0.02, 2021: 0.02, 2022: 0.02, 2023: 0.02})
    ahead_early = measure({2019: 0.09, 2020: 0.09, 2021: 0.01, 2022: 0.01, 2023: 0.01})
    assert not decide(avg, ahead_early, holdout_from=2021).switch  # a win on the years it was tuned on is no win
    better = measure({2019: 0.0, 2020: 0.0, 2021: 0.05, 2022: 0.03, 2023: 0.03})
    got = decide(avg, better, holdout_from=2021)
    assert got.switch and got.years == (2021, 2022, 2023) and got.challenger > got.average
    one_big_year = measure({2021: 0.20, 2022: 0.01, 2023: -0.01})
    assert not decide(avg, one_big_year, holdout_from=2021).switch  # higher mean, but ahead in one year of three
    assert not decide(avg, measure({2021: 0.05, 2022: 0.03}), holdout_from=2021).switch  # two years prove nothing


def test_the_challenger_fit_keeps_the_model_and_the_chance_it_told(tmp_path):
    fit = ChallengerFit("2026-12-03", trained().dumps(), Calibration((0.4,) * 10, (50,) * 10), (ReliabilityBin(1, 50, 0.4, 0.41),))
    save(tmp_path / "c.json", fit)
    again = load(tmp_path / "c.json")
    assert again == fit and load(tmp_path / "none.json") is None
    s = scores_of([0.3, 0.8])
    assert np.allclose(Model.loads(again.model).score(s), trained().score(s))


def test_the_challenger_in_the_replay_ranks_steady_risers_on_top_and_tells_a_chance_never_fitted_on_its_year():
    inputs = market(lambda i: (i - 20) * 0.0004)
    wf = LightGbmWalkForward({}, floor=1e7)
    m = replay(inputs, wf.config(), first_year=2025, top=5, floor=1e7)
    y = m.years[2025]
    assert m.config == "lightgbm" and y.days > 0 and y.excess63 > 0 and y.ic63 > 0
    table = wf.reliability(first_year=2025)
    assert sum(b.n for b in table) > 100 and table[-1].observed > table[0].observed
    base = WalkForward({}, floor=1e7)
    assert replay(inputs, base.config(), first_year=2025, top=5, floor=1e7).years[2025].days == y.days  # the same days beside the average's


def test_a_year_with_too_little_past_to_learn_from_has_no_challenger_score():
    wf = LightGbmWalkForward({}, floor=1e7)
    m = replay(market(lambda i: (i - 20) * 0.0004), wf.config(), first_year=2022, top=5, floor=1e7)
    assert 2022 not in m.years  # a few hundred cases are too few to fit on: no score, never a guess
