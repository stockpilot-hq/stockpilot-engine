"""On-demand Jobs (Analyse, Documents, Feeds) run on the platform runner: one report, one health line, one time box (#661).

Seam: `run(jobs, ...)` against a fake Worker. Local only: no network, no production."""
import json
import threading
import time
from types import SimpleNamespace

from fake_runtime_worker import KEY, FakeRuntimeWorker

from stockpilot.io import Door
from stockpilot.platform import Job, run
from stockpilot.platform.releases import DirReleases

DAY = "2026-11-27"


class Health(FakeRuntimeWorker):
    """The fake Worker, keeping the health lines Jobs report."""

    def __init__(self):
        super().__init__()
        self.health: list[dict] = []

    def transport(self, method, url, headers, body):
        if url.endswith("/api/health/job"):
            self.health.append(json.loads(body))
            return 200, {"status": "ok"}
        return super().transport(method, url, headers, body)


def on_demand(name, act):
    return Job.from_module(name, SimpleNamespace(run=act))


def go(jobs, tmp_path, worker, **kw):
    return run(jobs, releases=DirReleases(tmp_path / "rel"), env={}, door=Door("https://x.invalid", KEY, worker.transport), end=DAY, **kw)


def test_an_on_demand_job_gets_its_subject_and_day_and_reports_ok_to_health(tmp_path):
    w, seen = Health(), []

    def act(ctx):
        seen.append((ctx.name, ctx.subject, ctx.day))
        return "ABC avoid"

    [rep] = go([on_demand("analyse", act)], tmp_path, w, subject="ABC")
    assert seen == [("analyse", "ABC", DAY)] and rep.ok and rep.notes["result"] == "ABC avoid"
    assert w.health == [{"job": "analyse", "outcome": "ok", "rows": 0}]


def test_a_failed_on_demand_job_reports_error_and_the_rest_still_run(tmp_path):
    w, ran = Health(), []

    def boom(ctx):
        raise RuntimeError("feed down")

    reps = go([on_demand("feeds", boom), on_demand("analyse", lambda ctx: ran.append(1) or "ok")], tmp_path, w)
    assert [r.ok for r in reps] == [False, True] and ran == [1]
    assert [(h["job"], h["outcome"]) for h in w.health] == [("feeds", "error"), ("analyse", "ok")]
    assert w.health[0]["detail"] == "feed down"


def test_a_private_jobs_failure_names_only_its_type(tmp_path):
    """#281: the log of a private-list Job carries no item name."""
    w = Health()

    def boom(ctx):
        raise ValueError("held ABC")

    [rep] = go([on_demand("documents", boom)], tmp_path, w)
    assert not rep.ok and rep.error == "ValueError" and "ABC" not in json.dumps(w.health)


def test_an_on_demand_job_asks_the_worker_for_no_run_key_and_no_lock(tmp_path):
    w = Health()
    for _ in range(2):  # the same day twice is fine
        go([on_demand("feeds", lambda ctx: "ok")], tmp_path, w)
    assert not [c for c in w.calls if c[1].startswith("/api/job/")]


def test_an_on_demand_job_that_needs_no_door_runs_without_one(tmp_path):
    """Feeds saves to a release and reports through the run's own report: a run with no door still runs it, and posts no health line."""
    seen = []
    [rep] = run([on_demand("feeds", lambda ctx: seen.append(ctx.client) or "saved")], releases=DirReleases(tmp_path / "rel"), env={}, end=DAY)
    assert rep.ok and seen == [None]


def test_a_job_stopped_by_its_time_box_writes_nothing_after_it_is_reported_failed(tmp_path):
    """The guarantee: once the report says timed out, the late Job's writes are refused, however long the thread lingers."""
    w, wrote, release = Health(), [], threading.Event()

    def slow(ctx):
        release.wait(5)
        with ctx.commit():
            wrote.append(1)
        return "late"

    [rep] = go([on_demand("feeds", slow)], tmp_path, w, job_seconds=0.2)
    assert not rep.ok and "timed out" in rep.error
    release.set()
    time.sleep(0.3)
    assert wrote == [] and w.health == [{"job": "feeds", "outcome": "error", "rows": 0, "detail": rep.error}]
