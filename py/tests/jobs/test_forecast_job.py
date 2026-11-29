"""The forecast Job stores calls only where shown (brief D7); the whole ranking goes into the night's parts."""
import io
import json
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import forecast
from stockpilot.runtime import run_job

DAY = date(2026, 11, 27)


def results(n=120):
    return [{"symbol": f"S{i:03d}", "exchange": "NSE", "chance_3m": 0.30 + i / 400, "low_3m": 90.0, "high_3m": 130.0}
            for i in range(n)]


REPORT = {"horizons": {"63": {"n_test": 500, "hit_rate": 0.53}}}


def test_shown_keeps_held_watched_and_the_top_list_only():
    rows = forecast.make_calls(results(), REPORT, DAY, [], {63: 0.53})
    ok, _ = forecast.screen_and_hold(rows)
    kept = forecast.shown(ok, {"S001", "S002"}, top=5)
    assert {r["symbol"] for r in kept} == {"S001", "S002", "S115", "S116", "S117", "S118", "S119"}


def test_run_stores_few_calls_and_publishes_every_call_as_parts():
    w = FakeRuntimeWorker()
    posted = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/calls/publish"):
            posted.append(json.loads(body))
            return 200, {"written": len(posted[-1]["rows"]), "ignored": 0, "held": []}
        if url.endswith("/api/money/held-symbols"):
            return 200, {"symbols": ["S000"], "since": "2026-01-01"}
        if url.endswith("/api/ingest/watched-symbols"):
            return 200, {"symbols": ["S001"]}
        return orig(method, url, headers, body)

    door = Door("https://x.invalid", KEY, spy)
    run_job("forecast", lambda ctx: forecast.run(ctx, results(), REPORT, [], {63: 0.53}), door=door, day=str(DAY), out=io.StringIO())
    stored = sum(len(p["rows"]) for p in posted)
    assert 2 <= stored <= 2 + forecast.TOP_KEPT
    parts = next(v for k, v in w.parts.items() if k[0] == "calls_runs")
    in_parts = sum(len(b["rows"]) for n, b in parts.items() if n != "meta")
    assert in_parts == 120 and in_parts > stored


def test_a_failed_held_or_watched_read_still_ranks_and_stores_the_top_list():
    w = FakeRuntimeWorker()
    posted = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/calls/publish"):
            posted.append(json.loads(body))
            return 200, {"written": len(posted[-1]["rows"]), "ignored": 0, "held": []}
        if url.endswith("held-symbols") or url.endswith("watched-symbols"):
            return 503, {}
        return orig(method, url, headers, body)

    run_job("forecast", lambda ctx: forecast.run(ctx, results(), REPORT, [], {63: 0.53}), door=Door("https://x.invalid", KEY, spy), day=str(DAY), out=io.StringIO())
    assert sum(len(p["rows"]) for p in posted) == forecast.TOP_KEPT
    assert any(k[0] == "calls_runs" for k in w.parts)
