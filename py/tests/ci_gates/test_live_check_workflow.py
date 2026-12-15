"""The weekly workflow runs the live check after its Jobs with the three GitHub permissions, and adds no trigger of its own (the Worker's cron is the one schedule)."""
from pathlib import Path

import yaml

WORKFLOW = Path(__file__).parents[3] / ".github" / "workflows" / "weekly.yml"


def load():
    return yaml.safe_load(WORKFLOW.read_text())


def test_the_weekly_workflow_has_the_three_permissions_the_live_check_writes_with():
    assert load()["permissions"] == {"contents": "write", "issues": "write", "pull-requests": "write"}


def test_the_live_check_runs_after_the_jobs_and_no_trigger_was_added():
    wf = load()
    assert list(wf[True]) == ["workflow_dispatch"]  # YAML reads `on` as true; no schedule, no push
    steps = [s.get("name", "") for s in wf["jobs"]["weekly"]["steps"]]
    assert steps.index("Run the Jobs") < steps.index("Live check of the sources") < steps.index("Recordings pull request")
