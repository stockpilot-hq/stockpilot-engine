"""prices_nse on the Job platform, replayed from one recorded trading day (N2 zip and N1 delivery csv). No network."""
from pathlib import Path

import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.releases import DirReleases

FIX = Path(__file__).parent.parent / "fixtures" / "prices_nse"
DAY = "2026-11-20"
A = "https://nsearchives.nseindia.com"


def served(req: Request) -> Response:
    files = {f"{A}/content/cm/BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip": "BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip",
             f"{A}/products/content/sec_bhavdata_full_20112026.csv": "sec_bhavdata_full_20112026.csv"}
    f = files.get(req.url)
    return Response(200, (FIX / f).read_bytes()) if f else Response(404, b"")


@pytest.fixture
def replay(tmp_path):
    rec = record_into(tmp_path / "rec", served)
    for u in ("content/cm/BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip", "products/content/sec_bhavdata_full_20112026.csv"):
        rec(Request(f"{A}/{u}"))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def job():
    return Job.from_module("prices_nse", prices_nse)


def test_recorded_day_becomes_prices_raw_with_delivery(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = run([job()], releases=store, env=replay, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok, rep.error
    assert rep.rows_written == 200 and rep.coverage == 1.0
    t = pq.read_table(__import__("io").BytesIO(store.get("model", "prices_raw.parquet"))).to_pylist()
    assert len(t) == 200 and len({(r["date"], r["symbol"], r["series"]) for r in t}) == 200
    assert all(r["low"] <= r["close"] <= r["high"] and r["volume"] >= 0 for r in t)
    eq = [r for r in t if r["series"] == "EQ"]
    assert len(eq) == 150 and all(r["delivery_qty"] is not None and 0 <= r["delivery_pct"] <= 100 for r in eq)
    assert all(r["delivery_qty"] is None for r in t if r["series"] == "BE")  # N1 shows "-" for BE


def test_second_run_with_no_source_change_writes_nothing(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    run([job()], releases=store, env=replay, start=DAY, end=DAY, sleep=lambda s: None)
    before = store.assets("model")["prices_raw.parquet"].sha256
    puts = store.puts
    [rep] = run([job()], releases=store, env=replay, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok and rep.rows_written == 0 and store.puts == puts
    assert store.assets("model")["prices_raw.parquet"].sha256 == before


def test_weekend_days_are_not_asked_for(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = run([job()], releases=store, env=replay, start="2026-11-20", end="2026-11-22", sleep=lambda s: None)
    assert rep.ok and rep.coverage == 1.0  # Sat and Sun are never requested (a replay miss would fail the run)


def test_invariants_catch_a_bad_price(tmp_path):
    bad = [{"isin": "X", "symbol": "A", "series": "EQ", "date": DAY, "open": 1.0, "high": 2.0, "low": 1.0, "close": 3.0, "volume": 1}]
    assert "low <= close <= high" in prices_nse._prices_ordered(bad, {})
    assert "negative volume" in prices_nse._volume_not_negative([{**bad[0], "close": 1.5, "volume": -1}], {})
