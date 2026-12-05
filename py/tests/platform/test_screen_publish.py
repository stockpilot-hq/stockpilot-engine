"""A run's screens go to the screen store in order: every screen first, the run pointer last (ADR 0020, design A1). A crash
between them leaves the previous run live, and a Job that did not run keeps its section from the run before."""
import json
from types import SimpleNamespace

import pytest

from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.publish import current_screens, publish_run, publish_screen_payloads, publish_screens
from stockpilot.platform.releases import DirReleases

OUT = Output("t", ("k",), {"k": "string"})
MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}
SECTOR = {"as_of": "2026-12-03", "sectors": []}


class Store:
    """The screen store as the sink sees it: keys written, in order; `crash_on` names the key whose write fails."""

    def __init__(self, crash_on: str | None = None):
        self.puts: list[tuple[str, str]] = []
        self.crash_on = crash_on

    def put(self, key: str, body: str) -> None:
        if key == self.crash_on:
            raise RuntimeError("the door dropped")
        self.puts.append((key, body))

    def keys(self) -> list[str]:
        return [k for k, _ in self.puts]


def job(section: str, body: dict) -> Job:
    return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("market", section, lambda rows, model: body),)))


def test_screens_are_written_first_and_the_run_pointer_last():
    store = Store()
    publish_run(store, "r1", {"market": {"hash": "a"}, "ideas": {"hash": "b"}})
    assert store.keys() == ["screen:r1:ideas", "screen:r1:market", "pointer:run"]
    assert json.loads(store.puts[0][1]) == {"hash": "b"}
    assert json.loads(store.puts[-1][1]) == {"run": "r1"}


def test_a_crash_between_screens_never_moves_the_pointer():
    store = Store(crash_on="screen:r2:market")
    with pytest.raises(RuntimeError):
        publish_run(store, "r2", {"ideas": {"hash": "b"}, "market": {"hash": "a"}})
    assert "pointer:run" not in store.keys()


def test_a_job_that_did_not_run_keeps_its_section_from_the_run_before(tmp_path):
    rel = DirReleases(tmp_path)
    publish_screen_payloads(rel, job("movers", MOVERS), [], None, lambda: "t1")
    publish_screen_payloads(rel, job("sector", SECTOR), [], None, lambda: "t1")
    # the next day only movers runs: the sector Job failed and built nothing
    publish_screen_payloads(rel, job("movers", {**MOVERS, "as_of": "2026-12-04"}), [], None, lambda: "t2")
    sections = current_screens(rel)["market"]["body"]["sections"]
    assert sections["movers"]["as_of"] == "2026-12-04"
    assert sections["sector"]["as_of"] == "2026-12-03"


def test_a_screen_is_the_envelope_the_client_checks(tmp_path):
    rel = DirReleases(tmp_path)
    publish_screen_payloads(rel, job("movers", MOVERS), [], None, lambda: "t1")
    screen = current_screens(rel)["market"]
    assert (screen["key"], screen["as_of"], screen["built_at"]) == ("market", "2026-12-03", "t1")
    assert len(screen["hash"]) == 64 and screen["body"]["version"] == 1


def test_screens_that_did_not_change_since_the_last_run_write_nothing(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    publish_screen_payloads(rel, job("movers", MOVERS), [], None, lambda: "t1")
    assert publish_screens(rel, store, "r1") is True
    assert publish_screens(rel, store, "r2") is False
    assert store.keys() == ["screen:r1:market", "pointer:run"]


def test_a_crashed_publish_is_tried_again_next_time(tmp_path):
    rel = DirReleases(tmp_path)
    publish_screen_payloads(rel, job("movers", MOVERS), [], None, lambda: "t1")
    with pytest.raises(RuntimeError):
        publish_screens(rel, Store(crash_on="pointer:run"), "r1")
    store = Store()
    assert publish_screens(rel, store, "r2") is True and store.keys()[-1] == "pointer:run"


def test_a_platform_run_publishes_its_screens_after_its_jobs_with_the_pointer_last(tmp_path):
    from stockpilot.platform import run

    class Sink(Store):
        run_id = "platform-1"

        def publish(self, key, envelope):
            pass

    sink = Sink()
    [rep] = run([job("movers", MOVERS)], releases=DirReleases(tmp_path), env={}, payload_sink=sink)
    assert rep.ok, rep.error
    assert sink.keys() == ["screen:platform-1:market", "pointer:run"]
