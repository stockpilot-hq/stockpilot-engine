"""The calls history (ADR 0024): every day's calls and their scores, one file per date in the model store. Seams: the rows a
day's bodies become, the scorecard reader, and the one-step copy of the old D1 calls tables on a local D1 (the real migrations
applied to a SQLite file). No network."""
import sqlite3
from pathlib import Path

import pytest

from stockpilot.jobs.stock_call import calls as call_text
from stockpilot.platform import calls_history as history
from stockpilot.platform.publish import MODEL_TAG, publish_table, read_table
from stockpilot.platform.releases import DirReleases

REPO = Path(__file__).resolve().parents[3]
MASTER = [{"isin": "INE001", "kind": "stock", "nse_symbol": "AAA", "symbol_spans": ["AAA|2020-01-01|2026-12-31"]},
          {"isin": "INE002", "kind": "stock", "nse_symbol": "BBB", "symbol_spans": ["BBB|2020-01-01|2026-12-31"]}]
DAY1, DAY2 = "2026-12-03", "2026-12-04"


def forecast(symbol, day, chance=0.63):
    return call_text.call_body(symbol, day, chance, (90.0, 100.0, 120.0), 800, 0.5)


def test_a_forecast_body_becomes_one_row_keyed_by_isin_with_everything_it_said():
    [r] = history.forecast_rows({"AAA": forecast("AAA", DAY1)}, MASTER)
    assert (r["date"], r["isin"], r["symbol"], r["exchange"], r["kind"], r["horizon_days"]) == (DAY1, "INE001", "AAA", "NSE", "forecast", 63)
    assert (r["verdict"], r["chance"], r["could_rise_to"], r["sell_at_once_at"], r["base_cases"]) == ("Buy", 0.63, 120.0, 90.0, 800)
    assert (r["low"], r["likely"], r["high"], r["limited"]) == (90.0, 100.0, 120.0, 0)
    assert '"why_buy"' in r["sentences_json"]
    assert (r["rank"], r["of"], r["score"]) == (None, None, None)


def test_a_rank_body_becomes_a_rank_row():
    body = {"as_of": DAY1, "symbol": "BBB", "rank": 2, "of": 40, "score": 0.81}
    [r] = history.rank_rows({"BBB": body}, MASTER)
    assert (r["date"], r["isin"], r["kind"], r["rank"], r["of"], r["score"], r["verdict"]) == (DAY1, "INE002", "rank", 2, 40, 0.81, None)


def test_a_symbol_the_master_list_cannot_place_stops_the_job_rather_than_losing_its_call():
    with pytest.raises(RuntimeError, match="ZZZ"):
        history.forecast_rows({"ZZZ": forecast("ZZZ", DAY1)}, MASTER)


def test_two_runs_on_two_days_leave_two_dates_of_calls(tmp_path):
    store = DirReleases(tmp_path)
    for day in (DAY1, DAY2):
        publish_table(store, history.CALLS, history.forecast_rows({"AAA": forecast("AAA", day)}, MASTER))
        publish_table(store, history.CALLS, history.rank_rows({"AAA": {"as_of": day, "symbol": "AAA", "rank": 1, "of": 1, "score": 0.9}}, MASTER))
    assert sorted(n for n in store.assets(MODEL_TAG) if n.startswith("calls.")) == [f"calls.{DAY1}.parquet", f"calls.{DAY2}.parquet"]
    assert sorted((str(r["date"]), r["kind"]) for r in read_table(store, "calls")) == [(DAY1, "forecast"), (DAY1, "rank"), (DAY2, "forecast"), (DAY2, "rank")]


def test_the_scorecard_reader_returns_past_calls_with_their_score(tmp_path):
    store = DirReleases(tmp_path)
    publish_table(store, history.CALLS, history.forecast_rows({"AAA": forecast("AAA", DAY1), "BBB": forecast("BBB", DAY1, 0.3)}, MASTER))
    publish_table(store, history.CALLS, history.forecast_rows({"AAA": forecast("AAA", DAY2)}, MASTER))
    publish_table(store, history.SCORES, [{"date": "2027-03-05", "call_id": f"NSE:AAA:{DAY1}:63", "isin": "INE001", "beat": 1,
                                           "stock_ret": 0.1, "nifty_ret": 0.04, "equal_ret": 0.05}])
    got = history.scorecard(store)
    assert [(c["date"], c["symbol"]) for c in got] == [(DAY2, "AAA"), (DAY1, "AAA"), (DAY1, "BBB")]  # newest first
    by = {(c["date"], c["symbol"]): c["score"] for c in got}
    assert by[(DAY1, "AAA")] == {"beat": 1, "scored_on": "2027-03-05", "stock_ret": 0.1, "nifty_ret": 0.04, "equal_ret": 0.05}
    assert by[(DAY1, "BBB")] is None and by[(DAY2, "AAA")] is None
    assert [c["symbol"] for c in history.scorecard(store, since=DAY2)] == ["AAA"]


