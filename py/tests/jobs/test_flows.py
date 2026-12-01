"""flows on the Job platform, replayed from saved days of the NSE FII/DII feed (the #327 `raw-flows` release assets).
Seams: the platform's `run` (table + payload section) and the section builder. No network."""
import io
import json
from pathlib import Path

import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import flows
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.releases import DirReleases

FIX = Path(__file__).parent.parent / "fixtures" / "flows"
BASE = "https://github.com/stockpilot-hq/stockpilot-engine/releases/download/raw-flows"
SAVED = ("2026-11-20", "2026-11-27")  # two recorded days; 23 to 26 Nov were never saved


def served(req: Request) -> Response:
    name = req.url.rsplit("/", 1)[-1]
    f = FIX / name
    return Response(200, f.read_bytes()) if req.url.startswith(BASE) and f.exists() else Response(404, b"")


@pytest.fixture
def replay(tmp_path):
    rec = record_into(tmp_path / "rec", served)
    for day in ("2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"):
        rec(Request(f"{BASE}/flows-{day}.json.zst"))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def go(store, replay, start="2026-11-20", end="2026-11-27", sink=None):
    return run([Job.from_module("flows", flows)], releases=store, env=replay, start=start, end=end, sleep=lambda s: None, payload_sink=sink)


def table(store):
    return pq.read_table(io.BytesIO(store.get("model", "flows.parquet"))).to_pylist()


def test_saved_days_become_one_row_per_day_and_category(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay)
    assert rep.ok, rep.error
    assert rep.rows_written == 4
    rows = {(r["date"].isoformat(), r["category"]): r for r in table(store)}
    assert set(rows) == {(d, c) for d in SAVED for c in ("FII", "DII")}
    fii = rows[("2026-11-20", "FII")]
    assert (fii["buy"], fii["sell"], fii["net"]) == (23596.4, 13287.98, 10308.42)
    assert rows[("2026-11-20", "DII")]["net"] == -4859.8
    assert rows[("2026-11-27", "FII")]["net"] == -1312.65  # the "FII/FPI *" label of the saved file maps to FII


def test_days_never_saved_are_gaps_not_zero_rows(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay)
    assert rep.coverage == pytest.approx(2 / 6)  # six weekdays asked for, two saved
    assert len(rep.gaps) == 4
    assert {r["date"].isoformat() for r in table(store)} == set(SAVED)


def test_a_net_that_is_not_buy_minus_sell_fails_the_job():
    rows = [{"date": "2026-11-20", "category": "FII", "buy": 100.0, "sell": 40.0, "net": 10.0}]
    assert "net" in flows._net_matches(rows, {})


def test_a_day_with_one_category_fails_the_job():
    rows = [{"date": "2026-11-20", "category": "FII", "buy": 100.0, "sell": 40.0, "net": 60.0}]
    assert "DII" in flows._both_categories(rows, {})


def test_section_shows_latest_day_and_names_the_first_day():
    rows = [{"date": d, "category": c, "buy": 10.0, "sell": 4.0, "net": 6.0} for d in ("2026-11-20", "2026-11-27") for c in ("FII", "DII")]
    body = flows.build_section(rows, ["2026-11-20", "2026-11-23", "2026-11-27"])
    assert body["as_of"] == "2026-11-27" and body["since"] == "2026-11-20"
    assert [d["date"] for d in body["days"]] == ["2026-11-27", "2026-11-20"]  # newest first
    assert body["days"][0]["fii"] == {"buy": 10.0, "sell": 4.0, "net": 6.0}
    assert body["missing_days"] == ["2026-11-23"]  # a trading day with prices and no flows file: named, not a zero row


def test_section_keeps_the_last_20_days_and_does_not_call_days_before_the_first_save_missing():
    days = [f"2026-10-{d:02d}" for d in range(5, 32)]  # 27 days
    rows = [{"date": d, "category": c, "buy": 1.0, "sell": 1.0, "net": 0.0} for d in days[3:] for c in ("FII", "DII")]
    body = flows.build_section(rows, days)
    assert len(body["days"]) == 20 and body["since"] == days[3]
    assert body["missing_days"] == []  # the three earlier priced days are before the first saved day


def test_a_day_newer_than_the_latest_file_is_missing():
    rows = [{"date": "2026-11-20", "category": c, "buy": 1.0, "sell": 1.0, "net": 0.0} for c in ("FII", "DII")]
    body = flows.build_section(rows, ["2026-11-20", "2026-11-23"])
    assert body["as_of"] == "2026-11-20" and body["missing_days"] == ["2026-11-23"]


def test_no_saved_day_yet_is_empty_not_zero():
    body = flows.build_section([], ["2026-11-20"])
    assert body == {"as_of": None, "since": None, "missing_days": [], "days": []}


def test_the_payload_section_is_sent_once(tmp_path, replay):
    class Sink:
        sent: list = []

        def publish(self, key, env):
            self.sent.append((key, env))

    store, sink = DirReleases(tmp_path / "rel"), Sink()
    [rep] = go(store, replay, sink=sink)
    assert rep.payloads_sent == 1
    sec = json.loads(store.get("model", "payload_market.json"))["sections"]["flows"]["body"]
    assert sec["as_of"] == "2026-11-27" and sec["since"] == "2026-11-20" and len(sec["days"]) == 2
