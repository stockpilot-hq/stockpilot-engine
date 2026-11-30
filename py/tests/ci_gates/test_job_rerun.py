"""A Job locked as failed and out of tries can be run again by hand with `rerun` (#283). Read from the workflow files:
every Job dispatch workflow offers it, off by default, and nothing automatic ever sets it."""
from pathlib import Path

import yaml

WORKFLOWS = Path(__file__).resolve().parents[3] / ".github/workflows"


def load(path):
    return yaml.safe_load(path.read_text())


def dispatch_inputs(path):
    return (load(path)[True].get("workflow_dispatch") or {}).get("inputs") or {}


# A Job dispatch workflow runs a Job, directly through stockpilot.runtime or by calling _job.yml.
JOBS = sorted(p for p in WORKFLOWS.glob("*.yml")
              if p.name not in ("_job.yml", "retry.yml") and ("stockpilot.runtime" in p.read_text() or "_job.yml" in p.read_text()))


def test_there_are_job_workflows_to_check():
    assert len(JOBS) >= 15


def test_every_job_dispatch_workflow_has_a_rerun_input_that_is_off_by_default():
    for p in JOBS:
        inp = dispatch_inputs(p).get("rerun")
        assert inp is not None, p.name
        assert inp["type"] == "boolean" and inp["default"] is False, p.name


def test_the_shared_job_workflow_takes_rerun_off_by_default_and_hands_it_to_the_runtime():
    path = WORKFLOWS / "_job.yml"
    inp = load(path)[True]["workflow_call"]["inputs"]["rerun"]
    assert inp["type"] == "boolean" and inp["default"] is False
    assert "--rerun" in path.read_text()


def test_every_caller_of_the_shared_workflow_passes_the_dispatch_input():
    callers = 0
    for p in JOBS:
        for job in load(p)["jobs"].values():
            if job.get("uses") == "./.github/workflows/_job.yml":
                callers += 1
                assert job["with"].get("rerun") == "${{ inputs.rerun }}", p.name
    assert callers >= 10


def test_a_schedule_never_sets_rerun():
    # A scheduled run has no dispatch inputs, so `inputs.rerun` is empty there. No file may set it to true.
    for p in WORKFLOWS.glob("*.yml"):
        flat = p.read_text().lower().replace("'", "").replace('"', "")
        assert "rerun: true" not in flat and "rerun=true" not in flat, p.name
        # The flag reaches the runtime only through the input, never unconditionally.
        for line in flat.splitlines():
            if "--rerun" in line:
                assert 'rerun" = "true"' in line.replace("'", '"') or "= true" in line or "=true" in line, (p.name, line)


def test_the_retry_chain_never_sets_rerun():
    for name in ("retry.yml", "_job.yml"):
        for line in (WORKFLOWS / name).read_text().splitlines():
            if "gh workflow run" in line:
                assert "rerun" not in line, name
    assert "rerun" not in dispatch_inputs(WORKFLOWS / "retry.yml")
