import io
import json
from datetime import date

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker

from stockpilot.io import Door
from stockpilot.runtime import JobRefused, parse_range, row_id, run_job, stable_rows
from stockpilot.runtime.progress import Progress


def door(worker):
    return Door("https://x.invalid", KEY, worker.transport)


def test_range_defaults_to_the_day_and_checks_order():
    today = date(2026, 11, 27)
    assert str(parse_range(None, None, today)) == "2026-11-27..2026-11-27"
    assert str(parse_range("2026-11-20", None, today)) == "2026-11-20..2026-11-20"
    assert [d.day for d in parse_range("2026-11-25", "2026-11-27", today).days()] == [25, 26, 27]
    with pytest.raises(ValueError, match="before it starts"):
        parse_range("2026-11-27", "2026-11-20", today)
    with pytest.raises(ValueError, match="must be a day"):
        parse_range("27/11/2026", None, today)


def test_row_ids_depend_on_the_natural_key_only():
    assert row_id("holiday", "2026-12-25") == row_id("holiday", "2026-12-25")
    assert row_id("holiday", "2026-12-25") != row_id("holiday", "2026-12-26")
    rows = [{"id": "b", "n": 1}, {"id": "a", "n": 2}, {"id": "b", "n": 3}]
    assert stable_rows(rows) == [{"id": "a", "n": 2}, {"id": "b", "n": 3}]


def test_progress_lines_are_numbered_from_one_without_gaps():
    out = io.StringIO()
    p = Progress("r1", out)
    p.line("one")
    p.line("two", "ok")
    lines = [json.loads(x) for x in out.getvalue().splitlines()]
    assert [x["seq"] for x in lines] == [1, 2]
    assert lines[1]["state"] == "ok"
    with pytest.raises(ValueError):
        p.line("bad", "maybe")


def test_a_job_begins_publishes_and_ends():
    w = FakeRuntimeWorker()
    out = io.StringIO()

    def handler(ctx):
        ctx.publish("calendar", [{"id": "x", "kind": "holiday"}], source="test", as_of="2026-11-27")
        return "ok then"

    run_id = run_job("calendar", handler, door=door(w), day="2026-11-27", out=out)
    assert w.runs["calendar|all|2026-11-27"]["status"] == "done"
    assert w.runs["calendar|all|2026-11-27"]["run_id"] == run_id
    assert list(w.rows["calendar"]) == ["x"]
    assert [json.loads(x)["seq"] for x in out.getvalue().splitlines()] == [1, 2, 3, 4]   # started, code version, the dataset line, the result
    assert "usually about 12 seconds" in out.getvalue()


def test_a_failing_handler_ends_the_job_failed_and_raises():
    w = FakeRuntimeWorker()

    def handler(ctx):
        raise RuntimeError("source down")

    with pytest.raises(RuntimeError, match="source down"):
        run_job("calendar", handler, door=door(w), day="2026-11-27", out=io.StringIO())
    row = w.runs["calendar|all|2026-11-27"]
    assert (row["status"], row["error"]) == ("failed", "source down")


def test_a_refused_begin_runs_nothing():
    w = FakeRuntimeWorker()
    w.refuse_begin = (423, "locked: another calendar Job is running")
    ran = []
    with pytest.raises(JobRefused) as err:
        run_job("calendar", lambda ctx: ran.append(1), door=door(w), day="2026-11-27", out=io.StringIO())
    assert err.value.status == 423 and ran == []


def test_a_second_identical_job_is_refused_and_a_rerun_leaves_the_same_rows():
    w = FakeRuntimeWorker()
    rows = [{"id": row_id("h", "2026-12-25"), "kind": "holiday"}, {"id": row_id("h", "2026-12-26"), "kind": "holiday"}]

    def handler(ctx):
        ctx.publish("calendar", rows + rows[:1], source="test")   # a duplicate row in the batch is sent once

    run_job("calendar", handler, door=door(w), day="2026-11-27", start="2026-11-20", end="2026-11-27", out=io.StringIO())
    first = dict(w.rows["calendar"])
    with pytest.raises(JobRefused):
        run_job("calendar", handler, door=door(w), day="2026-11-27", out=io.StringIO())
    run_job("calendar", handler, door=door(w), day="2026-11-27", start="2026-11-20", end="2026-11-27", rerun=True, out=io.StringIO())
    assert w.rows["calendar"] == first and len(first) == 2


