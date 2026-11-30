import io
import json
from datetime import date

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.runtime import JobClient, JobRefused, parse_range, row_id, run_job, stable_rows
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
    assert [json.loads(x)["seq"] for x in out.getvalue().splitlines()] == [1, 2, 3, 4, 5]  # started, parts, published, result, rows written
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


def test_publish_writes_parts_before_the_finish_and_reports_rows():
    w = FakeRuntimeWorker()
    def handler(ctx):
        ctx.publish("calendar", [{"id": "b"}, {"id": "a"}], source="t")
        return "ok"
    run_job("calendar", handler, door=door(w), out=io.StringIO(), run_id="calendar-20261127-aaaa0001")
    parts = w.parts[("calendar", "calendar-20261127-aaaa0001")]
    assert set(parts) == {"meta", "all"} and parts["meta"]["rows"] == 2
    paths = [c[1] for c in w.calls]
    assert paths.index("/api/publish/parts") < paths.index("/api/publish/finish")
    end = w.runs["calendar|all|*"]
    assert end["status"] == "done"


def test_every_job_run_ends_with_a_line_naming_the_rows_it_wrote():
    w = FakeRuntimeWorker()

    def handler(ctx):
        ctx.publish("calendar", [{"id": "b"}, {"id": "a"}], source="t")
        return "ok"
    out = io.StringIO()
    run_job("calendar", handler, door=door(w), out=out)
    last = [json.loads(x) for x in out.getvalue().splitlines()][-1]
    assert last["text"].startswith("rows written: ") and int(last["text"].split(": ")[1]) >= 2


def test_a_dataset_with_no_layout_writes_no_parts():
    w = FakeRuntimeWorker()
    run_job("history", lambda ctx: ctx.publish("history", [{"id": "1"}], source="t") and "ok", door=door(w), out=io.StringIO())
    assert w.part_calls == []


def test_a_budget_refusal_is_reported_refused_not_a_failure():
    w = FakeRuntimeWorker()
    w.refuse_parts = True
    reports = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/health/job"):
            reports.append(json.loads(body))
            return 200, {"status": "skipped"}
        return orig(method, url, headers, body)
    run_job("calendar", lambda ctx: ctx.publish("calendar", [{"id": "a"}], source="t") and "ok",
            door=Door("https://x.invalid", KEY, spy), out=io.StringIO())
    assert reports == [{"job": "calendar", "outcome": "refused", "rows": 0, "detail": "skipped: budget"}]


def test_a_budget_refusal_still_applies_to_a_rerun():
    w = FakeRuntimeWorker()
    w.refuse_parts = True
    reports = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/health/job"):
            reports.append(json.loads(body))
            return 200, {"status": "skipped"}
        return orig(method, url, headers, body)
    run_job("calendar", lambda ctx: ctx.publish("calendar", [{"id": "a"}], source="t") and "ok",
            door=Door("https://x.invalid", KEY, spy), rerun=True, out=io.StringIO())
    assert reports == [{"job": "calendar", "outcome": "refused", "rows": 0, "detail": "skipped: budget"}]
    assert w.parts == {}


def test_a_failed_job_reports_error_and_a_missing_route_changes_nothing():
    w = FakeRuntimeWorker()
    reports = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/health/job"):
            reports.append(json.loads(body))
            return 404, {}
        return orig(method, url, headers, body)

    def boom(ctx):
        raise RuntimeError("boom")
    with pytest.raises(RuntimeError):
        run_job("calendar", boom, door=Door("https://x.invalid", KEY, spy), out=io.StringIO())
    assert reports[0]["outcome"] == "error" and reports[0]["detail"] == "boom"


def test_trading_only_exits_quietly_on_a_shut_day(monkeypatch, capsys):
    from stockpilot.runtime import entry
    w = FakeRuntimeWorker()
    orig = w.transport
    def spy(method, url, headers, body):
        if "/api/market/status" in url:
            return 200, {"date": "2026-11-28", "is_trading_day": False}
        return orig(method, url, headers, body)
    monkeypatch.setenv("STOCKPILOT_API_URL", "https://x.invalid")
    monkeypatch.setenv("STOCKPILOT_INGEST_KEY", KEY)
    monkeypatch.setattr(entry.Door, "from_env", classmethod(lambda cls: Door("https://x.invalid", KEY, spy)))
    assert entry.main(["screen", "--trading-only"]) == 0
    assert "not a trading day" in capsys.readouterr().out
    assert w.runs == {}


