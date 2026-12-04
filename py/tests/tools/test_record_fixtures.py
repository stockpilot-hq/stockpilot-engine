"""The fixture recorder writes where replay reads, trims to real rows, and expands the plan to the Jobs' own URLs."""
import io
import json
import zipfile
from pathlib import Path

from stockpilot.jobs import announcements, indices, master, prices_nse
from stockpilot.platform.client import _path
from stockpilot.platform.job import Window
from stockpilot.tools import record_fixtures as rf

PLAN = json.loads((Path(__file__).parents[1] / "fixtures" / "real" / "PLAN.json").read_text())


def _urls(name):
    return {r["url"] for r in rf.expand(next(g for g in PLAN["groups"] if g["name"] == name), PLAN)}


def test_recordings_land_where_replay_reads():
    url = "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date=01-12-2026&to_date=01-12-2026"
    assert rf.replay_path(Path("/r"), url) == _path(Path("/r"), url)


def test_the_plan_names_the_jobs_own_urls():
    window = Window("2026-11-24", "2026-12-03")
    for job, source, group in ((prices_nse, "n1", "n1"), (prices_nse, "n2", "n2"), (indices, "n4", "n4"), (master, "b1", "b1")):
        src = next(s for s in job.SOURCES if s.name == source)
        assert {i.url for i in src.items(window)} <= _urls(group), group
    assert announcements.NSE_API.format(d="01-12-2026") in _urls("x9")
    assert announcements.BSE_FEED in _urls("b2")


def test_csv_trim_keeps_header_and_real_rows():
    text, seen, kept = rf.trim_csv("SYMBOL, SERIES, CLOSE\nTCS, EQ, 1.5\nFOO, EQ, 2\n", ["SYMBOL"], {"TCS"})
    assert (text, seen, kept) == ("SYMBOL, SERIES, CLOSE\nTCS, EQ, 1.5\n", 2, 1)


def test_zip_trim_keeps_member_name_and_bom():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("day.csv", "﻿TckrSymb,ISIN\nTCS,INE1\nX,INE2\n".encode())
    blob, seen, kept = rf.trim_zip_csv(buf.getvalue(), ["TckrSymb"], {"TCS"})
    assert zipfile.ZipFile(io.BytesIO(blob)).read("day.csv") == b"\xef\xbb\xbfTckrSymb,ISIN\nTCS,INE1\n"
    assert (seen, kept) == (2, 1)


def test_a_cookie_wall_is_a_refusal_and_a_404_is_an_answer():
    assert rf.is_refusal("json", 200, b"<html>Access denied</html>")
    assert rf.is_refusal("json", 403, b"")
    assert rf.is_refusal("csv", 404, b"<html>not found</html>") is None
    assert rf.is_refusal("json", 200, b'[{"symbol":"TCS"}]') is None


def test_one_xbrl_per_quarter_consolidated_first():
    rows = [{"type": "Integrated Filing- Financials", "qe_Date": "30-SEP-2026", "xbrl": "s", "consolidated": "Standalone", "creation_Date": "02-Nov-2026 10:00:00"},
            {"type": "Integrated Filing- Financials", "qe_Date": "30-SEP-2026", "xbrl": "c", "consolidated": "Consolidated", "creation_Date": "01-Nov-2026 10:00:00"},
            {"type": "Integrated Filing- Governance", "qe_Date": "30-SEP-2026", "xbrl": "g"},
            {"type": "Integrated Filing- Financials", "qe_Date": "30-JUN-2026", "xbrl": "j"}]
    assert [r["xbrl"] for r in rf.pick_xbrl(rows, "Financ", 8)] == ["c", "j"]
    assert [r["xbrl"] for r in rf.pick_xbrl(rows, "Financ", 1)] == ["c"]
