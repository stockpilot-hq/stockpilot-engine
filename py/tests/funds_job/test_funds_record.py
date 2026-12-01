"""#306: the fund calls shown each night are a record (what was said on a day), kept in a table of their own through the
ingest door, while the Parts the screens read are rebuilt every run."""
import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "runtime"))

from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import funds as job
from stockpilot.runtime import run_job

CALL = {"id": "f1", "kind": "call", "name": "Fund 1", "category": "Large Cap", "call": "buy", "rank": 2, "of": 40, "quartile": 1,
        "chance": 0.6, "cases": 80, "periods": 5, "avg_excess": 1.5, "reasons": "", "caveat": "past is not a promise",
        "as_of": "2026-11-27"}
TRACK = {**CALL, "id": "track:large:1", "kind": "track", "call": None, "name": "Large Cap, top quartile"}


def test_the_funds_job_keeps_the_nights_calls_and_not_the_track_record(monkeypatch):
    monkeypatch.setattr(job, "collect", lambda *a, **k: [{"id": "f1", "name": "Fund 1", "navs_json": "[]"}])
    monkeypatch.setattr(job.calls, "build", lambda rows, day: [CALL, TRACK])
    w = FakeRuntimeWorker()
    run_job("funds", job.run, door=Door("https://x.invalid", KEY, w.transport), day="2026-11-27", out=io.StringIO())
    assert [r["id"] for r in w.ingested["fund_call_record"]] == ["f1"]  # the call is kept; the track record is recomputed
    assert {d for d, _ in w.parts} >= {"funds", "fund_calls"}  # and the screens' Parts are published as before
    assert "fund_call_record" not in w.finished  # the record is not a published dataset
