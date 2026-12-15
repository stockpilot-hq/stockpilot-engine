"""The calls history (ADR 0024): every day's calls and their scores, one file per date in the model store. Seams: the rows a
day's bodies become, the scorecard reader, and the one-step copy of the old D1 calls tables on a local D1 (the real migrations
applied to a SQLite file). No network."""
import sqlite3
from datetime import date
from pathlib import Path

import pytest
from helpers import list_stocks

from stockpilot.jobs import forecast as forecast_job, prices_nse
from stockpilot.platform.stock_panel import identity_by_symbol
from stockpilot.analysis import calls as call_text
from stockpilot.platform import calls_history as history
from stockpilot.platform.publish import MODEL_TAG, ModelReader, publish_table, read_table
from stockpilot.platform.releases import DirReleases

REPO = Path(__file__).resolve().parents[3]
MASTER = [{"isin": "INE001", "kind": "stock", "nse_symbol": "AAA", "symbol_spans": ["AAA|2020-01-01|2026-12-31"]},
          {"isin": "INE002", "kind": "stock", "nse_symbol": "BBB", "symbol_spans": ["BBB|2020-01-01|2026-12-31"]}]
DAY1, DAY2 = "2026-12-03", "2026-12-04"


def priced(store, *pairs, day=DAY1, listed=True, kind="stock", exchange="NSE", series="EQ"):
    """A store whose `prices_raw` holds one price row per (symbol, ISIN), each on the master list as a stock (or `kind`) unless `listed` is false."""
    rows = [{**{c: 1.0 for c in prices_nse.OUTPUT.columns}, "isin": isin, "symbol": symbol, "series": series, "exchange": exchange, "date": date.fromisoformat(day),
             "volume": 1, "trades": 1} for symbol, isin in pairs]
    publish_table(store, prices_nse.OUTPUT, rows)
    if listed:
        list_stocks(store, *(isin for _, isin in pairs), kind=kind)
    return ModelReader(store)


def score(call_id, day, window=63, chance=0.7):
    """One score row: a hit with 6% excess over the TRI."""
    return {"date": day, "call_id": call_id, "isin": "INE001", "window_days": window, "hit": 1, "stock_ret": 0.1, "tri_ret": 0.04, "excess": 0.06,
            "chance": chance, "base_rate": 0.5 if chance else None, "brier": 0.09 if chance else None, "base_brier": 0.25 if chance else None}


def forecast(symbol, day, chance=0.63):
    return call_text.call_body(symbol, day, chance, 0.8, {"momentum": 0.8}, {"mom12": 0.2}, 800, 0.5)


def test_a_forecast_body_becomes_one_row_keyed_by_isin_with_everything_it_said(tmp_path):
    model = priced(DirReleases(tmp_path), ("AAA", "INE001"))
    [r] = forecast_job.forecast_rows({"AAA": forecast("AAA", DAY1)}, model)
    assert (r["date"], r["isin"], r["symbol"], r["exchange"], r["kind"], r["horizon_days"]) == (DAY1, "INE001", "AAA", "NSE", "forecast", 63)
    assert (r["verdict"], r["chance"], r["base_cases"], r["score"]) == ("Buy", 0.63, 800, 0.8)
    assert (r["low"], r["likely"], r["high"], r["could_rise_to"], r["sell_at_once_at"], r["limited"]) == (None, None, None, None, None, 0)  # the Forecast says no price
    assert '"why_buy"' in r["sentences_json"]
    assert (r["rank"], r["of"]) == (None, None)


def test_a_rank_body_becomes_a_rank_row(tmp_path):
    model = priced(DirReleases(tmp_path), ("BBB", "INE002"))
    body = {"as_of": DAY1, "symbol": "BBB", "rank": 2, "of": 40, "score": 0.81}
    [r] = forecast_job.rank_rows({"BBB": body}, model)
    assert (r["date"], r["isin"], r["kind"], r["rank"], r["of"], r["score"], r["verdict"]) == (DAY1, "INE002", "rank", 2, 40, 0.81, None)


def test_a_priced_instrument_the_master_list_lacks_gets_no_call_and_no_rank(tmp_path):
    """A priced symbol the master list does not hold is covered by neither Job, so no call is left unplaced."""
    store = DirReleases(tmp_path)
    model = priced(store, ("AAA", "INE001"))
    priced(store, ("ABSLLIQUID", "INE000E02001"), listed=False)
    assert set(identity_by_symbol(model)) == {"AAA"}


def test_an_etf_on_the_master_list_gets_a_call_and_a_rank_like_a_stock(tmp_path):
    store = DirReleases(tmp_path)
    model = priced(store, ("GOLDETF", "INE000E01010"), kind="etf")
    assert set(identity_by_symbol(model)) == {"GOLDETF"}
    [call] = forecast_job.forecast_rows({"GOLDETF": forecast("GOLDETF", DAY1)}, model)
    assert (call["isin"], call["exchange"]) == ("INE000E01010", "NSE")


