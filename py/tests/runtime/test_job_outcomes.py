"""A Job's outcome as the owner reads it, driven through the entry point against the in-memory ingest door (#197).

Local only: no network, no production, no database rows read.
"""
import json

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.runtime import entry

SHA = "0123456789abcdef0123456789abcdef01234567"


@pytest.fixture
def run(monkeypatch, capsys):
    """Run `main` for a Job whose handler is given; returns (exit code or raised error, worker, reports, output)."""
    def go(handler, worker=None, args=("calendar", "--day", "2026-11-27"), mutate=None):
        w = worker or FakeRuntimeWorker()
        reports: list[dict] = []
        orig = w.transport

        def spy(method, url, headers, body):
            if url.endswith("/api/health/job"):
                reports.append(json.loads(body))
                return 200, {"status": "ok"}
            if mutate:
                got = mutate(url, json.loads(body) if body else {})
                if got:
                    return got
            return orig(method, url, headers, body)
        monkeypatch.setenv("STOCKPILOT_VERSION", SHA)
        monkeypatch.setattr(entry.Door, "from_env", classmethod(lambda cls: Door("https://x.invalid", KEY, spy)))
        monkeypatch.setattr(entry, "load_handler", lambda kind: handler)
        try:
            result = entry.main(list(args))
        except Exception as err:  # noqa: BLE001
            result = err
        cap = capsys.readouterr()
        return result, w, reports, cap.out + cap.err
    return go


def publishes(ctx):
    ctx.publish("calendar", [{"id": "a"}], source="t")
    return "ok"


def test_ok_run_reports_ok_and_names_the_commit(run):
    code, w, reports, out = run(publishes)
    assert code == 0 and w.runs["calendar|all|2026-11-27"]["status"] == "done"
    assert [r["outcome"] for r in reports] == ["ok"]
    assert f"commit {SHA[:12]}" in out


def test_already_ran_today_reads_skipped_not_green(run):
    w = FakeRuntimeWorker()
    run(publishes, w)
    code, _, reports, out = run(publishes, w)
    assert code == 0
    assert reports == [{"job": "calendar", "outcome": "refused", "rows": 0, "detail": reports[0]["detail"]}]
    assert reports[0]["detail"].startswith("skipped: duplicate")
    assert "skipped: duplicate" in out and f"commit {SHA[:12]}" in out


def test_locked_reads_skipped_and_runs_nothing(run):
    w = FakeRuntimeWorker()
    w.refuse_begin = (423, "locked: another calendar Job is running")
    ran = []
    code, _, reports, out = run(lambda ctx: ran.append(1), w)
    assert code == 0 and ran == []
    assert reports[0]["outcome"] == "refused" and reports[0]["detail"] == "skipped: locked: another calendar Job is running"
    assert "skipped: locked" in out and f"commit {SHA[:12]}" in out


def test_budget_skip_reads_skipped_and_names_the_commit(run):
    w = FakeRuntimeWorker()
    w.refuse_parts = True
    code, _, reports, out = run(publishes, w)
    assert code == 0
    assert reports[0]["outcome"] == "refused" and reports[0]["detail"] == "skipped: budget"
    assert f"commit {SHA[:12]}" in out


def test_failure_reports_error_and_names_the_commit(run):
    def boom(ctx):
        raise RuntimeError("source down")
    err, w, reports, out = run(boom)
    assert isinstance(err, RuntimeError)
    assert w.runs["calendar|all|2026-11-27"]["status"] == "failed"
    assert reports[0]["outcome"] == "error" and f"commit {SHA[:12]}" in out


def test_a_shut_market_day_still_names_the_commit(run):
    def shut(url, body):
        if "/api/market/status" in url:
            return 200, {"date": "2026-11-28", "is_trading_day": False}
    code, _, reports, out = run(publishes, args=("screen", "--trading-only"), mutate=shut)
    assert code == 0 and reports[0]["detail"] == "skipped: not a trading day" and f"commit {SHA[:12]}" in out


