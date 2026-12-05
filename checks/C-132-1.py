"""C-132-1: a workflow with any trigger other than workflow_dispatch fails (Jobs start by hand only, #297); the models environment is main-only."""
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from gates import workflow_triggers as wt  # noqa: E402


def wf(on, jobs=None):
    return yaml.safe_load(yaml.safe_dump({"on": on, "jobs": jobs or {"a": {"runs-on": "x"}}}))


def check(files):
    return wt.check({name: yaml.safe_dump(doc) for name, doc in files.items()})


def test_dispatch_only_passes_in_every_spelling():
    for on in ("workflow_dispatch", ["workflow_dispatch"], {"workflow_dispatch": None}, {"workflow_dispatch": {"inputs": {}}}):
        assert check({"run.yml": wf(on)}) == []


def test_any_other_trigger_fails():
    for on in ("push", {"workflow_dispatch": None, "pull_request": {}}, {"workflow_dispatch": None, "schedule": [{"cron": "0 0 * * *"}], "push": {}}, {"workflow_run": {}}):
        assert check({"run.yml": wf(on)}), on


def test_a_schedule_fails_even_beside_dispatch():
    assert check({"documents.yml": wf({"schedule": [{"cron": "0 0 * * *"}], "workflow_dispatch": None})})  # Jobs start by hand only (#297)


def test_only_ci_is_exempt_and_deploy_is_manual_only():
    assert check({"ci.yml": wf({"push": {}})}) == []
    assert check({"ci.yaml": wf({"push": {}})})
    deploy_on = {"workflow_dispatch": None, "workflow_run": {"workflows": ["ci"], "types": ["completed"], "branches": ["main"]}}
    deploy_jobs = {"deploy": {"runs-on": "x", "if": "github.event.workflow_run.conclusion == 'success'"}}
    assert check({"deploy.yml": wf(deploy_on, deploy_jobs)}) == []  # #400: a green ci on main deploys
    assert check({"deploy.yml": wf("workflow_dispatch", deploy_jobs)})  # deploy starts from ci, not by hand alone
    assert check({"deploy.yml": wf({"push": {}})})  # never from a push or pull request
    assert check({"promote.yml": wf("workflow_dispatch")})  # the old promote workflow is gone, so it is unclassified


def test_models_environment_must_be_guarded_to_main():
    bad = wf("workflow_dispatch", {"m": {"runs-on": "x", "environment": "models"}})
    ok = wf("workflow_dispatch", {"m": {"runs-on": "x", "environment": {"name": "models"}, "if": "github.ref == 'refs/heads/main'"}})
    assert check({"run.yml": bad}) and check({"run.yml": ok}) == []


def test_ci_itself_may_not_touch_models():
    assert check({"ci.yml": wf({"push": {}}, {"m": {"runs-on": "x", "environment": "models"}})})


def test_this_repo_passes():
    root = Path(__file__).resolve().parents[1]
    assert wt.check_dir(root / ".github/workflows") == []


def test_the_reusable_job_workflow_may_only_be_called():
    assert check({"_job.yml": wf({"workflow_call": {}})}) == []
    assert check({"_job.yml": wf("workflow_dispatch")})
    assert check({"run.yml": wf({"workflow_call": {}})})
