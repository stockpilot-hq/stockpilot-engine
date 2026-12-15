"""rank: the method framework (ADR 0016) with the momentum Family, ranking the stocks the exchange traded at least 1 crore of on the
newest day. Seams: the framework's rules as tables of numbers, and the Job through the platform's `run` on the real recordings
(30 stocks, 394 trading days to 3 Dec 2026). No network."""
import dataclasses
import io
import json
import re
import shutil

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import rank
from stockpilot.platform.stock_panel import IDEAS_TOP
from stockpilot.jobs.rank import framework
from stockpilot.analysis import method
from stockpilot.platform import Job
from stockpilot.platform.publish import ModelReader, is_in, read_table
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import current_screens, publish

DAY = "2026-12-03"
nan = float("nan")


# -- the framework: rank-normalised within sector, equal votes, a liquidity gate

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
              "liq": np.array([2e7, 2e7, 9_999_999.0, 1e7, 2e7, nan, 2e7])}
    inputs["mom12"][4] = nan
    scored = rank.score_stocks(inputs, [""] * n, rank.FAMILIES[:1])  # the momentum Family
    assert np.isnan(scored[[2, 4, 5]]).all() and np.isfinite(scored[[0, 1, 3, 6]]).all()  # exactly one crore passes


# -- the Job on the real recordings

def prices(store):
    return read_table(store, "prices_raw")


@pytest.fixture(scope="module")
def built(real_run):
    store, reports = real_run
    assert reports["rank"].ok, reports["rank"].error
    body = rank.SECTIONS[0].build([], ModelReader(store))
    return store, body, rank.SECTIONS[1].build(ModelReader(store))


def adjusted(store, symbol):
    """The recorded closes with the exchange's own ex-date corrections taken out, oldest first."""
    mine = sorted((r for r in prices(store) if r["symbol"] == symbol and r["series"] == "EQ"), key=lambda r: r["date"])
    out = [mine[0]["close"]]
    for r in mine[1:]:
        out.append(out[-1] * r["close"] / r["prev_close"])
    return out


def rows_of(body):
    return body["top"]


def test_the_rank_is_the_same_on_every_run_over_the_recordings(built):
    store, body, _ = built
    assert rank.SECTIONS[0].build([], ModelReader(store)) == body
    assert body["as_of"] == DAY and body["universe"] == 30 and 20 <= body["ranked"] <= 30 and len(body["top"]) == body["ranked"]


def test_the_recorded_day_s_ranking_is_pinned_and_a_stock_with_an_uncorrected_split_is_ranked_on_adjusted_prices(built):
    _, body, _ = built
    symbols = [t["symbol"] for t in body["top"]]
    assert symbols[:3] == ["INDHOTEL", "KOTAKBANK", "ICICIBANK"] and symbols[-1] == "INFY" and body["ranked"] == 30
    assert "KOTAKBANK" in symbols  # its 14 Jan 2026 5:1 split is in the exchange's file with an uncorrected previous close


def test_the_screen_ships_only_the_candidates_not_a_table_of_every_ranked_stock(built):
    _, body, _ = built
    assert set(body) == {"as_of", "universe", "ranked", "families", "sector_strength", "top"}  # no screener table, no sector list


def test_the_candidates_are_the_ranked_stocks_best_first_with_their_figures(built):
    store, body, per_stock = built
    rows = rows_of(body)
    assert len(rows) == body["ranked"] == len(per_stock) and len({r["symbol"] for r in rows}) == len(rows)
    assert [per_stock[r["symbol"]]["rank"] for r in rows] == list(range(1, len(rows) + 1))
    assert rows[0]["close"] > 0 and all(r["name"] and r["isin"].startswith("INE") for r in rows)
    day = {r["symbol"]: r for r in prices(store) if r["series"] == "EQ" and r["date"].isoformat() == DAY}
    for r in rows:
        assert r["close"] == day[r["symbol"]]["close"]
        assert r["prev_close"] == day[r["symbol"]]["prev_close"]  # the exact close before, not a percentage to rebuild it from


def test_momentum_figures_are_the_six_and_twelve_month_rise_skipping_the_last_month_and_the_gap_to_the_year_high(built):
    store, body, _ = built
    by = {r["symbol"]: r for r in rows_of(body)}
    for sym in ("RELIANCE", "TCS"):
        c = adjusted(store, sym)
        assert by[sym]["m12"] == pytest.approx((c[-22] / c[-253] - 1) * 100, abs=0.051)
        assert by[sym]["m6"] == pytest.approx((c[-22] / c[-127] - 1) * 100, abs=0.051)
        assert by[sym]["gap"] == pytest.approx((1 - c[-1] / max(c[-252:])) * 100, abs=0.051)


def test_the_rank_is_the_vote_of_the_counted_families_and_the_shadow_rank_the_vote_of_all(built):
    _, body, per_stock = built
    by_name = {f["name"]: f for f in body["families"]}
    assert list(by_name) == ["momentum", "low_volatility", "near_high", "sector_leader", "sector_tide", "market_mood"]
    # a year of recordings holds too few months to judge a Family: untested, so every graded Family counts until history says otherwise
    assert all(f["status"] == "untested" and f["counted"] and f["ic"] is None and f["months"] < 24 for f in by_name.values())
    scores = [per_stock[t["symbol"]]["score"] for t in body["top"]]
    assert scores == sorted(scores, reverse=True) and all(0 <= x <= 1 for x in scores)
    shadow = [t["shadow"] for t in body["top"]]
    assert shadow == list(range(1, len(shadow) + 1))  # every Family counts, so the shadow rank is the rank


