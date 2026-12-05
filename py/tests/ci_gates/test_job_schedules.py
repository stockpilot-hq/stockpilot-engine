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
    assert problems({"documents.yml": wf("documents", ["30 1 * * *"])}, "schedule")
    assert problems({"run.yml": wf("run", ["0 * * * *"])}, "schedule")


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


FEEDS = {"on": {"schedule": [{"cron": "30 14 * * *"}], "workflow_dispatch": None}, "permissions": {"contents": "write"}}


def feeds(**over):
    return yaml.safe_dump({"name": "feeds", **{**FEEDS, **over}, "jobs": {"a": {"runs-on": "x", "steps": [{"run": "true"}]}}})


def test_feeds_may_have_the_one_schedule():
    assert wt.check({"feeds.yml": feeds()}) == []


def test_a_second_workflow_with_a_schedule_fails():
    assert problems({"feeds.yml": feeds(), "documents.yml": wf("documents", ["30 1 * * *"])}, "documents.yml")


def test_feeds_fails_on_cloudflare_or_production_reads_or_wider_permissions():
    bad = yaml.safe_dump({"name": "feeds", **FEEDS, "jobs": {"a": {"runs-on": "x", "steps": [{"run": "curl https://x.workers.dev/api/status", "env": {"K": "${{ secrets.CF_TOKEN }}"}}]}}})
    found = wt.check({"feeds.yml": bad})
    assert any("Cloudflare" in p for p in found) and any("reads production" in p for p in found)
    assert wt.check({"feeds.yml": feeds(permissions={"contents": "write", "actions": "write"})})


def test_the_repo_has_no_schedule_problems():
    files = {p.name: p.read_text() for p in WORKFLOWS.glob("*.y*ml")}
    assert [p for p in wt.check(files) if any(k in p for k in ("schedule", "cron", "classified", "permission"))] == []


MORNING = {"on": {"schedule": [{"cron": "10 2 * * *"}], "workflow_dispatch": None}, "permissions": {"contents": "write"}}


def morning(step="uv run python -m stockpilot.platform --jobs rank", **over):
    job = {"runs-on": "x", "if": "github.ref == 'refs/heads/main'", "environment": "models", "steps": [{"run": step, "env": {"K": "${{ secrets.INGEST_HMAC_KEY }}", "U": "${{ vars.APP_URL }}"}}]}
    return {"morning.yml": yaml.safe_dump({"name": "morning", **{**MORNING, **over}, "jobs": {"a": job}})}


def test_morning_may_have_the_07_40_schedule_and_writes_through_the_door():
    assert wt.check(morning()) == []


def test_morning_fails_on_another_time_wider_permissions_cloudflare_or_a_production_read():
    assert any("07:40" in p for p in wt.check(morning(on={"schedule": [{"cron": "0 3 * * *"}], "workflow_dispatch": None})))
    assert wt.check(morning(permissions={"contents": "write", "actions": "write"}))
    assert any("Cloudflare" in p for p in wt.check(morning(step="echo ${{ secrets.CF_API_TOKEN }}")))
    assert any("reads production" in p for p in wt.check(morning(step="curl $U/api/status")))


def test_morning_needs_dispatch_and_nothing_else():
    assert wt.check(morning(on={"schedule": [{"cron": "10 2 * * *"}]}))
    assert wt.check(morning(on={"schedule": [{"cron": "10 2 * * *"}], "workflow_dispatch": None, "push": {"branches": ["main"]}}))


def test_the_morning_run_is_the_second_timer_after_feeds():
    crons = {}
    for p in WORKFLOWS.glob("*.y*ml"):
        found = wt._crons(yaml.safe_load(p.read_text()))
        if found:
            crons[p.name] = found
    assert crons == {"feeds.yml": ["30 14 * * *"], "morning.yml": ["10 2 * * *"]}


def test_no_job_workflow_has_a_schedule():
    for name in sorted(wt.MANUAL):
        on = yaml.safe_load((WORKFLOWS / name).read_text()).get(True)
        assert "schedule" not in on, name
