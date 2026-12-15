"""A write the Worker's door holds is an answer, not an error (ADR 0029): the sender counts it, the publish keeps the held content
for the next run, and the Job reports partial (amber) with "N writes held"."""
import json
from dataclasses import replace
from types import SimpleNamespace

from fakes_platform import ok  # noqa: F401  (keeps the platform fakes importable from here)

from stockpilot.io import Door
from stockpilot.platform import run
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.report import JobReport, post_summaries
from stockpilot.platform.screens import DoorSink, publish, publish_screens
from stockpilot.io import JobClient

OUT = Output("t", ("k",), {"k": "string"})
MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}


class FakeWorker:
    """The Worker's door as a Job sees it: it holds the keys named in `hold` (answering 200 with the refusal) and records the rest."""

    def __init__(self, hold: set[str] = frozenset()):
        self.hold, self.landed, self.health, self.sources = set(hold), [], [], []

    def transport(self, method, url, headers, body):
        payload = json.loads(body) if body else {}
        if url.endswith("/api/screens/put"):
            if payload["key"] in self.hold:
                return 200, {"refused": payload["key"], "kind": "shard"}
            self.landed.append(payload["key"])
            return 200, {"written": payload["key"]}
        if url.endswith("/api/health/job"):
            self.health.append(payload)
        if url.endswith("/api/health/sources"):
            self.sources.append(payload)
        return 200, {}

    def door(self) -> Door:
        return Door("https://x.invalid", "k" * 32, self.transport)


def movers_job() -> Job:
    return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("market", "movers", lambda rows, model: MOVERS),)))


def test_the_sender_counts_the_writes_the_door_held():
    worker = FakeWorker(hold={"screen:r1:b"})
    sink = DoorSink(JobClient(worker.door()), "r1")
    sink.put("screen:r1:a", "{}")
    sink.put("screen:r1:b", "{}")
    assert (sink.writes, sink.refused) == (1, 1) and worker.landed == ["screen:r1:a"]


def test_a_held_screen_is_not_placed_in_the_pointer_and_is_sent_again_next_run(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, movers_job(), [], lambda: "t1")
    worker = FakeWorker(hold={"screen:r1:market"})
    sink = DoorSink(JobClient(worker.door()), "r1")
    assert publish_screens(rel, sink, "r1") is True
    assert sink.refused == 1 and worker.landed == ["pointer:run"]
    later = FakeWorker()
    assert publish_screens(rel, DoorSink(JobClient(later.door()), "r2"), "r2") is True
    assert later.landed == ["screen:r2:market", "pointer:run"]


def test_a_held_overlay_is_sent_again_next_run(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, movers_job(), [], lambda: "t1")
    news = lambda model: {"news-latest": {"stories": []}}  # noqa: E731
    worker = FakeWorker(hold={"pointer:overlay:news-latest"})
    publish_screens(rel, DoorSink(JobClient(worker.door()), "r1"), "r1", [news])
    later = FakeWorker()
    publish_screens(rel, DoorSink(JobClient(later.door()), "r2"), "r2", [news])
    assert "pointer:overlay:news-latest" in later.landed


def test_a_run_whose_writes_were_held_reports_partial_with_the_count(tmp_path):
    worker = FakeWorker(hold={"screen:platform-1:market"})
    sink = DoorSink(JobClient(worker.door()), "platform-1")
    [rep] = run([movers_job()], releases=DirReleases(tmp_path), env={}, payload_sink=sink, door=worker.door())
    assert rep.ok and rep.held == 1
    assert worker.health == [{"job": "j", "outcome": "refused", "rows": 0, "detail": "1 writes held"}]


def test_a_run_with_nothing_held_still_reports_ok():
    worker = FakeWorker()
    post_summaries(worker.door(), [JobReport("j")])
    assert [h["outcome"] for h in worker.health] == ["ok"]


def test_held_writes_do_not_hide_a_failure():
    worker = FakeWorker()
    post_summaries(worker.door(), [replace(JobReport("j"), ok=False, error="boom", held=2)])
    assert [h["outcome"] for h in worker.health] == ["error"]


def test_a_held_write_is_blamed_on_the_job_that_feeds_that_screen_only(tmp_path):
    other = Job.from_module("k", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=Output("t2", ("k",), {"k": "string"}),
                                                 SECTIONS=(Section("market", "movers", lambda rows, model: MOVERS),)))
    worker = FakeWorker(hold={"screen:platform-1:market"})
    sink = DoorSink(JobClient(worker.door()), "platform-1")
    movers = replace(movers_job(), sections=(Section("search", "rows", lambda rows, model: {"as_of": "2026-12-03", "rows": []}),))
    reports = {r.name: r for r in run([movers, other], releases=DirReleases(tmp_path), env={}, payload_sink=sink, door=worker.door())}
    assert reports["k"].held == 1 and reports["j"].held == 0
    assert [h["outcome"] for h in worker.health if h["job"] == "j"] == ["ok"]
