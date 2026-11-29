"""A workflow that runs on a timer never reads production: no smoke, status or check call, no curl of the app (budget rule)."""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import workflow_triggers as wt  # noqa: E402

SCHEDULE = {"schedule": [{"cron": "0 0 * * *"}], "workflow_dispatch": None}


def wf(on, run=None, uses=None, env=None):
    step = {"run": run} if run else {"uses": uses}
    job = {"runs-on": "x", "steps": [step]} if run else {"uses": uses}
    if env:
        job["env"] = env
    return yaml.safe_dump({"on": on, "jobs": {"a": job}})


def reads(files):
    return [p for p in wt.check(files) if "production" in p]


def test_a_scheduled_workflow_that_curls_the_status_route_fails():
    assert reads({"x.yml": wf(SCHEDULE, run='curl -fsS "$API_URL/api/status"')})


def test_a_scheduled_workflow_that_runs_the_smoke_or_checks_fails():
    for run in ("pnpm exec tsx migrate/promote.ts smoke abc", "pnpm exec tsx migrate/promote.ts checks", "tsx migrate/deploy-decision.ts"):
        assert reads({"x.yml": wf(SCHEDULE, run=run)}), run


def test_a_scheduled_workflow_calling_a_reusable_one_that_reads_production_fails():
    files = {
        "_job.yml": wf("workflow_call", run="curl https://x.workers.dev/api/status"),
        "x.yml": wf(SCHEDULE, uses="./.github/workflows/_job.yml"),
    }
    assert reads(files)


def test_a_dispatch_only_workflow_may_read_production():
    assert reads({"x.yml": wf("workflow_dispatch", run='curl -fsS "$API_URL/api/status"')}) == []


def test_a_scheduled_job_run_that_only_writes_through_the_ingest_door_passes():
    assert reads({"x.yml": wf(SCHEDULE, run="uv run python -m stockpilot.jobs.history", env={"STOCKPILOT_API_URL": "u"})}) == []


def test_every_scheduled_workflow_in_the_repo_passes():
    assert reads({p.name: p.read_text() for p in (ROOT / ".github/workflows").glob("*.y*ml")}) == []