def test_a_refused_batch_leaves_the_pointer_alone():
    w = FakeRuntimeWorker()
    w.refuse_parts = True
    run_job("calendar", lambda ctx: ctx.publish("calendar", [{"id": "a"}], source="t") and "ok", door=door(w), out=io.StringIO())
    paths = [c[1] for c in w.calls]
    assert "/api/publish/finish" not in paths and "/api/publish/rows" not in paths


def test_parts_go_in_requests_of_about_a_megabyte():
    from stockpilot.runtime import JobClient
    w = FakeRuntimeWorker()
    parts = {f"s{i:04d}": {"rows": ["x" * 40_000]} for i in range(60)}
    out = JobClient(door(w)).publish_parts("facts", "r1", parts)
    assert out["written"] == 60 and len(w.part_calls) >= 2
    assert all(len(c["parts"]) <= 25 for c in w.part_calls)


def test_the_largest_parts_are_sent_first_so_a_cap_on_KV_copies_keeps_them():
    from stockpilot.runtime import JobClient
    w = FakeRuntimeWorker()
    parts = {f"s{i:04d}": {"rows": ["x" * (100 + i)]} for i in range(30)}
    JobClient(door(w)).publish_parts("facts", "r1", parts, batch=10)
    sent = [p["part"] for c in w.part_calls for p in c["parts"]]
    assert sent == sorted(parts, reverse=True)


def test_the_trading_gate_reports_skipped_and_runs_anyway_when_the_worker_cannot_answer(monkeypatch, capsys):
    from stockpilot.runtime import entry
    w = FakeRuntimeWorker()
    seen = []
    orig = w.transport
    mode = {"down": False}

    def spy(method, url, headers, body):
        if "/api/market/status" in url:
            if mode["down"]:
                raise OSError("down")
            return 200, {"date": "2026-11-28", "is_trading_day": False}
        if url.endswith("/api/health/job"):
            seen.append(json.loads(body))
        return orig(method, url, headers, body)
    monkeypatch.setattr(entry.Door, "from_env", classmethod(lambda cls: Door("https://x.invalid", KEY, spy)))
    assert entry.main(["screen", "--trading-only"]) == 0
    assert seen == [{"job": "screen", "outcome": "refused", "rows": 0, "detail": "skipped: not a trading day"}]
    mode["down"] = True
    monkeypatch.setattr(entry, "load_handler", lambda kind: (lambda ctx: "ran"))
    assert entry.main(["screen", "--trading-only"]) == 0
    assert "running anyway" in capsys.readouterr().out and "screen|all|" in "".join(w.runs)


def test_a_failure_in_a_retry_chain_reports_nothing_so_one_issue_opens_after_the_last(monkeypatch):
    monkeypatch.setenv("STOCKPILOT_RETRY", "1")
    w = FakeRuntimeWorker()
    reports = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/health/job"):
            reports.append(json.loads(body))
        return orig(method, url, headers, body)

    def boom(ctx):
        raise RuntimeError("boom")
    with pytest.raises(RuntimeError):
        run_job("calendar", boom, door=Door("https://x.invalid", KEY, spy), out=io.StringIO())
    assert reports == []


def test_a_job_report_keeps_a_detail_naming_many_misses_whole():
    names = ", ".join(f"ZQX{i:03d}" for i in range(150))
    detail = f"missed {names}"
    assert 300 < len(detail) < 2000
    sent = []

    def spy(method, url, headers, body):
        sent.append(json.loads(body))
        return 200, {"status": "ok"}

    JobClient(Door("https://x.invalid", KEY, spy)).report("usprices", "ok", 0, detail)
    assert sent[0]["detail"] == detail
    JobClient(Door("https://x.invalid", KEY, spy)).report("usprices", "ok", 0, "z" * 2500)
    assert len(sent[1]["detail"]) == 2000