@pytest.fixture
def summary(monkeypatch, tmp_path):
    path = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(path))
    return lambda: path.read_text() if path.exists() else ""


def _warns(out, kind, reason):
    return f"::warning title={kind} skipped::{kind} skipped: {reason}" in out


def test_the_warning_escapes_what_a_workflow_command_reads(capsys):
    entry.announce_skip("a,b:c", "50% done\r\n::error::forged")
    out = capsys.readouterr().out
    assert out == "::warning title=a%2Cb%3Ac skipped::a,b:c skipped: 50%25 done%0D%0A::error::forged\n"


def test_a_duplicate_skip_is_a_warning_with_a_one_line_summary(run, summary):
    w = FakeRuntimeWorker()
    run(publishes, w)
    code, _, reports, out = run(publishes, w)
    reason = reports[0]["detail"].removeprefix("skipped: ")
    assert code == 0 and reason.startswith("duplicate") and _warns(out, "calendar", reason)
    assert summary() == f"Skipped: calendar: {reason}\n"


def test_a_locked_skip_is_a_warning_with_a_one_line_summary(run, summary):
    w = FakeRuntimeWorker()
    w.refuse_begin = (423, "locked: another calendar Job is running")
    _, _, _, out = run(lambda ctx: None, w)
    assert _warns(out, "calendar", "locked: another calendar Job is running")
    assert summary() == "Skipped: calendar: locked: another calendar Job is running\n"


def test_a_budget_skip_is_a_warning_with_a_one_line_summary(run, summary):
    w = FakeRuntimeWorker()
    w.refuse_parts = True
    code, _, _, out = run(publishes, w)
    assert code == 0 and _warns(out, "calendar", "budget")
    assert summary() == "Skipped: calendar: budget\n"


def test_a_shut_market_skip_is_a_warning_with_a_one_line_summary(run, summary):
    def shut(url, body):
        if "/api/market/status" in url:
            return 200, {"date": "2026-11-28", "is_trading_day": False}
    _, _, _, out = run(publishes, args=("screen", "--trading-only"), mutate=shut)
    assert _warns(out, "screen", "not a trading day")
    assert summary() == "Skipped: screen: not a trading day\n"


def test_a_skip_is_not_a_failure_no_error_annotation_and_exit_zero(run, summary):
    w = FakeRuntimeWorker()
    w.refuse_begin = (423, "locked: x")
    code, _, reports, out = run(lambda ctx: None, w)
    assert code == 0 and "::error" not in out and reports[0]["outcome"] == "refused"


def test_a_failure_is_not_a_skip_no_warning(run, summary):
    def boom(ctx):
        raise RuntimeError("source down")
    _, _, _, out = run(boom)
    assert "::warning" not in out and summary() == ""


@pytest.mark.parametrize("route", ["/api/publish/rows","/api/publish/parts", "/api/publish/finish", "/api/job/end"])
def test_a_refused_publish_prints_its_reason_on_every_path(run, route):
    def refuse(url, body):
        if url.endswith(route):
            return 422, {"published": False, "reason": "fewer than 100 stocks"}
    err, _, _, out = run(publishes, mutate=refuse)
    assert isinstance(err, RuntimeError) and "fewer than 100 stocks" in str(err)
    assert "fewer than 100 stocks" in out


def test_a_finish_that_answers_ok_but_not_published_prints_its_reason(run):
    def held(url, body):
        if url.endswith("/api/publish/finish"):
            return 200, {"published": False, "reason": "fewer than 100 stocks"}
    code, _, _, out = run(publishes, mutate=held)
    assert code == 0 and "not published: fewer than 100 stocks" in out


def test_a_refused_begin_with_another_status_prints_its_reason(run):
    err, _, _, _out = run(publishes, mutate=lambda url, body: (503, {"reason": "database refusing"}) if url.endswith("/api/job/begin") else None)
    assert isinstance(err, RuntimeError) and "database refusing" in str(err)
