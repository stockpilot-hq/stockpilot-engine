"""A merge reruns only the Jobs it touches (spec #426, #452): `touched` maps a merge's changed files to registry Jobs."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from touched_jobs import touched  # noqa: E402

REG = {
    "prices_nse": {"group": "morning", "privacy": "public", "environment": "none"},
    "events": {"group": "morning", "privacy": "public", "environment": "none"},
    "rank": {"group": "morning", "privacy": "public", "environment": "none"},
    "analyse": {"group": "on_demand", "privacy": "public", "environment": "models"},
}


def test_a_pr_touching_one_job_reruns_only_that_job():
    assert touched(["py/stockpilot/jobs/events/merge.py", "py/tests/jobs/test_events.py"], REG, REG) == ["events"]


def test_a_job_that_is_one_file_counts_by_its_path():
    assert touched(["py/stockpilot/jobs/rank.py"], REG, REG) == ["rank"]


def test_two_jobs_come_back_in_registry_order():
    assert touched(["py/stockpilot/jobs/rank/framework.py", "py/stockpilot/jobs/prices_nse/__init__.py"], REG, REG) == ["prices_nse", "rank"]


def test_shared_python_code_reruns_the_whole_morning_group():
    assert touched(["py/stockpilot/platform/publish.py"], REG, REG) == ["prices_nse", "events", "rank"]


def test_the_lockfile_reruns_the_whole_morning_group():
    assert touched(["py/uv.lock"], REG, REG) == ["prices_nse", "events", "rank"]


def test_tests_docs_and_the_site_rerun_nothing():
    assert touched(["py/tests/platform/test_x.py", "docs/a.md", "web/src/a.tsx"], REG, REG) == []


def test_a_new_or_changed_registry_line_reruns_that_job():
    after = {**REG, "rank": {**REG["rank"], "environment": "models"}, "movers": REG["rank"]}
    assert touched(["config/jobs.json"], REG, after) == ["rank", "movers"]


def test_a_job_outside_the_morning_group_is_never_rerun():
    assert touched(["py/stockpilot/jobs/analyse/__init__.py"], REG, REG) == []


def test_the_command_reads_changed_files_on_stdin(tmp_path):
    before = tmp_path / "before.json"
    before.write_text(json.dumps(REG))
    out = subprocess.run(
        [sys.executable, str(ROOT / "tools/touched_jobs.py"), "--before", str(before), "--after", str(ROOT / "config/jobs.json")],
        input="py/stockpilot/jobs/events/merge.py\n", capture_output=True, text=True, check=True,
    ).stdout
    assert out.strip() == "events"


def test_deploy_hands_the_touched_jobs_to_the_morning_workflow():
    import yaml

    deploy = yaml.safe_load((ROOT / ".github/workflows/deploy.yml").read_text())
    morning = yaml.safe_load((ROOT / ".github/workflows/morning.yml").read_text())
    assert deploy["jobs"]["rerun"]["with"] == {"jobs": "${{ needs.deploy.outputs.jobs }}"}
    assert deploy["jobs"]["rerun"]["if"] == "needs.deploy.outputs.jobs != ''"
    assert "jobs" in morning[True]["workflow_call"]["inputs"]
