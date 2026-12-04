"""announcements on the Job platform, replayed from one recorded day: NSE filings (X9 JSON) and the BSE RSS (B2), mapped to
ISINs through the master list. Seams: the platform's `run` (raw layer, `events` table, `events` payload) and the section builder."""
import gzip
import io
import json
from pathlib import Path

import pyarrow.parquet as pq
import pytest
from helpers import ID
from stockpilot.jobs import announcements, master
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.publish import publish_table
from stockpilot.platform.releases import DirReleases

FIX = Path(__file__).parent.parent / "fixtures" / "announcements"
DAY = "2026-11-20"
NSE = "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date=20-11-2026&to_date=20-11-2026"
BSE = "https://www.bseindia.com/data/xml/announcements.xml"
FILES = {NSE: FIX / "nse_20112026.json", BSE: FIX / "bse_announcements.xml"}
MASTER = [{"isin": ID["SBIN"], "kind": "stock", "name": "State Bank of India", "bse_code": "500112", "nse_symbol": "SBIN"},
          {"isin": ID["FORBESCO"], "kind": "stock", "name": "Forbes & Company", "bse_code": "502865", "nse_symbol": "FORBESCO"}]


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

    def publish(self, key, envelope):
        self.sent.append((key, envelope))


def go(store, replay, sink=None, with_master=True):
    if with_master:
        publish_table(store, master.OUTPUT, MASTER)
    return run([Job.from_module("announcements", announcements)], releases=store, env=replay, start=DAY, end=DAY,
               sleep=lambda s: None, payload_sink=sink)


def events(store):
    return {r["id"]: r for r in pq.read_table(io.BytesIO(store.get("model", "events.parquet"))).to_pylist()}


def test_recorded_day_becomes_events_with_the_allowed_subjects_only(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay)
    assert rep.ok, rep.error
    rows = events(store)
    assert rep.rows_written == len(rows) == 9 and rep.coverage == 1.0
    by = lambda src: sorted(r["kind"] for r in rows.values() if r["source"] == src)
    assert by("nse") == ["analyst_meet", "board_meeting", "buy_back", "dividend", "management", "orders"]
    assert by("bse") == ["analyst_meet", "board_meeting", "management"]
    assert all(r["confidence"] == 1.0 for r in rows.values())


