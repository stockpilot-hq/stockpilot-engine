"""The content check through its one seam: problems(store, today) over a model store."""
import json
from pathlib import Path

from stockpilot.platform.content_check import problems
from stockpilot.platform.publish import MODEL_TAG
from stockpilot.platform.releases import DirReleases

MORNING = {"events", "rank"}
EMPTY = json.loads((Path(__file__).parents[1] / "fixtures/content_check/empty_morning.json").read_text())


def test_the_real_run_passes(real_run):
    store, _ = real_run
    assert problems(store, "2026-12-03", MORNING) == []


def test_a_day_with_no_tagged_events_fails(real_run):
    store, _ = real_run
    assert problems(store, "2026-12-04", MORNING) == ["No event today (2026-12-04) is tagged to a stock."]


def test_the_recorded_empty_morning_fails_naming_each_empty_screen(tmp_path):
    store = DirReleases(tmp_path)
    for key, state in EMPTY["payloads"].items():
        store.put(MODEL_TAG, f"payload_{key}.json", json.dumps(state).encode())
    assert problems(store, "2026-12-05", MORNING) == [
        "The events screen was published empty.",
        "The ideas screen was published empty.",
        "No event today (2026-12-05) is tagged to a stock.",
    ]


def test_the_check_never_needs_a_network(monkeypatch, real_run):
    import socket

    def refuse(*a, **k):
        raise AssertionError("network used")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    assert problems(real_run[0], "2026-12-03", MORNING) == []


def test_a_rerun_without_the_events_job_is_not_failed_for_events(real_run):
    store, _ = real_run
    assert problems(store, "2026-12-04", {"rank"}) == []