def test_a_family_that_fails_its_past_data_test_votes_in_the_shadow_rank_only(built, monkeypatch):
    store, body, _ = built
    real = rank.backtest.past_test

    def failing_mood(ctx, fams, sector=None):
        return [r if r.name != "market_mood" else dataclasses.replace(r, status="failed") for r in real(ctx, fams, sector)]

    monkeypatch.setattr(rank.backtest, "past_test", failing_mood)
    got = rank.ranking_of(ModelReader(store))
    assert {f["name"]: f["counted"] for f in got["families"]} == {**{f: True for f in ("momentum", "low_volatility", "near_high", "sector_leader", "sector_tide")}, "market_mood": False}
    assert [s["symbol"] for s in got["stocks"]] != [t["symbol"] for t in body["top"]]  # five Families vote, not six
    assert sorted(s["shadow"] for s in got["stocks"]) == list(range(1, len(got["stocks"]) + 1))  # the shadow rank still has all six
    assert [s["symbol"] for s in sorted(got["stocks"], key=lambda s: s["shadow"])] == [t["symbol"] for t in body["top"]]


def test_the_sector_strength_series_is_each_sector_index_over_the_nifty_a_point_a_week(built):
    _, body, _ = built
    ss = body["sector_strength"]
    assert 40 <= len(ss["dates"]) <= 52 and ss["dates"] == sorted(ss["dates"]) and ss["dates"][-1] == DAY
    names = [s["name"] for s in ss["series"]]
    assert {"Nifty IT", "Nifty FMCG", "Nifty Financial Services"} <= set(names) and len(names) == len(set(names))
    for s in ss["series"]:
        assert len(s["rs"]) == len(ss["dates"]) and next(x for x in s["rs"] if x is not None) == 100.0  # rebased to 100 at its first day
    known = [s["m6"] for s in ss["series"] if s["m6"] is not None]
    assert known == sorted(known, reverse=True) and len(known) >= 8  # strongest first


def test_the_ideas_screen_carries_the_top_forty_each_with_one_plain_sentence(built):
    _, body, _ = built
    top = body["top"]
    assert IDEAS_TOP == 60 and 20 <= len(top) <= IDEAS_TOP
    for t in top:
        why = t["why"]
        assert re.search("[ঀ-৿]", why["bn"]) and why["en"].endswith(".") and why["en"].count(".") == 1
        assert set(re.findall(r"\d+(?:\.\d+)?", why["bn"])) <= set(re.findall(r"\d+(?:\.\d+)?", why["en"])), why


def test_the_ideas_screen_and_a_rank_for_every_ranked_stock_are_kept_for_the_screens(real_run, built):
    store, _, per_stock = built
    job = Job.from_module("rank", rank)
    assert publish(store, job, [], lambda: "2026-12-04T07:40:00+05:30") == 1 + len(per_stock)
    screens = current_screens(store)
    ranked = {s: e["rank"] for screen in screens.values() if screen["key"].startswith("stock-") for s, e in screen["body"]["stocks"].items() if "rank" in e}
    assert set(ranked) == set(per_stock) and all(r["as_of"] == DAY for r in ranked.values())
    assert screens["ideas"]["body"]["sections"]["ranking"]["ranked"] == len(per_stock)


def test_a_full_market_still_fits_one_screen_under_200_kb(built):
    _, body, _ = built
    dump = lambda x: len(json.dumps(x, ensure_ascii=False, separators=(",", ":")))  # noqa: E731
    assert dump(body["top"]) / len(body["top"]) * IDEAS_TOP + dump(body["families"]) + dump(body["sector_strength"]) < 200_000  # the screen is the top 60, not every ranked stock


def test_the_job_names_what_it_reads_and_runs_after_it(real_run):
    assert rank.AFTER == ("prices_nse", "master", "indices", "flows")
    assert [s.key for s in rank.SECTIONS] == ["ideas", "stock"] and [s.section for s in rank.SECTIONS] == ["ranking", "rank"]
    assert method.rank01(np.array([3.0, 1.0, 2.0])).tolist() == [1.0, 0.0, 0.5]  # the percentile the framework builds on


# -- a model table with no file reads as all-null columns, which must filter as matching nothing, never raise (the morning run's ArrowTypeError)

@pytest.mark.parametrize("gone", ["index_levels", "master", "prices_raw"])
def test_a_ranking_over_a_store_missing_a_table_does_not_fail(built, tmp_path, gone):
    shutil.copytree(built[0].root, tmp_path, dirs_exist_ok=True)
    for p in (tmp_path / "model").glob(f"{gone}.*parquet"):
        p.unlink()
    got = rank.ranking_of(ModelReader(DirReleases(tmp_path)))
    assert (gone == "index_levels") == bool(got["stocks"])  # no sector indices still ranks; no stocks or master list ranks nothing
    assert got["sector_strength"]["series"] == []


def test_a_filter_by_values_over_an_all_null_column_matches_nothing():
    t = pa.table({"x": pa.nulls(3)})
    assert is_in(t["x"], ["a"]).to_pylist() == [False] * 3
    assert is_in(pa.chunked_array([["a", None, "b"]]), ["a"]).to_pylist() == [True, False, False]
