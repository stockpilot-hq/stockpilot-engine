"""indices on the Job platform, replayed from the real recordings of the NSE index closes (N4) after the days' prices.
Seams: the platform's `run` (table + payload section), the payload sink, and the section builder. No network."""
import io
import json
from datetime import date, timedelta

import pyarrow.parquet as pq
from helpers import REAL_ENV

from stockpilot.jobs import indices, prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.publish import read_table
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-03"


def jobs():
    return [Job.from_module("prices_nse", prices_nse), Job.from_module("indices", indices)]


def go(store, start="2026-11-27", end=DAY):
    return run(jobs(), releases=store, env=REAL_ENV, start=start, end=end)


def table(store, name):
    return read_table(store, name)


def test_the_recorded_window_becomes_index_levels(real_run):
    store, reports = real_run
    rep = reports["indices"]
    assert rep.ok, rep.error
    rows = table(store, "index_levels")
    assert rep.rows_written == len(rows) == 58894
    assert len({r["index"] for r in rows}) == 170 and len({r["date"] for r in rows}) == 394
    nifty = {r["date"].isoformat(): r for r in rows if r["index"] == "Nifty 50"}
    last = nifty[DAY]
    assert (last["close"], last["change_pct"], last["pe"], last["pb"], last["div_yield"]) == (25648.5, -0.08, 20.89, 3.15, 1.33)
    assert last["volume"] == 302933178 and last["turnover"] == 29974.91
    assert nifty["2025-05-02"]["close"] == 24346.7


def test_a_day_the_source_never_published_is_a_named_gap(real_run):
    _, reports = real_run
    rep = reports["indices"]
    assert len(rep.gaps) == 21 and any("15082025" in g.what for g in rep.gaps)


def test_breadth_counts_the_days_eq_stocks(real_run):
    store, _ = real_run
    eq = [r for r in table(store, "prices_raw") if r["series"] == "EQ" and r["prev_close"] and r["date"].isoformat() == DAY]
    want = {"advances": sum(r["close"] > r["prev_close"] for r in eq), "declines": sum(r["close"] < r["prev_close"] for r in eq),
            "unchanged": sum(r["close"] == r["prev_close"] for r in eq)}
    sec = json.loads(store.get("model", "payload_market.json"))["sections"]["indices"]["body"]
    assert sec["breadth"] == want == {"advances": 15, "declines": 15, "unchanged": 0}
    assert sec["as_of"] == DAY and sec["missing_days"] == []
    assert next(i for i in sec["indices"] if i["name"] == "Nifty 50")["pe"] == 20.89


def test_the_market_screen_carries_the_section_and_only_changes_when_its_content_does(tmp_path):
    from helpers import screen

    store = DirReleases(tmp_path / "rel")
    go(store)
    env = screen(store, "market")
    assert env["key"] == "market" and env["as_of"] == DAY and set(env) == {"key", "as_of", "built_at", "hash", "body"}
    assert "indices" in env["body"]["sections"] and len(env["hash"]) == 64
    go(store)
    assert screen(store, "market")["hash"] == env["hash"]  # same content, same hash: nothing is sent again


def test_a_day_with_prices_but_no_index_close_is_named():
    prices = [{"date": "2026-11-19", "series": "EQ", "close": 1.0, "prev_close": 1.0}, {"date": "2026-11-20", "series": "EQ", "close": 2.0, "prev_close": 1.0}]
    levels = [{"date": "2026-11-19", "index": "Nifty 50", "close": 100.0, "change_pct": 0.5, "pe": 20.0, "pb": 3.0, "div_yield": 1.0, "open": 1, "high": 1, "low": 1, "volume": 1, "turnover": 1.0}]
    body = indices.build_section(levels, prices)
    assert body["as_of"] == "2026-11-19" and body["missing_days"] == ["2026-11-20"]
    assert body["breadth"] == {"advances": 0, "declines": 0, "unchanged": 1}  # breadth of the as_of day, not a later one


def test_an_invalid_close_fails_the_job():
    bad = [{"date": DAY, "index": "X", "open": 1.0, "high": 2.0, "low": 1.0, "close": 3.0}]
    assert "low <= close <= high" in indices._ordered(bad, {})
    assert indices._ordered([{**bad[0], "index": "X USD"}], {}) is None


def _history(index, closes, change_pct=0.0):
    """Closes by days before 2026-12-03 (0 is that day); only the last day carries the day's change."""
    end = date(2026, 12, 3)
    return [{"date": (end - timedelta(days=n)).isoformat(), "index": index, "close": c, "change_pct": change_pct if n == 0 else 0.0} for n, c in closes.items()]


