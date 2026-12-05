"""announcements on the Job platform, replayed from the real recordings: NSE filings (X9 JSON, one file a day) and the BSE RSS (B2).
Seams: the platform's `run` (raw layer, `events` table, `events` payload) and the section builder. No network.
The recorded BSE feed names a company and a scrip code but no subject ("Company Ltd (500112)"), so none of its filings can be
classified: BSE gives no events yet and the section names it as missing."""
import gzip
import io
import json
import re

import pyarrow.parquet as pq
import pytest
from helpers import ID, REAL_ENV

from stockpilot.jobs import announcements
from stockpilot.platform import Job, run
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-03"


class Sink:
    def __init__(self):
        self.sent: list[tuple[str, dict]] = []

    def publish(self, key, envelope):
        self.sent.append((key, envelope))


def events(store):
    return {r["id"]: r for r in pq.read_table(io.BytesIO(store.get("model", "events.parquet"))).to_pylist()}


def test_the_recorded_window_becomes_events_with_the_allowed_subjects_only(real_run):
    store, reports = real_run
    rep = reports["announcements"]
    assert rep.ok, rep.error
    rows = events(store)
    assert rep.rows_written == len(rows) == 133 and rep.coverage == 1.0
    assert {r["source"] for r in rows.values()} == {"nse"}
    kinds = sorted(r["kind"] for r in rows.values())
    assert [(k, kinds.count(k)) for k in sorted(set(kinds))] == [("board_meeting", 52), ("buy_back", 1), ("management", 43), ("orders", 26), ("results", 11)]
    assert all(r["confidence"] == 1.0 for r in rows.values())


def test_an_nse_row_carries_its_isin_time_text_and_filing_link(real_run):
    store, _ = real_run
    r = events(store)["nse-106878049"]
    assert re.fullmatch(r"IN[A-Z0-9]{10}", r["isin"]) and r["kind"] == "management" and r["source"] == "nse"
    assert r["disclosed_at"] == "2026-12-03T19:12:01+05:30"
    assert r["headline"] == "Saksoft Limited: Change in Management"
    assert r["summary"] == "Saksoft Limited has informed the Exchange about change in Management"
    assert r["url"].endswith("SAKSOFT_03122026191146_IntimationtoSEforresignationofSMPfinalsigned.pdf")


def test_the_report_names_what_was_left_out(real_run):
    _, reports = real_run
    notes = reports["announcements"].notes
    assert notes["nse"] == "1875 filings, 133 kept" and notes["bse"] == "11165 filings, 0 kept"


def test_every_filing_is_kept_raw_whether_or_not_its_subject_is_allowed(real_run):
    store, _ = real_run
    assert len(store.assets("raw-x9-2026")) == 28  # one file a day for the last 28 days of the window
    (name,) = store.assets("raw-b2-2026")
    assert gzip.decompress(store.get("raw-b2-2026", name)).count(b"<item>") == 11165


def test_the_events_payload_is_sent_once_and_only_when_it_changed(tmp_path):
    store, sink = DirReleases(tmp_path / "rel"), Sink()
    go = lambda: run([Job.from_module("announcements", announcements)], releases=store, env=REAL_ENV, start="2026-12-01", end=DAY, payload_sink=sink)
    go()
    [(key, env)] = sink.sent
    assert key == "events" and env["as_of"] == DAY and len(env["hash"]) == 64
    sec = env["body"]["sections"]["events"]
    assert sec["as_of"] == DAY and len(sec["events"]) == 92 and sec["missing_sources"] == ["bse"]
    assert [e["disclosed_at"] for e in sec["events"]] == sorted((e["disclosed_at"] for e in sec["events"]), reverse=True)
    assert set(sec["events"][0]) == {"id", "isin", "source", "kind", "headline", "summary", "url", "disclosed_at"}
    go()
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


def test_the_today_screen_carries_the_same_filings_as_the_events_screen():
    rows = [row("2026-11-19", "bse"), row("2026-11-20", "nse")]
    built = {(s.key, s.section): s.build(rows, None) for s in announcements.SECTIONS}
    assert built[("today", "events")] == built[("events", "events")] == announcements.build_section(rows)