def test_a_stock_priced_only_by_bse_is_called_and_ranked_on_bse(tmp_path):
    store = DirReleases(tmp_path)
    model = priced(store, ("ONLYBSE", "INE000B01010"), exchange="BSE", series="B")
    [call] = forecast_job.forecast_rows({"ONLYBSE": forecast("ONLYBSE", DAY1)}, model)
    [rk] = forecast_job.rank_rows({"ONLYBSE": {"as_of": DAY1, "symbol": "ONLYBSE", "rank": 1, "of": 1, "score": 0.9}}, model)
    assert (call["exchange"], rk["exchange"], call["isin"]) == ("BSE", "BSE", "INE000B01010")


def test_a_call_with_no_priced_stock_behind_it_stops_the_job_rather_than_losing_its_call(tmp_path):
    model = priced(DirReleases(tmp_path), ("AAA", "INE001"))
    with pytest.raises(RuntimeError, match="ZZZ"):
        forecast_job.forecast_rows({"ZZZ": forecast("ZZZ", DAY1)}, model)


def test_two_runs_on_two_days_leave_two_dates_of_calls(tmp_path):
    store = DirReleases(tmp_path)
    model = priced(store, ("AAA", "INE001"))
    for day in (DAY1, DAY2):
        publish_table(store, history.CALLS, forecast_job.forecast_rows({"AAA": forecast("AAA", day)}, model))
        publish_table(store, history.CALLS, forecast_job.rank_rows({"AAA": {"as_of": day, "symbol": "AAA", "rank": 1, "of": 1, "score": 0.9}}, model))
    assert sorted(n for n in store.assets(MODEL_TAG) if n.startswith("calls.") and n.endswith(".parquet")) == [f"calls.{DAY1}.parquet", f"calls.{DAY2}.parquet"]
    assert sorted((str(r["date"]), r["kind"]) for r in read_table(store, "calls")) == [(DAY1, "forecast"), (DAY1, "rank"), (DAY2, "forecast"), (DAY2, "rank")]


def test_the_scorecard_reader_returns_past_calls_with_their_score(tmp_path):
    store = DirReleases(tmp_path)
    model = priced(store, ("AAA", "INE001"), ("BBB", "INE002"))
    publish_table(store, history.CALLS, forecast_job.forecast_rows({"AAA": forecast("AAA", DAY1), "BBB": forecast("BBB", DAY1, 0.3)}, model))
    publish_table(store, history.CALLS, forecast_job.forecast_rows({"AAA": forecast("AAA", DAY2)}, model))
    publish_table(store, history.SCORES, [score(f"NSE:AAA:{DAY1}:63", "2027-03-05"), score(f"NSE:AAA:{DAY1}:63", "2027-02-05", window=21, chance=None)])
    got = history.scorecard(store)
    assert [(c["date"], c["symbol"]) for c in got] == [(DAY2, "AAA"), (DAY1, "AAA"), (DAY1, "BBB")]  # newest first
    by = {(c["date"], c["symbol"]): c["scores"] for c in got}
    assert [(s["window_days"], s["scored_on"], s["hit"], s["excess"]) for s in by[(DAY1, "AAA")]] == [(21, "2027-02-05", 1, 0.06), (63, "2027-03-05", 1, 0.06)]
    assert by[(DAY1, "BBB")] == [] and by[(DAY2, "AAA")] == []  # a call whose window has not ended has no score yet
    assert [c["symbol"] for c in history.scorecard(store, since=DAY2)] == ["AAA"]


def test_the_scorecard_keeps_the_mechanical_and_the_model_calls_apart_each_with_its_own_score(tmp_path):
    """#459 (ADR 0028): the model's reads are scored beside the mechanical calls, never mixed into them: every row says which view made it."""
    from stockpilot.jobs import model_read

    store = DirReleases(tmp_path)
    model = priced(store, ("AAA", "INE001"))
    publish_table(store, history.CALLS, forecast_job.forecast_rows({"AAA": forecast("AAA", DAY1)}, model))
    read = {c: None for c in model_read.COLUMNS}
    publish_table(store, model_read.OUTPUT, [{**read, "date": DAY1, "isin": "INE001", "symbol": "AAA", "call": "buy", "chance_pct": 70, "code_call": "watch"}])
    publish_table(store, history.SCORES, [score(f"NSE:AAA:{DAY1}:63", "2027-03-05"), {**score(history.model_call_id("AAA", DAY1), "2027-03-06"), "hit": 0}])
    got = {c["view"]: c for c in history.scorecard(store)}
    assert set(got) == {"mechanical", "model"}
    assert got["mechanical"]["scores"][0]["hit"] == 1 and got["mechanical"]["verdict"] == "Buy"
    assert (got["model"]["call"], got["model"]["chance"], got["model"]["horizon_days"], got["model"]["scores"][0]["hit"]) == ("buy", 0.7, 91, 0)
    assert history.model_call_id("AAA", DAY1) != f"NSE:AAA:{DAY1}:91"
    assert [c["view"] for c in history.scorecard(store, view="model")] == ["model"]


