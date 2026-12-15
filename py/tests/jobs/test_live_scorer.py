"""live_scorer (GLOSSARY: Live scorer): one score per call and window, once the window has ended; a rerun writes none twice; scores outlive a rebuild
of the derived data; the TRI past the file's last day comes from `index_levels`. Seam: the platform's `run` over built tables (prices, calls, index
levels, a TRI file), then the model tables and the `record` screen it leaves. No network, no real data."""
import json
from datetime import date, timedelta

import pytest

from stockpilot.jobs import corporate_actions, indices, live_scorer, prices_nse
from stockpilot.platform import Job, calls_history, run
from stockpilot.platform.publish import MODEL_TAG, publish_table, read_table
from stockpilot.platform.releases import DirReleases

DAYS = 90


def calendar() -> list[date]:
    out, d = [], date(2026, 1, 5)
    while len(out) < DAYS:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


CAL = calendar()
LAST = CAL[-1].isoformat()
INDEX_GROWTH = 1.001  # the Nifty 50's close a day
TRI_DAYS = 20  # the TRI file covers only the first days; index_levels carries it from there


def px(i: int, per_day: float, start: float = 100.0) -> float:
    return start * per_day**i


def bar(isin, symbol, day, close, prev, series="EQ"):
    return {**{c: 1.0 for c in prices_nse.OUTPUT.columns}, "isin": isin, "symbol": symbol, "series": series, "exchange": "NSE", "date": day,
            "close": close, "prev_close": prev, "volume": 1000, "trades": 1}


def stock_bars(isin, symbol, per_day, days):
    return [bar(isin, symbol, d, px(i, per_day), px(max(i - 1, 0), per_day)) for i, d in enumerate(days)]


def call(isin, symbol, day, chance=0.7, base_rate=0.5, verdict="Buy", horizon=63):
    return calls_history.row(date=day, isin=isin, symbol=symbol, exchange="NSE", kind="forecast", horizon_days=horizon, verdict=verdict,
                             chance=chance, base_rate=base_rate)


@pytest.fixture
def world(tmp_path, monkeypatch):
    """Three stocks over `DAYS` days: UP (+0.5% a day), DOWN (-0.5%), GONE (+0.5% until it delists after day 29). The index rises 0.1% a day
    with no dividend yield; the TRI file knows its first `TRI_DAYS` days."""
    store = DirReleases(tmp_path)
    prices = stock_bars("INEUP", "UP", 1.005, CAL) + stock_bars("INEDOWN", "DOWN", 0.995, CAL) + stock_bars("INEGONE", "GONE", 1.005, CAL[:30])
    publish_table(store, prices_nse.OUTPUT, prices)
    levels = [{**{c: None for c in indices.COLUMNS}, "date": d, "index": "Nifty 50", "close": px(i, INDEX_GROWTH, 20000.0), "div_yield": 0.0} for i, d in enumerate(CAL)]
    publish_table(store, indices.OUTPUT, levels)
    tri = tmp_path / "tri.csv"
    tri.write_text("date,tri,ntr\n" + "".join(f"{d},{px(i, INDEX_GROWTH, 1000.0)},\n" for i, d in enumerate(CAL[:TRI_DAYS])))
    monkeypatch.setattr(live_scorer, "TRI_CSV", tri)
    return store


def score(store, end=LAST):
    reports = run([Job.from_module("live_scorer", live_scorer)], releases=store, end=end)
    assert all(r.ok for r in reports), [r.error for r in reports]
    return {(r["call_id"], r["window_days"]): r for r in read_table(store, "call_scores")}


def make_calls(store, *calls):
    publish_table(store, calls_history.CALLS, list(calls))


