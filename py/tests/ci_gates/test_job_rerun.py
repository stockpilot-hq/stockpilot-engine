"""A Job locked as failed and out of tries can be run again by hand with `rerun` (#283). Read from the workflow files:
every Job dispatch workflow offers it, off by default, and nothing automatic ever sets it."""
from pathlib import Path

import yaml

WORKFLOWS = Path(__file__).resolve().parents[3] / ".github/workflows"


def load(path):
    return yaml.safe_load(path.read_text())


def dispatch_inputs(path):
    return (load(path)[True].get("workflow_dispatch") or {}).get("inputs") or {}


# The Job dispatch workflow runs registered Jobs that reach the runtime (the models environment). A locked Job is re-run by hand from it.
JOBS = sorted(p for p in WORKFLOWS.glob("*.yml")
              if "stockpilot.platform --env models" in p.read_text())


def test_there_are_job_workflows_to_check():
    assert len(JOBS) >= 1


def test_every_job_dispatch_workflow_has_a_rerun_input_that_is_off_by_default():
    for p in JOBS:
        inp = dispatch_inputs(p).get("rerun")
        assert inp is not None, p.name
        assert inp["type"] == "boolean" and inp["default"] is False, p.name


def test_a_schedule_never_sets_rerun():
    # A scheduled run has no dispatch inputs, so `inputs.rerun` is empty there. No file may set it to true.
    for p in WORKFLOWS.glob("*.yml"):
        flat = p.read_text().lower().replace("'", "").replace('"', "")
        assert "rerun: true" not in flat and "rerun=true" not in flat, p.name
        # The flag reaches the runtime only through the input, never unconditionally.
        for line in flat.splitlines():
            if "--rerun" in line:
                assert 'rerun" = "true"' in line.replace("'", '"') or "= true" in line or "=true" in line, (p.name, line)