# -- the copy of the old D1 tables, on a local D1: the real migrations on a SQLite file

def local_d1(path):
    db = sqlite3.connect(path)
    for name in ("api/src/calls/migrations/20261128190000_calls.sql", "api/src/record/migrations/20261128210000_record.sql"):
        db.executescript((REPO / name).read_text())
    return db


def old_call(db, symbol, day, verdict="Hold", chance=0.5, horizon=63, exchange="NSE"):
    db.execute("insert into calls values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (f"{exchange}:{symbol}:{day}:{horizon}", symbol, exchange, day, verdict, chance, horizon, 240, 0.5, 0.4, 0.57, 900.0, 800.0, 700.0, 1,
                '[{"key":"why_hold"}]', 60, 30, "m1"))


def test_every_d1_call_and_score_is_in_the_history_after_the_copy(tmp_path):
    db = local_d1(tmp_path / "d1.sqlite")
    old_call(db, "AAA", "2026-11-20")
    old_call(db, "AAA", "2026-11-20", horizon=126)
    old_call(db, "BBB", "2026-11-21", "Sell", 0.2)
    old_call(db, "OLDSYM", "2026-11-21")  # a symbol the master list has never heard of
    db.execute("insert into call_scores values ('NSE:AAA:2026-11-20:63', 1, '2027-02-20', 0.12, 0.05, 0.06)")
    db.execute("insert into call_scores values ('NSE:GONE:2026-11-01:63', 0, '2027-02-01', -0.1, 0.02, null)")  # a score whose call is not in the table
    db.commit()
    store = DirReleases(tmp_path / "store")

    report = history.import_d1(store, db, MASTER)

    assert report == {"calls": 4, "scores": 2, "unplaced": ["OLDSYM"]}
    kept = history.scorecard(store)
    assert {(c["date"], c["symbol"], c["horizon_days"]) for c in kept} == {("2026-11-20", "AAA", 63), ("2026-11-20", "AAA", 126),
                                                                         ("2026-11-21", "BBB", 63), ("2026-11-21", "OLDSYM", 63)}
    aaa = next(c for c in kept if (c["symbol"], c["horizon_days"]) == ("AAA", 63))
    assert (aaa["isin"], aaa["verdict"], aaa["chance"], aaa["base_cases"], aaa["sell_line"], aaa["buy_line"], aaa["could_rise_to"],
            aaa["would_buy_at"], aaa["sell_at_once_at"], aaa["limited"], aaa["similar_n"], aaa["similar_beat"], aaa["model_version"]) == \
           ("INE001", "Hold", 0.5, 240, 0.4, 0.57, 900.0, 800.0, 700.0, 1, 60, 30, "m1")
    assert aaa["sentences_json"] == '[{"key":"why_hold"}]' and aaa["score"]["beat"] == 1 and aaa["score"]["stock_ret"] == 0.12
    assert next(c for c in kept if c["symbol"] == "OLDSYM")["isin"] == ""
    scores = {r["call_id"]: r for r in read_table(store, "call_scores")}
    assert set(scores) == {"NSE:AAA:2026-11-20:63", "NSE:GONE:2026-11-01:63"} and scores["NSE:GONE:2026-11-01:63"]["equal_ret"] is None
    assert str(scores["NSE:AAA:2026-11-20:63"]["date"]) == "2027-02-20" and scores["NSE:AAA:2026-11-20:63"]["isin"] == "INE001"


def test_copying_twice_adds_nothing(tmp_path):
    db = local_d1(tmp_path / "d1.sqlite")
    old_call(db, "AAA", "2026-11-20")
    store = DirReleases(tmp_path / "store")
    history.import_d1(store, db, MASTER)
    puts = store.puts
    history.import_d1(store, db, MASTER)
    assert store.puts == puts


def test_the_history_tables_key_stocks_by_isin():
    from stockpilot.platform.stock_key import stock_key_problem

    assert [stock_key_problem(o) for o in (history.CALLS, history.SCORES)] == [None, None]