def test_fat_rows_go_in_several_requests():
    from stockpilot.runtime.entry import MAX_BATCH_BYTES, batches

    rows = [{"id": str(i), "blob": "x" * 50_000} for i in range(100)]
    parts = batches(rows)
    assert sum(len(p) for p in parts) == 100 and len(parts) > 5
    assert all(len(__import__("json").dumps(p)) < MAX_BATCH_BYTES + 60_000 for p in parts)
    assert batches([]) == [[]]


def test_a_refused_job_says_nothing_ran_and_never_reaches_admin(tmp_path):
    from stockpilot.runtime.entry import refused

    w = FakeRuntimeWorker()
    w.refuse_begin = (409, "duplicate: calendar|all|2026-11-27")
    with pytest.raises(JobRefused) as err:
        run_job("calendar", lambda ctx: None, door=door(w), day="2026-11-27", out=io.StringIO())
    assert [p for _, p in w.calls] == ["/api/job/begin"]   # no run was started or ended, so Admin counts no failure
    summary, log = tmp_path / "summary.md", io.StringIO()
    assert refused(err.value, {"GITHUB_STEP_SUMMARY": str(summary)}, log) == 0   # a scheduled try stays green
    assert "Nothing ran" in summary.read_text() and "duplicate" in summary.read_text()
    assert "::warning" in log.getvalue() and "409" in log.getvalue()
    assert refused(err.value, {"STOCKPILOT_REFUSED_EXIT": "3"}, io.StringIO()) == 3   # a manual run is red


def test_the_refusal_reason_comes_from_error_or_reason():
    w = FakeRuntimeWorker()
    w.refuse_begin = (423, "locked")
    with pytest.raises(JobRefused, match="423: locked"):
        run_job("calendar", lambda ctx: None, door=door(w), out=io.StringIO())
    from stockpilot.runtime.client import JobClient

    c = JobClient(Door("https://x.invalid", KEY, lambda *a: (422, {"published": False, "reason": "checks failed"})))
    with pytest.raises(RuntimeError, match="answered 422: checks failed"):
        c.publish_finish("calendar", "r1")
    bare = JobClient(Door("https://x.invalid", KEY, lambda *a: (422, None)))
    with pytest.raises(RuntimeError, match="no reason given"):
        bare.publish_finish("calendar", "r1")


def test_the_http_error_body_is_kept(monkeypatch):
    import urllib.error
    import urllib.request

    from stockpilot.io.door import urllib_transport

    def boom(req, timeout):
        raise urllib.error.HTTPError(req.full_url, 422, "x", {}, io.BytesIO(b'{"reason": "held by checks"}'))

    monkeypatch.setattr(urllib.request, "urlopen", boom)
    assert urllib_transport("POST", "https://x.invalid/a", {}, b"{}") == (422, {"reason": "held by checks"})


def test_the_log_names_the_code_that_ran_and_warns_when_it_is_not_the_dispatch():
    from stockpilot.runtime.entry import code_version, version_lines

    sha = code_version()
    assert len(sha) == 40 or sha == "dev"
    old, new = "a" * 40, "b" * 40
    assert version_lines(old, old) == [f"code version {'a' * 12}"]
    lines = version_lines(old, new)
    assert len(lines) == 2 and "not the dispatched bbbbbbbbbbbb" in lines[1]
    out = io.StringIO()
    run_job("calendar", lambda ctx: None, door=door(FakeRuntimeWorker()), out=out)
    assert "code version" in out.getvalue()
