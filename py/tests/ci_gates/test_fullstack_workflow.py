"""The full-stack workflow (v3.2 #298) may start on a push to the integration branch and by hand, and nothing else; it
declares its permissions, touches no Cloudflare secret or host, and its real-model job runs only on main."""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import workflow_triggers as wt  # noqa: E402

WORKFLOWS = ROOT / ".github/workflows"


def fullstack(on=None, permissions="default", step="true", job_extra=None):
    on = on or {"push": {"branches": ["claude/cool-einstein-d4cwzk"]}, "workflow_dispatch": None}
    doc = {"name": "fullstack", "on": on,
           "jobs": {"fake": {"runs-on": "x", "steps": [{"run": step}], **(job_extra or {})}}}
    if permissions == "default":
        permissions = {"contents": "write", "pull-requests": "write"}
    if permissions is not None:
        doc["permissions"] = permissions
    return {"fullstack.yml": yaml.safe_dump(doc)}


def problems(files):
    return wt.check(files)


def test_push_to_named_branches_and_dispatch_are_allowed():
    assert problems(fullstack()) == []


def test_a_bare_push_a_pull_request_or_a_schedule_is_refused():
    assert problems(fullstack(on={"push": None, "workflow_dispatch": None}))
    assert problems(fullstack(on={"push": {"branches": ["*"]}, "workflow_dispatch": None}))
    assert problems(fullstack(on={"pull_request": None, "workflow_dispatch": None}))
    assert problems(fullstack(on={"workflow_dispatch": None, "schedule": [{"cron": "0 1 * * *"}]}))


def test_permissions_must_be_declared_at_the_top():
    assert any("permissions" in p for p in problems(fullstack(permissions=None)))


def test_no_cloudflare_secret_or_production_address_may_be_used():
    for step in ("echo ${{ secrets.CF_ACCOUNT_ID }}", "echo ${{ secrets.INGEST_HMAC_KEY }}", "echo ${{ vars.APP_URL }}",
                 "curl https://stockpilot-app.stockpilotgn.workers.dev/api/status"):
        assert any("Cloudflare" in p or "production" in p for p in problems(fullstack(step=step))), step


def test_the_models_environment_needs_the_main_guard():
    bad = fullstack(job_extra={"environment": "models"})
    assert any("models" in p for p in problems(bad))
    ok = fullstack(job_extra={"environment": "models", "if": "github.ref == 'refs/heads/main'"})
    assert problems(ok) == []


def test_the_repos_fullstack_workflow_passes_the_gate():
    files = {p.name: p.read_text() for p in WORKFLOWS.glob("*.y*ml")}
    assert "fullstack.yml" in files
    assert [p for p in wt.check(files) if p.startswith("fullstack.yml")] == []
