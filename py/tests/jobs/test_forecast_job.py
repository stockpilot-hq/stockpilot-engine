"""forecast: the Forecast published (ADR 0032). Seam: the Job through the platform's `run` on the real recordings (30 stocks, 394 trading days to
3 Dec 2026) with a fit of the test's own (`conftest.write_fit`: the Replay's decision is not in the recordings). No network."""
import datetime
import json
import re
import shutil

import numpy as np
import pyarrow as pa
import pytest

from stockpilot.analysis import calls
from stockpilot.jobs import forecast
from stockpilot.platform import Job
from stockpilot.platform.publish import ModelReader, is_in, read_table
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import current_screens, publish, stock_screens
from stockpilot.platform.stock_panel import IDEAS_TOP

pytestmark = pytest.mark.usefixtures("a_fit")
DAY = "2026-12-03"
nan = float("nan")


def prices(store):
    return read_table(store, "prices_raw")


@pytest.fixture(scope="module")
def built(real_run):
    store, reports = real_run
    assert reports["forecast"].ok, reports["forecast"].error
    body = forecast.SECTIONS[0].build([], ModelReader(store))
    return store, body, forecast.SECTIONS[2].build(ModelReader(store))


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
    assert forecast.SECTIONS[0].build([], ModelReader(store)) == body
    assert body["as_of"] == DAY and body["universe"] == 30 and 20 <= body["ranked"] <= 30 and len(body["top"]) == body["ranked"]


def test_the_recorded_day_s_ranking_is_pinned_and_a_stock_with_an_uncorrected_split_is_ranked_on_adjusted_prices(built):
    _, body, _ = built
    symbols = [t["symbol"] for t in body["top"]]
    assert symbols[:3] == ["KOTAKBANK", "HAL", "INDHOTEL"] and symbols[-1] == "INFY" and body["ranked"] == 30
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


def test_the_rank_is_the_forecasts_score_and_the_shadow_rank_the_vote_of_every_family(built):
    _, body, per_stock = built
    by_name = {f["name"]: f for f in body["families"]}
    assert list(by_name) == ["momentum", "low_volatility", "near_high", "sector_leader", "sector_tide", "market_mood", "earnings_drift", "earnings_surprise", "quality", "value", "promoter_holding_change", "delivery"]
    assert {n for n, f in by_name.items() if f["counted"]} == {"momentum", "low_volatility", "near_high"}  # the fit's: the Replay's decision, not the recordings'
    scores = [per_stock[t["symbol"]]["score"] for t in body["top"]]
    assert scores == sorted(scores, reverse=True) and all(0 <= x <= 1 for x in scores)
    shadowed = sorted(t["shadow"] for t in body["top"] if t["shadow"])  # the stocks every family scores; the recordings hold quarterly results for five, and four of them also have the balance sheet quality and value read
    assert shadowed == list(range(1, len(shadowed) + 1)) and len(shadowed) == 4


def test_a_family_the_fit_does_not_count_votes_in_the_shadow_rank_only(built, tmp_path, monkeypatch):
    from conftest import write_fit

    store, body, _ = built
    write_fit(tmp_path / "fit.json", counting=("momentum", "low_volatility", "near_high", "market_mood"))
    monkeypatch.setattr(forecast, "FIT", tmp_path / "fit.json")
    got = forecast.ranking_of(ModelReader(store))
    assert {f["name"]: f["counted"] for f in got["families"]}["market_mood"] is True
    assert [s["symbol"] for s in got["stocks"]] != [t["symbol"] for t in body["top"]]  # four families count, not three
    by_shadow = lambda rows: [s["symbol"] for s in sorted((s for s in rows if s["shadow"]), key=lambda s: s["shadow"])]  # noqa: E731
    assert by_shadow(got["stocks"]) == by_shadow(body["top"]) and by_shadow(got["stocks"])  # the shadow rank is the same vote of every family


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


def test_the_ideas_screen_carries_the_candidates_each_with_one_plain_sentence(built):
    _, body, _ = built
    top = body["top"]
    assert IDEAS_TOP == 60 and 20 <= len(top) <= IDEAS_TOP
    for t in top:
        why = t["why"]
        assert re.search("[ঀ-৿]", why["bn"]) and why["en"].endswith(".") and why["en"].count(".") == 1
        assert set(re.findall(r"\d+(?:\.\d+)?", why["bn"])) <= set(re.findall(r"\d+(?:\.\d+)?", why["en"])), why


class Edited(ModelReader):
    """The recorded store with a surveillance list laid on it and some master rows moved to the SME board."""

    def __init__(self, store, on_list=(), sme=()):
        super().__init__(store)
        self.on_list, self.sme = set(on_list), set(sme)

    def rows(self, table, columns=None, since=None, as_of=None):
        rows = super().rows(table, columns, since, as_of)
        if table == "surveillance":
            return [{"date": datetime.date.fromisoformat(DAY), "isin": i, "list": "asm", "stage": "LT ASM Stage I"} for i in self.on_list]
        if table == "master":
            return [{**r, "board": "sme"} if r["isin"] in self.sme else r for r in rows]
        return rows