# -- the copy of the old D1 tables, on a local D1: the real migrations on a SQLite file

def local_d1(path):
    db = sqlite3.connect(path)
    for name in ("api/src/analyse/migrations/20261128190000_calls.sql", "api/src/analyse/migrations/20261128210000_record.sql"):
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
    old_call(db, "OLDSYM", "2026-11-21")  # a symbol neither the master list nor any price has ever heard of
    old_call(db, "LIQETF", "2026-11-21")  # an ETF: priced under its own ISIN, not on the master list
    db.execute("insert into call_scores values ('NSE:AAA:2026-11-20:63', 1, '2027-02-20', 0.12, 0.05, 0.06)")
    db.execute("insert into call_scores values ('NSE:GONE:2026-11-01:63', 0, '2027-02-01', -0.1, 0.02, null)")  # a score whose call is not in the table
    db.commit()
    store = DirReleases(tmp_path / "store")
    priced(store, ("LIQETF", "INE000ETF002"), day="2026-11-21")

    report = history.import_d1(store, db, MASTER, history.price_days(store))

    assert report == {"calls": 5, "scores": 2, "unplaced": ["OLDSYM"]}
    kept = history.scorecard(store)
    assert {(c["date"], c["symbol"], c["horizon_days"]) for c in kept} == {("2026-11-20", "AAA", 63), ("2026-11-20", "AAA", 126),
                                                                         ("2026-11-21", "BBB", 63), ("2026-11-21", "OLDSYM", 63), ("2026-11-21", "LIQETF", 63)}
    aaa = next(c for c in kept if (c["symbol"], c["horizon_days"]) == ("AAA", 63))
    assert (aaa["isin"], aaa["verdict"], aaa["chance"], aaa["base_cases"], aaa["sell_line"], aaa["buy_line"], aaa["could_rise_to"],
            aaa["would_buy_at"], aaa["sell_at_once_at"], aaa["limited"], aaa["similar_n"], aaa["similar_beat"], aaa["model_version"]) == \
           ("INE001", "Hold", 0.5, 240, 0.4, 0.57, 900.0, 800.0, 700.0, 1, 60, 30, "m1")
    assert aaa["sentences_json"] == '[{"key":"why_hold"}]' and (aaa["scores"][0]["hit"], aaa["scores"][0]["stock_ret"], aaa["scores"][0]["tri_ret"], aaa["scores"][0]["window_days"]) == (1, 0.12, 0.05, 63)
    assert aaa["scores"][0]["excess"] == pytest.approx(0.07) and aaa["scores"][0]["brier"] == pytest.approx(0.25) and aaa["scores"][0]["base_brier"] == pytest.approx(0.25)
    assert next(c for c in kept if c["symbol"] == "OLDSYM")["isin"] == ""
    assert next(c for c in kept if c["symbol"] == "LIQETF")["isin"] == "INE000ETF002"
    scores = {r["call_id"]: r for r in read_table(store, "call_scores")}
    assert set(scores) == {"NSE:AAA:2026-11-20:63", "NSE:GONE:2026-11-01:63"} and scores["NSE:GONE:2026-11-01:63"]["chance"] is None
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


def test_later_runs_and_the_scorecard_cope_with_imported_calls_that_have_no_isin(tmp_path):
    """The one-step copy keeps a call the master list and the prices cannot place (empty ISIN); a later run appends beside it."""
    db = local_d1(tmp_path / "d1.sqlite")
    old_call(db, "OLDSYM", "2026-11-21")
    old_call(db, "AAA", "2026-11-21")
    db.execute("insert into call_scores values ('NSE:OLDSYM:2026-11-21:63', 1, '2027-02-20', 0.1, 0.05, 0.06)")
    db.commit()
    store = DirReleases(tmp_path / "store")
    history.import_d1(store, db, MASTER, history.price_days(store))
    model = priced(store, ("AAA", "INE001"))
    publish_table(store, history.CALLS, forecast_job.forecast_rows({"AAA": forecast("AAA", DAY1)}, model))
    got = history.scorecard(store)
    assert [(c["date"], c["symbol"], c["isin"]) for c in got] == [(DAY1, "AAA", "INE001"), ("2026-11-21", "AAA", "INE001"), ("2026-11-21", "OLDSYM", "")]
    assert next(c for c in got if c["symbol"] == "OLDSYM")["scores"][0]["hit"] == 1
