"""Jobs start by hand only until launch (#297): no workflow has a schedule, and a Job's reusable workflow
never asks for more permission than its caller grants (#269)."""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import workflow_triggers as wt  # noqa: E402

WORKFLOWS = ROOT / ".github/workflows"


def wf(name, crons=None, extra=None):
    on = {"workflow_dispatch": None}
    if crons is not None:
        on["schedule"] = [{"cron": c} for c in crons]
    return yaml.safe_dump({"name": name, "on": on, "jobs": {"a": {"runs-on": "x", "steps": [{"run": "true"}]}}, **(extra or {})})


def problems(files, kind):
    return [p for p in wt.check(files) if kind in p]


def test_a_job_with_a_schedule_fails():
    assert problems({"calendar.yml": wf("calendar", ["30 1 * * *"])}, "schedule")
    assert problems({"news.yml": wf("news", ["0 * * * *"])}, "schedule")


def test_a_workflow_nobody_classified_fails():
    assert problems({"mystery.yml": wf("mystery")}, "not classified")


def test_a_manual_job_needs_no_schedule():
    assert problems({"analyse.yml": wf("analyse")}, "schedule") == []


def test_a_nested_job_asking_for_more_permission_than_its_caller_gives_fails():
    job = yaml.safe_dump({"on": "workflow_call", "jobs": {"r": {"runs-on": "x", "permissions": {"actions": "write"}, "steps": [{"run": "true"}]}}})
    caller = yaml.safe_dump({"on": {"workflow_dispatch": None}, "permissions": {"contents": "read"}, "jobs": {"a": {"uses": "./.github/workflows/_job.yml"}}})
    assert problems({"_job.yml": job, "x.yml": caller}, "permission")
    caller_ok = yaml.safe_dump({"on": {"workflow_dispatch": None}, "permissions": {"contents": "read", "actions": "write"}, "jobs": {"a": {"uses": "./.github/workflows/_job.yml"}}})
    assert problems({"_job.yml": job, "x.yml": caller_ok}, "permission") == []


def test_the_repo_has_no_schedule_problems():
    files = {p.name: p.read_text() for p in WORKFLOWS.glob("*.y*ml")}
    assert [p for p in wt.check(files) if any(k in p for k in ("schedule", "cron", "classified", "permission"))] == []


def test_no_job_workflow_has_a_schedule():
    for name in sorted(wt.MANUAL):
        on = yaml.safe_load((WORKFLOWS / name).read_text()).get(True)
        assert "schedule" not in on, name
