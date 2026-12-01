"""indices on the Job platform, replayed from one recorded trading day: NSE index closes (N4) after the day's prices.
Seams: the platform's `run` (table + payload section), the payload sink, and the section builder. No network."""
import io
import json
from pathlib import Path

import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import indices, prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.releases import DirReleases

FIX = Path(__file__).parent.parent / "fixtures"
DAY = "2026-11-20"
A = "https://nsearchives.nseindia.com"
A4 = "https://nsearchives.nseindia.in"  # N4 is served from the .in host (spec #330)
FILES = {
    f"{A}/content/cm/BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip": FIX / "prices_nse" / "BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip",
    f"{A}/products/content/sec_bhavdata_full_20112026.csv": FIX / "prices_nse" / "sec_bhavdata_full_20112026.csv",
    f"{A4}/content/indices/ind_close_all_20112026.csv": FIX / "ind_close_all_20112026.csv",
}


def served(req: Request) -> Response:
    f = FILES.get(req.url)
    return Response(200, f.read_bytes()) if f else Response(404, b"")


@pytest.fixture
def replay(tmp_path):
    rec = record_into(tmp_path / "rec", served)
    for url in FILES:
        rec(Request(url))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


class Sink:
    def __init__(self):
        self.sent: list[tuple[str, dict]] = []

    def publish(self, key: str, envelope: dict) -> None:
        self.sent.append((key, envelope))


def jobs():
    return [Job.from_module("prices_nse", prices_nse), Job.from_module("indices", indices)]


def go(store, replay, sink=None):
    return run(jobs(), releases=store, env=replay, start=DAY, end=DAY, sleep=lambda s: None, payload_sink=sink)


def table(store, name):
    return pq.read_table(io.BytesIO(store.get("model", f"{name}.parquet"))).to_pylist()


def test_recorded_day_becomes_index_levels(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    _, rep = go(store, replay)
    assert rep.ok, rep.error
    assert rep.rows_written == 4 and rep.coverage == 1.0
    rows = {r["index"]: r for r in table(store, "index_levels")}
    assert set(rows) == {"Nifty 50", "Nifty 500", "Nifty Bank", "Nifty Smallcap 250"}
    n = rows["Nifty 50"]
    assert (n["close"], n["change_pct"], n["pe"], n["pb"], n["div_yield"]) == (25800.6, 1.12, 21.02, 3.17, 1.32)
    assert n["date"].isoformat() == DAY and n["volume"] == 428344270 and n["turnover"] == 42565.93
    assert rows["Nifty Bank"]["div_yield"] == 0.97 and rows["Nifty Smallcap 250"]["change_pct"] == -0.1


def test_breadth_counts_the_days_eq_stocks(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    go(store, replay)
    eq = [r for r in table(store, "prices_raw") if r["series"] == "EQ" and r["prev_close"]]
    want = {"advances": sum(r["close"] > r["prev_close"] for r in eq), "declines": sum(r["close"] < r["prev_close"] for r in eq),
            "unchanged": sum(r["close"] == r["prev_close"] for r in eq)}
    sections = json.loads(store.get("model", "payload_market.json"))["sections"]
    sec = sections["indices"]["body"]
    assert sec["breadth"] == want and sum(want.values()) == 150
    assert sec["as_of"] == DAY and sec["missing_days"] == []
    assert next(i for i in sec["indices"] if i["name"] == "Nifty 50")["pe"] == 21.02


def test_payload_is_sent_once_and_only_when_it_changed(tmp_path, replay):
    store, sink = DirReleases(tmp_path / "rel"), Sink()
    go(store, replay, sink)
    [(key, env)] = sink.sent
    assert key == "market" and env["as_of"] == DAY and set(env) == {"key", "as_of", "built_at", "hash", "body"}
    assert "indices" in env["body"]["sections"] and len(env["hash"]) == 64
    go(store, replay, sink)
    assert len(sink.sent) == 1  # same content, same hash: nothing is written again


def test_a_day_with_prices_but_no_index_close_is_named():
    prices = [{"date": "2026-11-19", "series": "EQ", "close": 1.0, "prev_close": 1.0}, {"date": "2026-11-20", "series": "EQ", "close": 2.0, "prev_close": 1.0}]
    levels = [{"date": "2026-11-19", "index": "Nifty 50", "close": 100.0, "change_pct": 0.5, "pe": 20.0, "pb": 3.0, "div_yield": 1.0, "open": 1, "high": 1, "low": 1, "volume": 1, "turnover": 1.0}]
    body = indices.build_section(levels, prices)
    assert body["as_of"] == "2026-11-19" and body["missing_days"] == ["2026-11-20"]
    assert body["breadth"] == {"advances": 0, "declines": 0, "unchanged": 1}  # breadth of the as_of day, not a later one


def test_an_invalid_close_fails_the_job(tmp_path):
    bad = [{"date": DAY, "index": "X", "open": 1.0, "high": 2.0, "low": 1.0, "close": 3.0}]
    assert "low <= close <= high" in indices._ordered(bad, {})
