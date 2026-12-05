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
    rows = [{"type": "Integrated Filing- Financials", "qe_Date": "30-SEP-2026", "xbrl": "https://x/s", "consolidated": "Standalone", "creation_Date": "02-Nov-2026 10:00:00"},
            {"type": "Integrated Filing- Financials", "qe_Date": "30-SEP-2026", "xbrl": "https://x/c", "consolidated": "Consolidated", "creation_Date": "01-Nov-2026 10:00:00"},
            {"type": "Integrated Filing- Governance", "qe_Date": "30-SEP-2026", "xbrl": "https://x/g"},
            {"type": "Integrated Filing- Financials", "qe_Date": "30-JUN-2026", "xbrl": "https://x/j"}]
    assert [r["xbrl"] for r in rf.pick_xbrl(rows, "Financ", 8)] == ["https://x/c", "https://x/j"]
    assert [r["xbrl"] for r in rf.pick_xbrl(rows, "Financ", 1)] == ["https://x/c"]


def test_the_long_set_follows_the_history_sources_format_change():
    from datetime import date

    from stockpilot.sources import history
    for name, url_of in (("n2_long", history.nse_url), ("b1_long", history.bse_url)):
        group = next(g for g in PLAN["groups"] if g["name"] == name)
        for r in rf.expand(group, PLAN)[::250]:
            assert r["url"] == url_of(date.fromisoformat(r["day"])), r


def test_the_long_set_holds_only_days_before_the_recent_set():
    recent = {r["day"] for r in rf.expand(next(g for g in PLAN["groups"] if g["name"] == "n2"), PLAN)}
    for g in PLAN["groups"]:
        if g.get("set") == "long" and g.get("dates"):
            assert max(r["day"] for r in rf.expand(g, PLAN)) < min(recent), g["name"]


def test_shards_split_a_group_without_overlap():
    reqs = [{"url": str(i)} for i in range(23)]
    parts = [rf.shard_of(reqs, i, 4) for i in range(4)]
    assert sorted(int(r["url"]) for p in parts for r in p) == list(range(23))


def test_merge_keeps_one_answer_per_url_and_the_budget_drops_oldest_first():
    def e(group, key, url, n, refused=None):
        return {"set": "recent", "group": group, "key": key, "url": url, "status": 200, "path": url, "bytes": n, **({"refused": refused, "path": None, "bytes": 0} if refused else {})}
    entries = rf.merge_entries([[e("n8", "u", "u", 5, refused="HTTP 403")], [e("n8", "u", "u", 5), e("b1", "2025-01-01", "a", 10), e("b1", "2025-01-02", "b", 10)]])
    assert [x["url"] for x in entries] == ["a", "b", "u"] and not entries[2].get("refused")
    dropped = rf.fit_budget(entries, 16, ["b1"])
    assert [d["url"] for d in dropped] == ["a"] and rf.total_bytes(entries) == 15
    counts = rf.summary(entries)
    assert counts["b1"]["dropped"] == 1 and counts["b1"]["earliest_ok"] == "2025-01-02"


def test_a_zipped_older_day_is_trimmed_like_its_csv():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("EQ020106.CSV", "SC_CODE,SC_NAME,CLOSE\n500325,RELIANCE,10\n500001,OTHER,2\n")
    blob, note = rf.apply_trim({"csv": ["SC_CODE"]}, buf.getvalue(), {"500325"}, False)
    assert zipfile.ZipFile(io.BytesIO(blob)).read("EQ020106.CSV") == b"SC_CODE,SC_NAME,CLOSE\n500325,RELIANCE,10\n"
    assert note.startswith("1 of 2 rows")


# ---- the merge never costs the recordings that are already there -------------------------------------------------------

import pytest


def _make_part(parts_dir, shard, entries, files):
    d = parts_dir / f"part-{shard}"
    d.mkdir(parents=True)
    for rel, data in files.items():
        (d / rel).parent.mkdir(parents=True, exist_ok=True)
        (d / rel).write_bytes(data)
    (d / f"MANIFEST.part-{shard}.json").write_text(json.dumps(entries))


def _entry(group, key, url, path, n=3):
    return {"set": "recent", "group": group, "job": None, "key": key, "url": url, "status": 200, "tries": 1, "path": path, "bytes": n}


