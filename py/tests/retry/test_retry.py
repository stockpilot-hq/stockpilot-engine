import pytest
from stockpilot.retry import LIMIT_SHARE, decide, is_budget_skip

LIMIT = 100_000


def pick(attempt, used=1_000, rows=5_000, detail="", limit=LIMIT):
    return decide(attempt=attempt, used=used, limit=limit, rows=rows, detail=detail)


def test_the_first_failure_retries_after_15_minutes():
    d = pick(1)
    assert (d.action, d.delay_minutes) == ("retry", 15)


def test_the_second_failure_retries_after_60_minutes():
    d = pick(2)
    assert (d.action, d.delay_minutes) == ("retry", 60)


def test_the_third_failure_is_final_and_asks_for_the_one_issue():
    d = pick(3)
    assert (d.action, d.delay_minutes) == ("give_up", 0)
    assert "retries" in d.reason


def test_a_budget_skip_is_never_retried_and_never_an_issue():
    for detail in ("skipped: budget", "history: parts skipped: budget; not published"):
        assert is_budget_skip(detail)
        assert pick(1, detail=detail).action == "skip"
    assert not is_budget_skip("connection reset")


def test_a_retry_stays_under_60_percent_of_the_write_limit():
    assert LIMIT_SHARE == 0.6
    assert pick(1, used=54_999, rows=5_000).action == "retry"   # lands on 59,999
    assert pick(1, used=55_001, rows=5_000).action == "give_up"  # lands past 60,000
    assert "60%" in pick(1, used=60_000, rows=1).reason


def test_a_day_that_cannot_be_read_is_not_spent_on_a_retry():
    d = decide(attempt=1, used=None, limit=None, rows=5_000, detail="")
    assert d.action == "give_up"
    assert "cannot be read" in d.reason


def test_the_declared_rows_are_part_of_the_decision_text():
    assert "5000 rows" in pick(1).reason


@pytest.mark.parametrize("attempt", [0, -1])
def test_attempt_counts_failures_from_one(attempt):
    with pytest.raises(ValueError):
        pick(attempt)


def test_job_workflow_passes_its_failure_detail_to_retry_dispatch():
    import yaml
    from pathlib import Path
    wf = Path(__file__).resolve().parents[3] / ".github/workflows"
    job = yaml.safe_load((wf / "_job.yml").read_text())["jobs"]
    retry_in = yaml.safe_load((wf / "retry.yml").read_text())[True]["workflow_dispatch"]["inputs"]
    assert "detail" in retry_in and "detail" in job["job"]["outputs"]
    step = job["retry"]["steps"][0]
    assert "needs.job.outputs.detail" in step["env"]["DETAIL"]
    assert '-f detail="$DETAIL"' in step["run"]
