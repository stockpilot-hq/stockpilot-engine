"""The rebuild workflow (v3.2 #312) may start on a push to main that touches `ops/rebuild/**`, and by hand, and nothing else;
it declares its permissions, and a job in the `models` environment runs only on main."""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import workflow_triggers as wt  # noqa: E402

WORKFLOWS = ROOT / ".github/workflows"


def rebuild(on=None, permissions="default", job_extra=None):
    on = on or {"push": {"branches": ["main"], "paths": ["ops/rebuild/**"]}, "workflow_dispatch": None}
    doc = {"name": "rebuild", "on": on, "jobs": {"models": {"runs-on": "x", "steps": [{"run": "true"}], **(job_extra or {})}}}
    if permissions == "default":
        permissions = {"contents": "read"}
    if permissions is not None:
        doc["permissions"] = permissions
    return {"rebuild.yml": yaml.safe_dump(doc)}


def test_a_push_to_main_limited_to_the_request_folder_and_dispatch_are_allowed():
    assert wt.check(rebuild()) == []


def test_any_other_trigger_branch_or_path_is_refused():
    assert wt.check(rebuild(on={"push": {"branches": ["main"]}, "workflow_dispatch": None}))
    assert wt.check(rebuild(on={"push": {"paths": ["ops/rebuild/**"]}, "workflow_dispatch": None}))
    assert wt.check(rebuild(on={"push": {"branches": ["*"], "paths": ["ops/rebuild/**"]}, "workflow_dispatch": None}))
    assert wt.check(rebuild(on={"push": {"branches": ["main"], "paths": ["**"]}, "workflow_dispatch": None}))
    assert wt.check(rebuild(on={"pull_request": None, "workflow_dispatch": None}))
    assert wt.check(rebuild(on={"workflow_dispatch": None, "schedule": [{"cron": "0 1 * * *"}]}))


def test_permissions_must_be_declared_at_the_top():
    assert any("permissions" in p for p in wt.check(rebuild(permissions=None)))


def test_the_models_environment_needs_the_main_guard():
    assert any("models" in p for p in wt.check(rebuild(job_extra={"environment": "models"})))
    assert wt.check(rebuild(job_extra={"environment": "models", "if": "github.ref == 'refs/heads/main'"})) == []


def test_the_repos_rebuild_workflow_passes_the_gate():
    files = {p.name: p.read_text() for p in WORKFLOWS.glob("*.y*ml")}
    assert "rebuild.yml" in files
    assert wt.check(files) == []


def test_the_workflow_runs_the_jobs_in_the_order_the_summary_lists_them_and_skips_sync_and_bench():
    from stockpilot.rebuild import ORDER
    doc = yaml.safe_load((WORKFLOWS / "rebuild.yml").read_text())
    jobs = doc["jobs"]
    assert list(jobs)[: len(ORDER) - 1] == ORDER[:-1]  # `models` follows the helper job `fund`
    reusable = [j for j in jobs.values() if "uses" in j]
    kinds = [j["with"]["kind"] for j in reusable]
    assert "sync" not in kinds and "bench" not in kinds
    assert all(j.get("if") == "${{ !cancelled() }}" for j in list(jobs.values())[1:-1] if "uses" in j)  # a failed Job hides no other
