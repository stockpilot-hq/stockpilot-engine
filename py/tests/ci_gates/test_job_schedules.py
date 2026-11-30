"""Every Job has a valid schedule (or is named as manual), the news cadence cannot drift, and a Job's reusable workflow
never asks for more permission than its caller grants (#269)."""
import sys
from datetime import datetime, timedelta, timezone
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


def test_a_scheduled_job_without_a_schedule_fails():
    assert problems({"calendar.yml": wf("calendar")}, "no schedule")


def test_a_scheduled_job_with_an_invalid_cron_fails():
    for bad in ("61 * * * *", "0 25 * * *", "0 0 * *", "* * * * 9", "x * * * *", "0 0 32 * *"):
        assert problems({"calendar.yml": wf("calendar", [bad])}, "invalid cron"), bad


def test_a_valid_schedule_passes():
    for ok in ("30 1 * * *", "0 18 * * 1-5", "*/15 4-9 * * 1-5", "30,45 3 * * 1-5", "0 4 * * 0"):
        assert problems({"calendar.yml": wf("calendar", [ok])}, "cron") == [], ok


def test_a_workflow_nobody_classified_fails():
    assert problems({"mystery.yml": wf("mystery")}, "not classified")


def test_a_manual_job_needs_no_schedule():
    assert problems({"analyse.yml": wf("analyse")}, "schedule") == []


def fires(crons, moment):
    return any(wt.cron_fires(c, moment) for c in crons)


def week_minutes():
    start = datetime(2026, 11, 30, tzinfo=timezone.utc)  # a Monday
    return [start + timedelta(minutes=m) for m in range(7 * 24 * 60)]


def test_the_news_cadence_is_every_15_minutes_in_market_hours_and_hourly_otherwise():
    for moment in week_minutes():
        weekday = moment.weekday() < 5
        quarter = (moment.minute % 15 == 0) and ((3, 30) <= (moment.hour, moment.minute) <= (10, 0))
        expected = (weekday and quarter) or moment.minute == 0
        assert fires(wt.NEWS_CRONS, moment) == expected, moment


def test_the_gate_rejects_a_news_schedule_that_drifts():
    drifted = ["*/30 3-10 * * 1-5", "0 * * * *"]
    assert problems({"news.yml": wf("news", drifted)}, "news cadence")


def test_the_gate_accepts_the_news_schedule():
    assert problems({"news.yml": wf("news", list(wt.NEWS_CRONS))}, "news cadence") == []


def test_a_nested_job_asking_for_more_permission_than_its_caller_gives_fails():
    job = yaml.safe_dump({"on": "workflow_call", "jobs": {"r": {"runs-on": "x", "permissions": {"actions": "write"}, "steps": [{"run": "true"}]}}})
    caller = yaml.safe_dump({"on": {"workflow_dispatch": None}, "permissions": {"contents": "read"}, "jobs": {"a": {"uses": "./.github/workflows/_job.yml"}}})
    assert problems({"_job.yml": job, "x.yml": caller}, "permission")
    caller_ok = yaml.safe_dump({"on": {"workflow_dispatch": None}, "permissions": {"contents": "read", "actions": "write"}, "jobs": {"a": {"uses": "./.github/workflows/_job.yml"}}})
    assert problems({"_job.yml": job, "x.yml": caller_ok}, "permission") == []


def test_the_repo_has_no_schedule_problems():
    files = {p.name: p.read_text() for p in WORKFLOWS.glob("*.y*ml")}
    assert [p for p in wt.check(files) if any(k in p for k in ("schedule", "cron", "classified", "permission"))] == []


def test_the_four_model_jobs_stay_disabled_by_having_no_schedule():
    for name in ("analyse", "bench", "fundcall", "postmortem"):
        on = yaml.safe_load((WORKFLOWS / f"{name}.yml").read_text())[True]
        assert "schedule" not in on, name


def test_facts_is_scheduled():
    assert "schedule" in yaml.safe_load((WORKFLOWS / "facts.yml").read_text())[True]
