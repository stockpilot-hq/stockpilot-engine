"""movers: the day's top 10 gainers and losers among stocks that traded at least 1 crore rupees, from `prices_raw`.
Seams: the platform's `run` on the recorded prices day, and the section builder. No network."""
import io
import json
from pathlib import Path

import pytest

from stockpilot.jobs import movers, prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.releases import DirReleases

FIX = Path(__file__).parent.parent / "fixtures" / "prices_nse"
DAY = "2026-11-20"
A = "https://nsearchives.nseindia.com"
FILES = {f"{A}/content/cm/BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip": FIX / "BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip",
         f"{A}/products/content/sec_bhavdata_full_20112026.csv": FIX / "sec_bhavdata_full_20112026.csv"}


@pytest.fixture
def replay(tmp_path):
    rec = record_into(tmp_path / "rec", lambda r: Response(200, FILES[r.url].read_bytes()))
    for url in FILES:
        rec(Request(url))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def row(symbol, close, prev, turnover=5e7, series="EQ", date=DAY, isin=None):
    return {"date": date, "series": series, "symbol": symbol, "isin": isin or f"INE{symbol}", "close": close, "prev_close": prev, "turnover": turnover}


def test_recorded_day_gives_ten_and_ten_ranked_and_above_the_floor(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    reports = run([Job.from_module("prices_nse", prices_nse), Job.from_module("movers", movers)], releases=store, env=replay,
                  start=DAY, end=DAY, sleep=lambda s: None)
    assert all(r.ok for r in reports), [r.error for r in reports]
    import pyarrow.parquet as pq
    prices = pq.read_table(io.BytesIO(store.get("model", "prices_raw.parquet"))).to_pylist()
    body = json.loads(store.get("model", "payload_market.json"))["sections"]["movers"]["body"]
    assert body["as_of"] == DAY and body["floor_cr"] == 1
    g, l = body["gainers"], body["losers"]
    assert len(g) == 10 and len(l) == 10
    assert [m["change_pct"] for m in g] == sorted((m["change_pct"] for m in g), reverse=True)
    assert [m["change_pct"] for m in l] == sorted(m["change_pct"] for m in l)
    by = {p["symbol"]: p for p in prices if p["series"] in ("EQ", "BE")}
    assert all(by[m["symbol"]]["turnover"] >= movers.LIQUIDITY_FLOOR for m in g + l)
    best = max(((p["close"] - p["prev_close"]) / p["prev_close"] * 100 for p in by.values() if p["turnover"] >= 1e7 and p["prev_close"]))
    assert g[0]["change_pct"] == pytest.approx(best, abs=0.01)


def test_a_thin_stock_never_makes_the_list_however_far_it_moved():
    prices = [row("THIN", 150.0, 100.0, turnover=9_999_999.0), row("BIG", 110.0, 100.0), row("DOWN", 90.0, 100.0)]
    body = movers.build_section(prices, {})
    assert [m["symbol"] for m in body["gainers"]] == ["BIG"] and [m["symbol"] for m in body["losers"]] == ["DOWN"]


def test_exactly_one_crore_counts():
    body = movers.build_section([row("EDGE", 110.0, 100.0, turnover=1e7)], {})
    assert [m["symbol"] for m in body["gainers"]] == ["EDGE"]


def test_only_the_latest_day_counts_and_only_shares_that_changed():
    prices = [row("OLD", 200.0, 100.0, date="2026-11-19"), row("FLAT", 100.0, 100.0), row("UP", 101.0, 100.0), row("GOLDBOND", 130.0, 100.0, series="GB"),
              row("NEW", 100.0, None)]
    body = movers.build_section(prices, {})
    assert body["as_of"] == DAY
    assert [m["symbol"] for m in body["gainers"]] == ["UP"] and body["losers"] == []


def test_keeps_only_ten_each_side_and_names_come_from_the_master_list():
    prices = [row(f"S{i:02d}", 100 + i, 100.0) for i in range(1, 15)] + [row(f"D{i:02d}", 100 - i, 100.0) for i in range(1, 15)]
    body = movers.build_section(prices, {"INES14": "Fourteen Ltd"})
    assert [m["symbol"] for m in body["gainers"]][:2] == ["S14", "S13"] and len(body["gainers"]) == 10 and len(body["losers"]) == 10
    assert body["gainers"][0]["name"] == "Fourteen Ltd" and body["gainers"][1]["name"] is None  # not in the master list: the symbol shows
    assert body["unnamed"] == 19


def test_no_prices_is_empty():
    assert movers.build_section([], {}) == {"as_of": None, "floor_cr": 1, "gainers": [], "losers": [], "unnamed": 0}