def test_ideas_leave_out_sme_and_surveillance_stocks_but_still_rank_them(built):
    store, body, per_stock = built
    ranked = body["top"]
    sme, listed = ranked[0], ranked[1]
    got = forecast.SECTIONS[0].build([], Edited(store, on_list=[listed["isin"]], sme=[sme["isin"]]))
    symbols = [t["symbol"] for t in got["top"]]
    assert sme["symbol"] not in symbols and listed["symbol"] not in symbols
    assert symbols == [t["symbol"] for t in ranked if t["symbol"] not in (sme["symbol"], listed["symbol"])]  # the rest keep their order
    assert got["ranked"] == body["ranked"] and set(per_stock) >= {sme["symbol"], listed["symbol"]}  # still ranked, only not an Idea


def test_the_ideas_screen_a_call_and_a_rank_for_every_ranked_stock_are_kept_for_the_screens(real_run, built):
    store, _, per_stock = built
    job = Job.from_module("forecast", forecast)
    assert publish(store, job, [], lambda: "2026-12-04T07:40:00+05:30") == 1 + 30 + len(per_stock)
    screens = current_screens(store)
    ranked = {s: e["rank"] for screen in screens.values() if screen["key"].startswith("stock-") for s, e in screen["body"]["stocks"].items() if "rank" in e}
    assert set(ranked) == set(per_stock) and all(r["as_of"] == DAY for r in ranked.values())
    assert screens["ideas"]["body"]["sections"]["ranking"]["ranked"] == len(per_stock)


def test_a_full_market_still_fits_one_screen_under_200_kb(built):
    _, body, _ = built
    dump = lambda x: len(json.dumps(x, ensure_ascii=False, separators=(",", ":")))  # noqa: E731
    assert dump(body["top"]) / len(body["top"]) * IDEAS_TOP + dump(body["families"]) + dump(body["sector_strength"]) < 200_000  # the screen is the top 60, not every ranked stock


def test_the_job_names_what_it_reads_and_runs_after_it(real_run):
    assert forecast.AFTER == ("prices_nse", "master", "indices", "flows")
    assert [s.key for s in forecast.SECTIONS] == ["ideas", "stock", "stock"] and [s.section for s in forecast.SECTIONS] == ["ranking", "call", "rank"]


# -- a model table with no file reads as all-null columns, which must filter as matching nothing, never raise (the morning run's ArrowTypeError)

@pytest.mark.parametrize("gone", ["index_levels", "master", "prices_raw"])
def test_a_ranking_over_a_store_missing_a_table_does_not_fail(built, tmp_path, gone):
    shutil.copytree(built[0].root, tmp_path, dirs_exist_ok=True)
    for p in (tmp_path / "model").glob(f"{gone}.*parquet"):
        p.unlink()
    got = forecast.ranking_of(ModelReader(DirReleases(tmp_path)))
    assert (gone == "index_levels") == bool(got["stocks"])  # no sector indices still ranks; no stocks or master list ranks nothing
    assert got["sector_strength"]["series"] == []


def test_a_filter_by_values_over_an_all_null_column_matches_nothing():
    t = pa.table({"x": pa.nulls(3)})
    assert is_in(t["x"], ["a"]).to_pylist() == [False] * 3
    assert is_in(pa.chunked_array([["a", None, "b"]]), ["a"]).to_pylist() == [True, False, False]


# -- the call: one per stock, a verdict and chance from the calibration, and the thin-stock outcome

@pytest.fixture(scope="module")
def called(real_run):
    store, _ = real_run
    return {s: b for s, b in forecast.SECTIONS[1].build(ModelReader(store)).items()}


def test_every_stock_has_one_call_and_every_liquid_one_a_score_a_chance_and_the_verdict_the_lines_give(called, built):
    _, body, per_stock = built
    assert len(called) == 30
    for symbol, c in called.items():
        if symbol in per_stock:
            assert 0.05 <= c["chance"] <= 0.95 and c["verdict"] == calls.verdict(c["chance"]) and c["thin"] is False
            assert c["score"] == pytest.approx(per_stock[symbol]["score"], abs=1e-3)
            assert sum(c["contributions"].values()) == pytest.approx(c["score"]) and set(c["contributions"]) == {"momentum", "low_volatility", "near_high"}
            assert c["low"] is None and c["could_rise_to"] is None and c["sell_at_once_at"] is None  # the Forecast says no price
            assert re.search("[ঀ-৿]", c["sentences"][0]["bn"])
        else:
            assert c["verdict"] == "No view yet" and c["chance"] is None and c["score"] is None