def test_a_call_whose_window_ended_gets_one_score_with_its_hit_excess_and_brier(world):
    make_calls(world, call("INEUP", "UP", CAL[0], chance=0.8, base_rate=0.5))
    s = score(world)[("NSE:UP:2026-01-05:63", 63)]
    assert s["hit"] == 1 and str(s["date"]) == CAL[63].isoformat() and s["isin"] == "INEUP"
    assert s["stock_ret"] == pytest.approx(1.005**63 - 1) and s["tri_ret"] == pytest.approx(INDEX_GROWTH**63 - 1)
    assert s["excess"] == pytest.approx(s["stock_ret"] - s["tri_ret"])
    assert (s["chance"], s["base_rate"]) == (0.8, 0.5)
    assert s["brier"] == pytest.approx(0.04) and s["base_brier"] == pytest.approx(0.25)  # told 0.8 and it happened; the base rate said 0.5


def test_a_call_that_lost_to_the_index_misses_and_its_brier_is_against_the_chance_told(world):
    make_calls(world, call("INEDOWN", "DOWN", CAL[0], chance=0.8))
    s = score(world)[("NSE:DOWN:2026-01-05:63", 63)]
    assert s["hit"] == 0 and s["excess"] < 0 and s["brier"] == pytest.approx(0.64)


def test_the_one_month_window_is_scored_too_without_a_brier(world):
    make_calls(world, call("INEUP", "UP", CAL[0]))
    got = score(world)
    s = got[("NSE:UP:2026-01-05:63", 21)]
    assert s["hit"] == 1 and str(s["date"]) == CAL[21].isoformat() and s["stock_ret"] == pytest.approx(1.005**21 - 1)
    assert (s["chance"], s["brier"], s["base_brier"]) == (None, None, None)  # the chance was told for 3 months
    assert len(got) == 2


def test_a_window_still_running_gets_no_score_but_the_ended_short_window_does(world):
    make_calls(world, call("INEUP", "UP", CAL[40]))  # its 3 months end on day 103 of the 90 priced
    assert set(score(world)) == {(f"NSE:UP:{CAL[40]}:63", 21)}


def test_a_rerun_writes_no_score_twice_and_a_later_run_only_adds(world):
    make_calls(world, call("INEUP", "UP", CAL[0]), call("INEDOWN", "DOWN", CAL[0]))
    first = score(world)
    files = {n: world.assets(MODEL_TAG)[n].sha256 for n in world.assets(MODEL_TAG) if n.startswith("call_scores.")}
    again = score(world)
    assert again == first and len(first) == 4
    assert {n: world.assets(MODEL_TAG)[n].sha256 for n in world.assets(MODEL_TAG) if n.startswith("call_scores.")} == files
    make_calls(world, call("INEUP", "UP", CAL[1]))  # a later call whose windows ended too
    later = score(world)
    assert len(later) == 6 and all(later[k] == v for k, v in first.items())


def test_scores_survive_a_rebuild_of_the_derived_data(world):
    make_calls(world, call("INEUP", "UP", CAL[0]))
    first = score(world)
    for name in [n for n in world.assets(MODEL_TAG) if n.startswith("payload_")]:
        (world.root / MODEL_TAG / name).unlink()
    again = score(world)
    assert again == first
    body = json.loads(world.get(MODEL_TAG, "payload_record.json"))["sections"]["scores"]["body"]
    assert [w["n"] for w in body["windows"]] == [1, 1]  # the screen is rebuilt from the scores kept


def test_a_stock_that_delists_inside_the_window_is_booked_to_its_last_price(world):
    make_calls(world, call("INEGONE", "GONE", CAL[0]))
    s = score(world)[("NSE:GONE:2026-01-05:63", 63)]
    assert s["stock_ret"] == pytest.approx(1.005**29 - 1)  # its last bar is day 29


def test_a_dividend_adds_to_the_stock_return(world):
    publish_table(world, corporate_actions.OUTPUT, [{**{c: None for c in corporate_actions.COLUMNS}, "isin": "INEUP", "symbol": "UP", "ex_date": CAL[10],
                                                    "kind": "dividend", "subject": "Dividend - Rs 5", "amount": 5.0, "known_from": CAL[10]}], known_from=CAL[10].isoformat())
    make_calls(world, call("INEUP", "UP", CAL[0]))
    s = score(world)[("NSE:UP:2026-01-05:63", 63)]
    assert s["stock_ret"] > 1.005**63 - 1 + 0.03  # Rs 5 on a price near 105 is about 4.7% on top, grown with the stock