def test_sector_mood_ranks_sectors_by_three_months_against_the_nifty():
    rows = (_history("Nifty 50", {0: 110.0, 30: 105.0, 91: 100.0})  # three months: +10%
            + _history("Nifty IT", {0: 130.0, 30: 120.0, 91: 100.0}, change_pct=1.5)  # +30%, 20 points ahead
            + _history("Nifty Metal", {0: 111.0, 30: 108.0, 91: 100.0}, change_pct=-0.4)  # +11%, level with the Nifty
            + _history("Nifty Pharma", {0: 95.0, 30: 100.0, 91: 100.0}, change_pct=-2.0))  # -5%, 15 points behind
    body = indices.build_sector_section(rows)
    assert body["as_of"] == DAY
    assert [(s["name"], s["mood"]) for s in body["sectors"]] == [("Nifty IT", "strong"), ("Nifty Metal", "flat"), ("Nifty Pharma", "weak")]
    assert body["sectors"][0] == {"name": "Nifty IT", "d1": 1.5, "m1": 8.33, "m3": 30.0, "mood": "strong"}  # 130 against 120 a month back and 100 three months back


def test_a_sector_without_three_months_of_closes_has_no_mood_and_no_sector_index_means_no_section():
    young = _history("Nifty 50", {0: 110.0, 91: 100.0}) + _history("Nifty Auto", {0: 101.0, 10: 100.0})
    [auto] = indices.build_sector_section(young)["sectors"]
    assert (auto["name"], auto["m1"], auto["m3"], auto["mood"]) == ("Nifty Auto", None, None, None)
    assert indices.build_sector_section(_history("Nifty 50", {0: 110.0}))["sectors"] == []
    assert indices.build_sector_section([]) == {"as_of": None, "sectors": []}


def test_the_recorded_run_has_sector_mood_from_the_real_sector_indices(real_run):
    store, _ = real_run
    sec = json.loads(store.get("model", "payload_market.json"))["sections"]["sector"]["body"]
    assert sec["as_of"] == DAY
    by_name = {s["name"]: s for s in sec["sectors"]}
    assert {"Nifty Bank", "Nifty IT", "Nifty Pharma", "Nifty PSU Bank"} <= set(by_name) and "Nifty 50" not in by_name
    assert by_name["Nifty Pharma"]["d1"] == 0.94 and by_name["Nifty PSU Bank"]["d1"] == -1.76  # the 3 Dec file's own Change(%)
    assert all(s["m1"] is not None and s["m3"] is not None and s["mood"] for s in sec["sectors"])


def test_the_today_screen_carries_the_same_indices_as_the_market_screen(tmp_path):
    from stockpilot.jobs.prices_nse import OUTPUT as PRICES
    from stockpilot.platform.publish import ModelReader, publish_table

    store = DirReleases(tmp_path)
    publish_table(store, indices.OUTPUT, [{**{c: None for c in indices.OUTPUT.columns}, "date": date.fromisoformat(DAY), "index": "Nifty 50", "close": 100.0, "open": 99.0,
                                           "high": 101.0, "low": 98.0, "change_pct": 0.5, "volume": 1, "turnover": 1.0}], known_from=DAY)
    publish_table(store, PRICES, [{**{c: None for c in PRICES.columns}, "date": date.fromisoformat(DAY), "symbol": "ABC", "series": "EQ", "isin": "INE000A01010", "exchange": "NSE",
                                   "close": 11.0, "prev_close": 10.0}], known_from=DAY)
    levels = read_table(store, "index_levels")
    built = {(s.key, s.section): s.build(levels, ModelReader(store)) for s in indices.SECTIONS}
    assert built[("today", "indices")] == built[("market", "indices")] and built[("market", "indices")]["indices"]


# -- the history load (spec #510): a store holding only the latest days is filled back from the raw index bundles

def _indices_only(monkeypatch, days):
    """The Job with a history of `days` days (the recordings hold about 400 trading days, not the production three years)."""
    from dataclasses import replace

    monkeypatch.setattr(indices, "SOURCES", [replace(s, history_days=days) for s in indices.SOURCES])
    return [Job.from_module("indices", indices)]


def test_a_store_holding_only_the_latest_days_is_filled_back_through_the_history_window(tmp_path, monkeypatch):
    from stockpilot.platform.publish import table_years

    store = DirReleases(tmp_path)
    assert all(r.ok for r in go(store, start="2026-11-27"))  # the failure on production: a daily run left a few days
    assert table_years(store, "index_levels") == [2026]
    reports = run(_indices_only(monkeypatch, 360), releases=store, env=REAL_ENV, end=DAY)  # a morning run: no `from`
    assert all(r.ok for r in reports), [r.error for r in reports]
    days = sorted({r["date"].isoformat() for r in table(store, "index_levels")})
    assert days[0] <= "2025-12-08" and days[-1] == DAY and len(days) > 240
    assert table_years(store, "index_levels") == [2025, 2026]  # stored by year, like prices_raw


def test_a_store_that_already_holds_the_history_asks_only_for_the_new_days(tmp_path, monkeypatch):
    store = DirReleases(tmp_path)
    jobs_ = _indices_only(monkeypatch, 360)
    run(jobs_, releases=store, env=REAL_ENV, end="2026-12-01")
    [rep] = run(jobs_, releases=store, env=REAL_ENV, end=DAY)
    assert rep.ok and rep.rows_read == 338 and rep.earliest == {"n4": "2026-12-02"}  # 2 Dec and 3 Dec only
