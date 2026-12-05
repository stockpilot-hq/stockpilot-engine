"""flows on the Job platform. The real recordings hold no saved day yet (the `raw-flows` release answered 404 for each of the last
30 weekdays), so the Job is replayed on those and on a saved day built from the real NSE answer the feeds Job recorded.
Seams: the platform's `run` (table + payload section) and the section builder. No network."""
import io
import json

import pyarrow.parquet as pq
import pytest
import zstandard
from helpers import REAL, REAL_END, REAL_ENV, REAL_START

from stockpilot.jobs import flows
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into, replay_transport
from stockpilot.platform.releases import DirReleases

BASE = "https://github.com/stockpilot-hq/stockpilot-engine/releases/download/raw-flows"
FEED = "https://www.nseindia.in/api/fiidiiTradeReact"  # the live answer the feeds Job saves as one file a day
SAVED_DAY = "2026-12-04"  # the day of the recorded answer


@pytest.fixture
def replay(tmp_path):
    """The real recorded FII/DII answer, saved the way the feeds Job saves it, under the day it is dated."""
    live = replay_transport(REAL)(Request(FEED)).body
    saved = zstandard.ZstdCompressor().compress(live)
    answers = {FEED: live, f"{BASE}/flows-{SAVED_DAY}.json.zst": saved}  # the saved file and the live answer carry the same day
    rec = record_into(tmp_path / "rec", lambda r: Response(200, answers[r.url]) if r.url in answers else Response(404, b""))
    for url in (FEED, *(f"{BASE}/flows-{day}.json.zst" for day in ("2026-12-02", "2026-12-03", SAVED_DAY))):
        rec(Request(url))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def go(store, replay, sink=None):
    return run([Job.from_module("flows", flows)], releases=store, env=replay, start="2026-12-02", end=SAVED_DAY, payload_sink=sink)


def table(store):
    return pq.read_table(io.BytesIO(store.get("model", "flows.parquet"))).to_pylist()


def test_the_recorded_window_has_no_saved_day_but_shows_nses_answer_of_the_day(real_run):
    """The `raw-flows` release answered 404 for every day, so the whole section is NSE's own latest answer, read live."""
    store, reports = real_run
    rep = reports["flows"]
    assert rep.ok, rep.error
    assert rep.rows_written == 2 and len(rep.gaps) == 30  # the 30 release days are named gaps; the live answer is not one
    body = json.loads(store.get("model", "payload_market.json"))["sections"]["flows"]["body"]
    assert body["as_of"] == SAVED_DAY and body["since"] == SAVED_DAY and body["missing_days"] == []
    assert body["days"] == [{"date": SAVED_DAY, "fii": {"buy": 12452.48, "sell": 12908.79, "net": -456.31},
                             "dii": {"buy": 16147.01, "sell": 15403.82, "net": 743.19}}]


def test_only_the_last_thirty_weekdays_of_a_long_window_are_asked_for():
    asked = [i.day for i in flows.SOURCES[0].items(flows.Window(REAL_START, REAL_END))]
    assert len(asked) == 30 and asked[-1] == REAL_END and asked[0] == "2026-10-23" and all(d != "2026-10-24" for d in asked)


def test_a_day_both_saved_and_live_is_one_row_per_category(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay)
    assert rep.ok, rep.error
    assert rep.rows_written == 2
    rows = {(r["date"].isoformat(), r["category"]): r for r in table(store)}
    assert set(rows) == {(SAVED_DAY, "FII"), (SAVED_DAY, "DII")}
    fii = rows[(SAVED_DAY, "FII")]  # the "FII/FPI" label of the file maps to FII
    assert (fii["buy"], fii["sell"], fii["net"]) == (12452.48, 12908.79, -456.31)
    assert rows[(SAVED_DAY, "DII")]["net"] == 743.19


def test_days_never_saved_are_gaps_not_zero_rows(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay)
    assert rep.coverage == pytest.approx(1 / 2)  # three weekdays asked for plus the live answer; the live one and one file answered
    assert len(rep.gaps) == 2
    assert {r["date"].isoformat() for r in table(store)} == {SAVED_DAY}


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
    assert sec["as_of"] == SAVED_DAY and sec["since"] == SAVED_DAY and len(sec["days"]) == 1
