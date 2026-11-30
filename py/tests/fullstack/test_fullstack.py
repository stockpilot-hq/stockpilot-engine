"""The full-stack run (v3.2 #298): every Job in dependency order against the local app, results as plain text."""
import json

from stockpilot import fullstack as fs


def log(*texts):
    return "\n".join(json.dumps({"seq": i, "state": "info", "text": t}) for i, t in enumerate(texts, 1))


def test_rows_written_is_read_from_the_jobs_last_rows_line():
    assert fs.rows_written(log("started", "rows written: 12", "other")) == 12
    assert fs.rows_written(log("rows written: 3", "rows written: 8")) == 8
    assert fs.rows_written("not json\n" + log("rows written: 5")) == 5
    assert fs.rows_written(log("started")) is None


def test_the_plan_runs_data_before_what_reads_it_and_models_last():
    kinds = [s.kind for s in fs.plan(fund_id="F1", symbols=["AAA", "BBB"])]
    before = [("universe", "facts"), ("universe", "history"), ("history", "mechanical"), ("mechanical", "screen"),
              ("mechanical", "forecast"), ("screen", "lists"), ("forecast", "lists"), ("forecast", "record"),
              ("facts", "market"), ("lists", "news"), ("news", "analyse"), ("analyse", "fundcall"), ("fundcall", "postmortem")]
    for a, b in before:
        assert kinds.index(a) < kinds.index(b), (a, b)
    assert [s.subject for s in fs.plan(fund_id="F1", symbols=["AAA", "BBB"]) if s.kind == "analyse"] == ["AAA", "BBB"]
    assert "bench" not in kinds


def test_a_failed_job_does_not_stop_the_run_and_every_result_carries_its_rows_and_seconds():
    steps = [fs.Step("universe", "all"), fs.Step("facts", "all"), fs.Step("market", "all")]
    answers = {"universe": (True, log("rows written: 8000"), 2.0), "facts": (False, log("failed: source down"), 1.5),
               "market": (True, log("rows written: 9"), 0.5)}
    seen = []

    def run(step):
        seen.append(step.kind)
        return answers[step.kind]
    results = fs.run_steps(steps, run)
    assert seen == ["universe", "facts", "market"]
    assert [(r.kind, r.ok, r.rows, r.seconds) for r in results] == [
        ("universe", True, 8000, 2.0), ("facts", False, None, 1.5), ("market", True, 9, 0.5)]
    assert results[1].detail == "failed: source down"


def test_the_summary_is_text_with_rows_per_job_budget_counts_and_timings():
    results = [fs.Result("universe", "all", True, 8000, 2.0, ""), fs.Result("facts", "all", False, None, 1.5, "source down")]
    md = fs.render_summary(results, tests={"passed": 11, "failed": 1, "failures": ["market open reads at most 300 rows"]},
                           timings=[{"screen": "today", "width": 1440, "ms": 812}, {"screen": "today", "width": 400, "ms": 640}],
                           fake_model=True, sha="abc1234")
    assert "| universe | all | ok | 8000 | 2.0 |" in md
    assert "| facts | all | FAILED | - | 1.5 | source down" in md
    assert "11 passed, 1 failed" in md and "market open reads at most 300 rows" in md
    assert "| today | 812 | 640 |" in md
    assert "fake model" in md and "abc1234" in md


def test_vitest_json_is_counted_into_passed_failed_and_names():
    report = {"testResults": [{"assertionResults": [
        {"status": "passed", "fullName": "a"}, {"status": "failed", "fullName": "b"}, {"status": "passed", "fullName": "c"}]}]}
    assert fs.count_tests(report) == {"passed": 2, "failed": 1, "failures": ["b"]}


def test_the_one_log_line_of_a_failure_never_names_a_stock():
    # Public logs: a private-list Job's detail is already counts only; the summary quotes at most 200 characters of it.
    long = "x" * 500
    assert len(fs.last_detail(log(long))) <= 200
