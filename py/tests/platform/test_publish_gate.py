"""The content check gates the publish (spec #510): it reads the files about to be published and runs before any KV write, so a failed
check publishes nothing and the last good data stays live."""
from types import SimpleNamespace

from stockpilot.platform import run
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import current_screens

OUT = Output("t", ("k",), {"k": "string"})
MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}


class Sink:
    run_id = "r1"

    def __init__(self):
        self.puts: list[str] = []

    def put(self, key: str, body: str) -> None:
        self.puts.append(key)


def movers_job() -> Job:
    return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("market", "movers", lambda rows, model: MOVERS),)))


def test_a_failed_check_publishes_nothing(tmp_path):
    sink = Sink()
    run([movers_job()], releases=DirReleases(tmp_path), payload_sink=sink, gate=lambda: ["The movers screen was published empty."])
    assert sink.puts == []


def test_a_passing_check_lets_the_publish_through(tmp_path):
    sink = Sink()
    run([movers_job()], releases=DirReleases(tmp_path), payload_sink=sink, gate=lambda: [])
    assert sink.puts == ["screen:r1:market", "pointer:run"]


def test_the_check_runs_after_the_screens_are_built_and_before_the_first_write(tmp_path):
    rel, sink, seen = DirReleases(tmp_path), Sink(), []
    run([movers_job()], releases=rel, payload_sink=sink, gate=lambda: seen.append((sorted(current_screens(rel)), list(sink.puts))) or [])
    assert seen == [(["market"], [])]
