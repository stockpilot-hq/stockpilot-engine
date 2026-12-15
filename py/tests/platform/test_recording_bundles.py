"""Recordings are one bundle per source per year, each answer's status inside it; the replay transport reads only bundles."""
import json
import os
import zipfile
from pathlib import Path

import pytest
from helpers import REAL
from legacy_recordings import convert, legacy_path, legacy_replay

from stockpilot.platform.client import ReplayMiss, Request, Response, record_into, replay_transport


def record(root, answers):
    rec = record_into(root, lambda r: Response(*answers[r.url]))
    for url in answers:
        rec(Request(url))


def test_a_recorded_answer_replays_with_its_status_and_body(tmp_path):
    record(tmp_path, {"https://a.test/x?d=1": (200, b"body"), "https://a.test/gone": (404, b""), "https://b.test/x?d=1": (200, b"other")})
    replay = replay_transport(tmp_path)
    assert replay(Request("https://a.test/x?d=1")) == Response(200, b"body")
    assert replay(Request("https://a.test/gone")) == Response(404, b"")
    assert replay(Request("https://b.test/x?d=1")) == Response(200, b"other")


def test_a_request_with_no_recording_is_a_replay_miss(tmp_path):
    record(tmp_path, {"https://a.test/x": (200, b"body")})
    with pytest.raises(ReplayMiss):
        replay_transport(tmp_path)(Request("https://a.test/y"))


def test_a_recording_is_a_bundle_per_source_and_year_with_no_per_request_or_status_files(tmp_path):
    record(tmp_path, {f"https://a.test/{i}": (200 if i % 2 else 404, b"x") for i in range(20)} | {"https://b.test/1": (200, b"y")})
    files = sorted(p.relative_to(tmp_path).parts for p in tmp_path.rglob("*") if p.is_file())
    assert [(host, name.rsplit(".", 1)[1]) for host, name in files] == [("a.test", "zip"), ("b.test", "zip")]
    assert all(len(name.rsplit(".", 1)[0]) == 4 and name[:4].isdigit() for _, name in files)
    with zipfile.ZipFile(tmp_path / "/".join(files[0])) as bundle:
        assert len(bundle.namelist()) == 20


def test_replay_reads_only_bundles_so_per_request_files_answer_nothing(tmp_path):
    import hashlib
    (tmp_path / "a.test").mkdir()
    name = hashlib.sha1(b"/x?").hexdigest()[:20]
    (tmp_path / "a.test" / name).write_bytes(b"old layout body")
    (tmp_path / "a.test" / f"{name}.status").write_text("200")
    with pytest.raises(ReplayMiss):
        replay_transport(tmp_path)(Request("https://a.test/x"))


def old_layout(root, answers, year="2026"):
    """Old-layout recordings of `answers` plus a manifest naming each request's day."""
    entries = []
    for url, (status, body, key) in answers.items():
        p = legacy_path(root, url)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(body)
        if status != 200:
            p.with_name(p.name + ".status").write_text(str(status))
        entries.append({"url": url, "key": key, "path": f"{p.parent.name}/{p.name}", "status": status})
    (root / "MANIFEST.json").write_text(json.dumps({"recorded_at": f"{year}-12-05T05:00:02+00:00", "about": "old", "entries": entries}))
    (root / "PLAN.json").write_text("{}")


def test_a_converted_recording_answers_every_request_the_old_files_answered_with_the_same_body_and_status(tmp_path):
    answers = {f"https://a.test/f?d={y}-0{m}": (404 if m == 3 else 200, f"{y}{m}".encode(), f"{y}-0{m}-01") for y in (2019, 2020) for m in (1, 2, 3)}
    answers["https://a.test/feed"] = (200, b"undated", "https://a.test/feed")
    answers["https://b.test/f?d=1"] = (200, b"\x00\x01binary", "2020-01-01")
    old, new = tmp_path / "old", tmp_path / "new"
    old.mkdir(), new.mkdir()
    old_layout(old, answers)
    assert convert(old, new) == len(answers)
    was, now = legacy_replay(old), replay_transport(new)
    for url in answers:
        assert now(Request(url)) == was(Request(url))
    assert sorted(p.relative_to(new).as_posix() for p in new.glob("*/*")) == ["a.test/2019.zip", "a.test/2020.zip", "a.test/2026.zip", "b.test/2020.zip"]
    assert not list(new.rglob("*.status"))
    assert json.loads((new / "MANIFEST.json").read_text())["entries"][0]["path"] == "a.test/2019.zip"


@pytest.mark.skipif(not os.environ.get("STOCKPILOT_OLD_RECORDINGS"), reason="needs the old per-request recordings (STOCKPILOT_OLD_RECORDINGS=<folder>), run once on the conversion")
def test_the_real_recordings_convert_with_every_answer_unchanged():
    """Run once on the conversion PR: the old files and the committed bundles answer all ~14,400 recorded requests alike."""
    old = Path(os.environ["STOCKPILOT_OLD_RECORDINGS"])
    entries = json.loads((old / "MANIFEST.json").read_text())["entries"]
    was, now = legacy_replay(old), replay_transport(REAL)
    answered = 0
    for e in entries:
        if not e.get("path"):
            continue
        assert now(Request(e["url"])) == was(Request(e["url"])), e["url"]
        answered += 1
    assert answered == sum(1 for e in entries if e.get("path")) > 14000
    assert not list(REAL.rglob("*.status"))