def test_the_tri_past_the_files_last_day_is_carried_from_the_index_levels_by_the_settled_formula(world):
    """TRI_t = TRI_{t-1} x (P_t + P_{t-1} x DY_{t-1} / 100 / 365 x days) / P_{t-1}: the file ends on day 19, the window ends on day 63."""
    levels = [{**{c: None for c in indices.COLUMNS}, "date": d, "index": "Nifty 50", "close": px(i, INDEX_GROWTH, 20000.0), "div_yield": 1.46} for i, d in enumerate(CAL)]
    publish_table(world, indices.OUTPUT, [{**r, "date": r["date"]} for r in levels])
    make_calls(world, call("INEUP", "UP", CAL[0]))
    s = score(world)[("NSE:UP:2026-01-05:63", 63)]
    tri = px(TRI_DAYS - 1, INDEX_GROWTH, 1000.0)  # the file's last day
    for i in range(TRI_DAYS, 64):
        p0, p1 = px(i - 1, INDEX_GROWTH, 20000.0), px(i, INDEX_GROWTH, 20000.0)
        tri *= (p1 + p0 * 1.46 / 100 / 365 * (CAL[i] - CAL[i - 1]).days) / p0
    assert s["tri_ret"] == pytest.approx(tri / 1000.0 - 1)
    assert s["tri_ret"] > INDEX_GROWTH**63 - 1  # the dividends are in it


def test_the_scorecard_reader_gives_each_call_its_scores_and_a_call_with_none_an_empty_list(world):
    make_calls(world, call("INEUP", "UP", CAL[0]), call("INEUP", "UP", CAL[80]))
    score(world)
    got = {str(c["date"]): c["scores"] for c in calls_history.scorecard(world)}
    assert [s["window_days"] for s in got[CAL[0].isoformat()]] == [21, 63] and got[CAL[80].isoformat()] == []


def test_the_record_screen_shows_hit_share_excess_and_a_reliability_table_from_the_scores(world):
    make_calls(world, call("INEUP", "UP", CAL[0], chance=0.8), call("INEUP", "UP", CAL[1], chance=0.75), call("INEDOWN", "DOWN", CAL[0], chance=0.7),
               call("INEDOWN", "DOWN", CAL[1], chance=0.2))
    score(world)
    body = json.loads(world.get(MODEL_TAG, "payload_record.json"))["sections"]["scores"]["body"]
    assert body["as_of"] == LAST
    three, one = body["windows"]
    assert (three["window_days"], three["months"], three["n"], three["standing"]) == (63, 3, 4, "too_early")
    assert three["hit_share"] == 0.5 and three["mean_excess"] == pytest.approx(
        sum(r["excess"] for r in read_table(world, "call_scores") if r["window_days"] == 63) / 4)
    assert three["brier"] == pytest.approx((0.04 + 0.0625 + 0.49 + 0.04) / 4) and three["base_brier"] == pytest.approx((0.25 + 0.25 + 0.25 + 0.25) / 4)
    assert [(b["from"], b["n"], b["happened"]) for b in three["reliability"]] == [(0.2, 1, 0.0), (0.7, 2, 0.5), (0.8, 1, 1.0)]
    assert three["reliability"][1]["said"] == pytest.approx(0.725)
    assert (one["window_days"], one["n"], one["brier"], one["reliability"]) == (21, 4, None, [])  # no chance was told for 1 month
    assert len(body["recent"]) == 8 and body["recent"][0]["scored_on"] >= body["recent"][-1]["scored_on"]


def test_a_store_with_no_score_yet_still_builds_an_honest_record_screen(world):
    make_calls(world, call("INEUP", "UP", CAL[85]))
    score(world)
    body = json.loads(world.get(MODEL_TAG, "payload_record.json"))["sections"]["scores"]["body"]
    assert [(w["window_days"], w["n"], w["standing"], w["hit_share"]) for w in body["windows"]] == [(63, 0, "too_early", None), (21, 0, "too_early", None)]
    assert body["recent"] == [] and body["as_of"] == LAST