def _merge_plan():
    return {"budget_mb": 60, "end": "2026-12-03", "symbols": [], "long_symbols": [], "drop_order": []}


def _existing(root):
    root.mkdir(parents=True)
    (root / "h").mkdir()
    (root / "h" / "old").write_bytes(b"old")
    (root / "MANIFEST.json").write_text(json.dumps({"entries": [_entry("n1", "2026-12-01", "u-old", "h/old")]}))


def test_merge_adds_to_what_is_there_and_deletes_nothing(tmp_path):
    root, parts = tmp_path / "real", tmp_path / "parts"
    _existing(root)
    _make_part(parts, 0, [_entry("x1", "TCS", "u-new", "h/new")], {"h/new": b"new"})
    manifest = rf.merge(_merge_plan(), root, parts, shards=1)
    assert (root / "h" / "old").read_bytes() == b"old" and (root / "h" / "new").read_bytes() == b"new"
    assert {e["url"] for e in manifest["entries"]} == {"u-old", "u-new"}


@pytest.mark.parametrize("what", ["missing", "empty", "unreadable"])
def test_merge_refuses_when_a_shard_is_missing_cancelled_or_empty(tmp_path, what):
    root, parts = tmp_path / "real", tmp_path / "parts"
    _existing(root)
    _make_part(parts, 0, [_entry("x1", "TCS", "u-new", "h/new")], {"h/new": b"new"})
    if what == "empty":
        _make_part(parts, 1, [], {})
    elif what == "unreadable":
        _make_part(parts, 1, [], {})
        (parts / "part-1" / "MANIFEST.part-1.json").write_text("{cut off")
    with pytest.raises(rf.IncompleteParts):
        rf.merge(_merge_plan(), root, parts, shards=2)
    assert sorted(p.name for p in root.rglob("*") if p.is_file()) == ["MANIFEST.json", "old"]  # nothing written, nothing deleted


def test_a_refusal_never_replaces_an_answer_already_recorded(tmp_path):
    root, parts = tmp_path / "real", tmp_path / "parts"
    _existing(root)
    refused = {**_entry("n1", "2026-12-01", "u-old", None, 0), "refused": "HTTP 403", "path": None}
    _make_part(parts, 0, [refused], {})
    manifest = rf.merge(_merge_plan(), root, parts, shards=1)
    assert manifest["entries"][0]["path"] == "h/old" and (root / "h" / "old").exists()


def test_groups_limit_what_a_run_records():
    plan = {"groups": [{"name": "n8", "phase": 1}, {"name": "x1"}, {"name": "if"}], "lanes": {}}
    assert [g["name"] for g in rf.select_groups(plan, "x1,if")] == ["x1", "if"]
    assert [g["name"] for g in rf.select_groups(plan, "")] == ["n8", "x1", "if"]
    with pytest.raises(ValueError):
        rf.select_groups(plan, "x1,nope")


def test_merge_needs_the_shard_count_and_a_bad_part_name_is_a_refusal(tmp_path, monkeypatch):
    root, parts = tmp_path / "real", tmp_path / "parts"
    _existing(root)
    _make_part(parts, 0, [_entry("x1", "TCS", "u-new", "h/new")], {"h/new": b"new"})
    plan = tmp_path / "real" / "PLAN.json"
    plan.write_text(json.dumps(_merge_plan()))
    assert rf.main(["record_fixtures.py", "merge", str(plan), str(parts)]) == 1  # no --shards: refused, nothing merged
    assert not (root / "h" / "new").exists()
    (parts / "part-0" / "MANIFEST.part-x.json").write_text("[]")
    with pytest.raises(rf.IncompleteParts):
        rf.merge(_merge_plan(), root, parts, shards=1)


def test_the_budget_never_deletes_a_file_a_kept_entry_still_reads(tmp_path):
    root, parts = tmp_path / "real", tmp_path / "parts"
    _existing(root)
    plan = {**_merge_plan(), "budget_mb": 0.000004, "drop_order": ["x1"]}
    a, b = _entry("x1", "A", "u-a", "h/shared", 3), _entry("n1", "B", "u-b", "h/shared", 3)
    _make_part(parts, 0, [a, b], {"h/shared": b"abc"})
    rf.merge(plan, root, parts, shards=1)
    assert (root / "h" / "shared").exists()