def test_an_nse_row_carries_its_isin_time_text_and_filing_link(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    go(store, replay)
    [r] = [r for r in events(store).values() if r["source"] == "nse" and r["kind"] == "orders"]
    assert r["isin"] == ID["FIXBETA"] and r["disclosed_at"] == "2026-11-20T16:02:55+05:30"
    assert r["headline"] == "Fixture Beta Industries Limited: Bagging/Receiving of orders/contracts"
    assert "order worth" in r["summary"] and "120 crore" in r["summary"] and r["url"].endswith("FIXBETA_20112026160255_Order.pdf")


def test_a_bse_row_gets_its_isin_from_the_master_list(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    go(store, replay)
    bse = [r for r in events(store).values() if r["source"] == "bse"]
    assert {r["isin"] for r in bse} == {ID["SBIN"], ID["FORBESCO"]}
    [meet] = [r for r in bse if r["kind"] == "analyst_meet"]
    assert meet["disclosed_at"] == "2026-11-20T17:45:10+05:30" and meet["headline"].startswith("STATE BANK OF INDIA:")
    assert meet["url"].endswith("aaaa0001-0000-0000-0000-000000000001.pdf")


def test_the_report_names_what_was_left_out(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay)
    assert rep.notes["nse"] == "10 filings, 6 kept" and rep.notes["bse"] == "5 filings, 3 kept"
    assert rep.notes["bse_scrip_not_in_master"] == 1 and rep.notes["isin_not_in_master"] == 4


def test_every_filing_is_kept_raw_whether_or_not_its_subject_is_allowed(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    go(store, replay)
    (name,) = store.assets("raw-x9-2026")
    assert len(json.loads(gzip.decompress(store.get("raw-x9-2026", name)))) == 10
    (name,) = store.assets("raw-b2-2026")
    assert gzip.decompress(store.get("raw-b2-2026", name)).count(b"<item>") == 5


def test_without_the_master_list_bse_rows_are_left_out_and_named(tmp_path, replay):
    store = DirReleases(tmp_path / "rel")
    [rep] = go(store, replay, with_master=False)
    assert rep.ok and all(r["source"] == "nse" for r in events(store).values())
    assert rep.notes["bse_scrip_not_in_master"] == 3 + 1  # three allowed filings, one unlisted scrip


def test_the_events_payload_is_sent_once_and_only_when_it_changed(tmp_path, replay):
    store, sink = DirReleases(tmp_path / "rel"), Sink()
    go(store, replay, sink)
    [(key, env)] = sink.sent
    assert key == "events" and env["as_of"] == DAY and len(env["hash"]) == 64
    sec = env["body"]["sections"]["events"]
    assert len(sec["events"]) == 9 and sec["missing_sources"] == []
    assert [e["disclosed_at"] for e in sec["events"]] == sorted((e["disclosed_at"] for e in sec["events"]), reverse=True)
    assert set(sec["events"][0]) == {"id", "isin", "source", "kind", "headline", "summary", "url", "disclosed_at"}
    go(store, replay, sink)
    assert len(sink.sent) == 1


def row(day, source="nse", n=0, time="10:00:00"):
    return {"id": f"{source}-{day}-{n}", "isin": ID["FIXALPHA"], "source": source, "kind": "dividend", "headline": "h", "summary": "s",
            "url": "u", "disclosed_at": f"{day}T{time}+05:30", "confidence": 1.0}


def test_the_section_holds_the_last_three_days_newest_first_and_at_most_300():
    rows = [row("2026-11-17"), row("2026-11-18"), row("2026-11-19", "bse"), row("2026-11-20", "nse", 1, "09:00:00"), row("2026-11-20", "nse", 2, "11:00:00")]
    sec = announcements.build_section(rows)
    assert sec["as_of"] == "2026-11-20"
    assert [e["id"] for e in sec["events"]] == ["nse-2026-11-20-2", "nse-2026-11-20-1", "bse-2026-11-19-0", "nse-2026-11-18-0"]
    many = [row("2026-11-20", "nse", i, f"{i // 60:02d}:{i % 60:02d}:00") for i in range(350)]
    assert len(announcements.build_section(many)["events"]) == 300


def test_a_source_with_no_filing_in_the_window_is_named_and_no_data_says_so():
    sec = announcements.build_section([row("2026-11-20", "nse")])
    assert sec["missing_sources"] == ["bse"]
    empty = announcements.build_section([])
    assert empty["as_of"] is None and empty["events"] == [] and empty["missing_sources"] == ["nse", "bse"]


@pytest.mark.parametrize("subject,kind", [
    ("Outcome of Board Meeting", "board_meeting"), ("Financial Results", "results"), ("Financial Result Updates", "results"),
    ("Bagging/Receiving of orders/contracts", "orders"), ("Change in Management", "management"),
    ("Change in Directors/ Key Managerial Personnel", "management"),
    ("Analyst/Investor Meet", "analyst_meet"), ("Dividend", "dividend"), ("Buy Back", "buy_back"), ("Buyback of securities", "buy_back"),
    ("Credit Rating", None), ("Trading Window", None), ("Allotment of Securities", None), ("Committee Meeting Updates", None)])
def test_the_allow_list_maps_a_subject_to_a_kind(subject, kind):
    assert announcements.kind_of(subject) == kind


def test_a_bad_row_fails_the_job():
    assert "isin" in announcements._valid([{**row(DAY), "isin": "not-an-isin"}], {})
    assert announcements._valid([row(DAY)], {}) is None
    assert "disclosed_at" in announcements._valid([{**row(DAY), "disclosed_at": "yesterday"}], {})
