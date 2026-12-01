"""The production rebuild (v3.2 #312): per-Job results from the workflow's `needs`, and production screen timings."""
import json

from stockpilot import fullstack as fs
from stockpilot import rebuild as rb


def test_the_plan_can_be_narrowed_to_some_kinds_in_plan_order():
    kinds = [s.kind for s in fs.plan(fund_id="F1", symbols=["AAA"], only=["postmortem", "news", "analyse", "fundcall"])]
    assert kinds == ["news", "analyse", "fundcall", "postmortem"]


def test_a_reusable_call_is_summarised_from_its_result_and_rows_output():
    needs = {"universe": {"result": "success", "outputs": {"rows": "8000"}},
             "facts": {"result": "failure", "outputs": {"rows": ""}},
             "market": {"result": "skipped", "outputs": {}}}
    rows = rb.job_rows(needs)
    assert [(r.job, r.status, r.rows) for r in rows] == [("universe", "ok", 8000), ("facts", "FAILED", None), ("market", "skipped", None)]


def test_an_inline_job_reports_each_of_its_jobs_through_a_results_output():
    results = [{"kind": "news", "subject": "all", "ok": True, "rows": 40}, {"kind": "analyse", "subject": "AAA", "ok": False, "rows": None}]
    needs = {"models": {"result": "failure", "outputs": {"results": json.dumps(results)}}}
    assert [(r.job, r.status, r.rows) for r in rb.job_rows(needs)] == [("news", "ok", 40), ("analyse AAA", "FAILED", None)]


def test_jobs_are_listed_in_dependency_order_and_helper_jobs_are_left_out():
    needs = {"timing": {"result": "success", "outputs": {}}, "market": {"result": "success", "outputs": {"rows": "1"}},
             "fund": {"result": "success", "outputs": {}}, "universe": {"result": "success", "outputs": {"rows": "2"}},
             "models": {"result": "success", "outputs": {"results": json.dumps([{"kind": "news", "subject": "all", "ok": True, "rows": 3}])}},
             "mechanical": {"result": "success", "outputs": {"rows": "4"}}}
    assert [r.job for r in rb.job_rows(needs)] == ["universe", "mechanical", "market", "news"]


def test_the_summary_names_every_job_and_totals_rows_even_when_some_failed():
    needs = {"universe": {"result": "success", "outputs": {"rows": "10"}}, "facts": {"result": "failure", "outputs": {}},
             "market": {"result": "success", "outputs": {"rows": "5"}}}
    md = rb.render_summary(rb.job_rows(needs), budget=100)
    assert "| universe | ok | 10 |" in md and "| facts | FAILED | - |" in md and "| market | ok | 5 |" in md
    assert "2 of 3 Jobs ok, 15 rows written" in md and "budget 100" in md


def test_median_of_five_opens_is_taken_per_screen_and_over_1500_ms_is_flagged():
    clock = iter([0, 100, 0, 200, 0, 300, 0, 400, 0, 500,   # today: 100..500 -> 300
                  0, 2000, 0, 1900, 0, 1800, 0, 1700, 0, 1600])  # watchlist: median 1800
    status = {"/api/today": 200, "/api/watchlist": 200}

    def get(path):
        return status[path]
    out = rb.time_screens([("today", "/api/today"), ("watchlist", "/api/watchlist")], get, lambda: next(clock) / 1000)
    assert [(t.screen, t.median_ms, t.status, t.over) for t in out] == [("today", 300, 200, False), ("watchlist", 1800, 200, True)]
    assert "| watchlist | 1800 | 200 | OVER 1500 |" in rb.render_timings(out)


def test_a_screen_that_answers_an_error_reports_the_status_and_never_a_body():
    out = rb.time_screens([("today", "/api/today")], lambda path: 503, lambda: 0.0)
    assert out[0].status == 503
