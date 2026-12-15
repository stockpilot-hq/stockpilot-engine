"""The method framework (ADR 0016): rank-normalised within sector, equal votes, a liquidity gate. Tables of numbers in, scores out."""
import numpy as np
import pytest

from stockpilot.forecast import families, framework

nan = float("nan")



def test_a_score_is_a_percentile_inside_its_own_sector():
    x = np.arange(10.0)
    sector = ["A"] * 5 + ["B"] * 5
    assert framework.rank_in_sector(x, sector, min_size=5).tolist() == [0, 0.25, 0.5, 0.75, 1] * 2


def test_a_sector_too_small_to_rank_inside_is_ranked_against_every_stock():
    x = np.arange(8.0)
    sector = ["A"] * 6 + ["B"] * 2
    got = framework.rank_in_sector(x, sector, min_size=5)
    assert got[:6].tolist() == [0, 0.2, 0.4, 0.6, 0.8, 1.0]
    assert got[6:].tolist() == pytest.approx([6 / 7, 1.0])  # the whole universe's percentile
    assert framework.rank_in_sector(x, [""] * 8, min_size=5).tolist() == pytest.approx([i / 7 for i in range(8)])


def test_a_stock_with_no_number_has_no_percentile_and_does_not_count_in_its_sector():
    x = np.array([1.0, nan, 3.0, 2.0, 5.0, 4.0])
    got = framework.rank_in_sector(x, ["A"] * 6, min_size=5)
    assert np.isnan(got[1]) and got[[0, 3, 2, 5, 4]].tolist() == [0, 0.25, 0.5, 0.75, 1.0]


def test_methods_in_a_family_weigh_the_same_and_families_vote_equally():
    a = framework.Family("a", (framework.Method("one", lambda i: i["x"]), framework.Method("two", lambda i: -i["x"])))
    b = framework.Family("b", (framework.Method("three", lambda i: i["y"]),))
    inputs = {"x": np.array([1.0, 2.0, 3.0]), "y": np.array([30.0, 10.0, 20.0])}
    sector = [""] * 3
    assert framework.family_score(a, inputs, sector, min_size=1).tolist() == [0.5, 0.5, 0.5]  # opposite methods cancel
    assert framework.vote([framework.family_score(f, inputs, sector, min_size=1) for f in (a, b)]).tolist() == [0.75, 0.25, 0.5]


def test_a_stock_one_method_cannot_score_is_not_scored_by_the_family():
    f = framework.Family("f", (framework.Method("one", lambda i: i["x"]), framework.Method("two", lambda i: i["y"])))
    got = framework.family_score(f, {"x": np.array([1.0, 2.0, 3.0]), "y": np.array([1.0, nan, 3.0])}, [""] * 3, min_size=1)
    assert np.isnan(got[1]) and got[0] < got[2]


def test_ranks_run_from_one_best_first_and_a_tie_goes_to_the_earlier_symbol():
    score = np.array([0.2, 0.9, 0.9, nan, 0.5])
    assert framework.ranks_of(score, ["A", "B", "C", "D", "E"]).tolist() == [4, 1, 2, 0, 3]  # 0: not ranked
    assert framework.ranks_of(score, ["A", "C", "B", "D", "E"]).tolist() == [4, 2, 1, 0, 3]


def test_a_stock_under_the_liquidity_floor_or_without_history_is_not_ranked():
    n = 7
    inputs = {"mom12": np.arange(n, dtype=float), "mom6": np.arange(n, dtype=float), "near": np.arange(n, dtype=float),
              "vol12": np.ones(n), "vol6": np.ones(n), "liq": np.array([2e7, 2e7, 9_999_999.0, 1e7, 2e7, nan, 2e7])}
    inputs["mom12"][4] = nan
    scored = families.score_stocks(inputs, [""] * n, families.FAMILIES[:1])  # the momentum Family
    assert np.isnan(scored[[2, 4, 5]]).all() and np.isfinite(scored[[0, 1, 3, 6]]).all()  # exactly one crore passes


