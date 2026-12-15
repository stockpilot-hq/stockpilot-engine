"""prices_nse on the Job platform, replayed from the real recordings of the NSE bhavcopy (N2) and delivery file (N1) over the
whole recorded window. No network: a missing recording fails the Job."""
import io

import pyarrow.parquet as pq
from helpers import REAL_ENV

from stockpilot.jobs import prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.publish import read_table
from stockpilot.platform.releases import DirReleases


def job():
    return Job.from_module("prices_nse", prices_nse)


def prices(store):
    return read_table(store, "prices_raw")


def test_the_recorded_window_becomes_prices_raw_with_delivery(real_run):
    store, reports = real_run
    rep = reports["prices_nse"]
    assert rep.ok, rep.error
    rows = prices(store)
    assert rep.rows_written == len(rows) == 11955
    assert len({r["symbol"] for r in rows}) == 30 and len({r["date"] for r in rows}) == 394  # 30 recorded stocks, 394 trading days
    assert len({(r["date"], r["symbol"], r["series"]) for r in rows}) == len(rows)
    assert all(r["volume"] >= 0 for r in rows)
    [sbin] = [r for r in rows if r["symbol"] == "SBIN" and r["series"] == "EQ" and r["date"].isoformat() == "2026-12-03"]
    assert (sbin["open"], sbin["high"], sbin["low"], sbin["close"], sbin["prev_close"]) == (1134.0, 1137.2, 1113.0, 1116.0, 1133.5)
    assert (sbin["delivery_qty"], sbin["delivery_pct"]) == (4465483, 48.59)


def test_a_day_the_source_never_published_is_a_named_gap_not_a_zero_row(real_run):
    store, reports = real_run
    rep = reports["prices_nse"]
    nse = [g for g in rep.gaps if g.source != "b1p"]
    assert len(nse) == 24 and rep.coverage == 1.0  # Absent counts as answered; 21 market holidays with no bhavcopy, 3 with no delivery file; BSE's holiday stubs are gaps beside them
    assert all(g.reason == "no BSE file that day (an HTML page)" or g.reason.startswith("404") for g in rep.gaps if g.source == "b1p")  # never a refusal that would stop the watermark
    assert any("20250815" in g.what for g in rep.gaps)  # Independence Day
    assert "2025-08-15" not in {r["date"].isoformat() for r in prices(store)}


def test_a_same_day_settlement_row_may_close_outside_the_days_range(real_run):
    store, _ = real_run
    [t0] = [r for r in prices(store) if r["symbol"] == "SBIN" and r["series"] == "T0" and r["date"].isoformat() == "2025-05-27"]
    assert not (t0["low"] <= t0["close"] <= t0["high"])  # kept as the NSE published it


def test_second_run_with_no_source_change_writes_nothing(tmp_path):
    store = DirReleases(tmp_path / "rel")
    window = dict(start="2026-11-02", end="2026-11-13", sleep=lambda s: None)
    run([job()], releases=store, env=REAL_ENV, **window)
    before = {n: a.sha256 for n, a in store.assets("model").items() if n.startswith("prices_raw.")}
    puts = store.puts
    [rep] = run([job()], releases=store, env=REAL_ENV, **window)
    assert rep.ok and rep.rows_written == 0 and store.puts == puts
    assert {n: a.sha256 for n, a in store.assets("model").items() if n.startswith("prices_raw.")} == before


def test_weekend_days_are_not_asked_for(tmp_path):
    store = DirReleases(tmp_path / "rel")
    [rep] = run([job()], releases=store, env=REAL_ENV, start="2026-11-27", end="2026-11-29")
    assert rep.ok and rep.coverage == 1.0  # Sat and Sun are never requested (a replay miss would fail the run)


def test_invariants_catch_a_bad_price():
    bad = [{"isin": "X", "symbol": "A", "series": "EQ", "date": "2026-11-20", "open": 1.0, "high": 2.0, "low": 1.0, "close": 3.0, "volume": 1}]
    assert "low <= close <= high" in prices_nse._prices_ordered(bad, {})
    assert prices_nse._prices_ordered([{**bad[0], "series": "T0"}], {}) is None
    assert "negative volume" in prices_nse._volume_not_negative([{**bad[0], "close": 1.5, "volume": -1}], {})