def test_a_stock_under_the_liquidity_floor_says_too_thinly_traded_to_forecast_in_both_languages():
    c = calls.call_body("THIN", DAY, None, None, {}, {}, 0, None, thin=True)
    assert (c["verdict"], c["chance"], c["thin"]) == ("No view yet", None, True) and c["sentences"] == [calls.say("why_thin")]
    assert c["sentences"][0]["en"] == "Too thinly traded to forecast." and re.search("[ঀ-৿]", c["sentences"][0]["bn"]) and calls.check(c) is None


def test_the_bundle_holds_one_verdict_and_chance_per_liquid_stock_and_the_shard_the_slow_content(real_run, built):
    store, _ = real_run
    _, _, per_stock = built
    screens = stock_screens(store)
    bundle = screens["bundle"]["body"]["stocks"]
    assert sum(1 for r in bundle.values() if r["chance"] is not None) == len(per_stock)
    shards = {s: e for sc in screens.values() if sc["key"].startswith("stock-") for s, e in sc["body"]["stocks"].items()}
    for symbol in per_stock:
        assert bundle[symbol]["verdict"] in {"Buy", "Watch", "Hold", "Weak", "Sell"} and "chance" not in shards[symbol]["call"] and "verdict" not in shards[symbol]["call"]
        assert set(shards[symbol]["call"]["contributions"]) and shards[symbol]["call"]["facts"]["mom12"] is not None


def test_the_calls_history_holds_a_forecast_and_a_rank_row_per_ranked_stock_and_a_no_view_makes_none(real_run, built):
    store, _ = real_run
    _, _, per_stock = built
    rows = [r for r in read_table(store, "calls") if r["date"].isoformat() == DAY]
    assert sum(r["kind"] == "forecast" for r in rows) == len(per_stock) == sum(r["kind"] == "rank" for r in rows)


def test_with_no_fit_no_stock_has_a_chance_so_none_has_a_view(real_run, tmp_path, monkeypatch):
    monkeypatch.setattr(forecast, "FIT", tmp_path / "missing.json")
    got = forecast.SECTIONS[1].build(ModelReader(real_run[0]))
    assert {c["verdict"] for c in got.values()} == {"No view yet"}


def test_the_verdict_lines_on_the_replays_chances_read_hold_for_all_but_the_lowest_tenth():
    """The settled thresholds (buy 57%, watch 52%, sell 40%) against the chance the Replay's calibration tells (38% to 50%): no stock reads Buy or Watch."""
    assert {calls.verdict(c) for c in np.linspace(0.38, 0.50, 25)} == {"Weak", "Hold"}


def test_the_registry_switch_flips_the_live_score_source_from_the_average_to_the_challenger(built, tmp_path, monkeypatch):
    """The registry's `forecast` entry says where the live score comes from: a challenger that scores low momentum up reverses the order the average gives."""
    import numpy as np

    from stockpilot.forecast import Calibration, ReliabilityBin
    from stockpilot.forecast import challenger as C
    from stockpilot.platform import registry

    store, body, _ = built
    reader = ModelReader(store)
    x = np.random.default_rng(1).random(4000)
    scores = {n: (x if n == C.ANCHOR else np.full(len(x), np.nan)) for n in C.FEATURES}
    fit = C.ChallengerFit(DAY, C.Model.train(C.matrix(scores), 1 - x).dumps(), Calibration((0.45,) * 10, (100,) * 10), (ReliabilityBin(1, 100, 0.45, 0.45),))
    C.save(tmp_path / "challenger.json", fit)
    switched = json.loads(registry.REGISTRY_FILE.read_text())
    switched["forecast"]["score"] = "lightgbm"
    (tmp_path / "jobs.json").write_text(json.dumps(switched))
    assert registry.entries()["forecast"].score == "average" and forecast.ranking_of(reader)["stocks"][0]["symbol"] == body["top"][0]["symbol"]  # the repository's own: the average

    monkeypatch.setattr(forecast, "REGISTRY", tmp_path / "jobs.json")
    monkeypatch.setattr(forecast, "CHALLENGER", tmp_path / "challenger.json")
    got = forecast.ranking_of(reader)["stocks"]
    day = forecast.forecast_day(reader)[0]
    by_symbol = dict(zip(day.ctx.panel.symbols, day.scores["momentum"]))
    shown = [by_symbol[s["symbol"]] for s in got]
    assert np.all(np.diff(shown) >= -1e-6) and [s["symbol"] for s in got] != [t["symbol"] for t in body["top"]]  # worst momentum first: the challenger's order, not the average's
    chances = {c["chance"] for c in forecast.SECTIONS[1].build(reader).values() if c["chance"] is not None}
    assert chances == {0.45}  # the challenger's calibration tells the chance

    monkeypatch.setattr(forecast, "CHALLENGER", tmp_path / "missing.json")
    with pytest.raises(RuntimeError, match="no challenger fit"):
        forecast.ranking_of(reader)  # switched with no fit written is loud, never the average in disguise
