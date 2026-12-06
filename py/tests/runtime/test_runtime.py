import io
import json
from datetime import date

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.runtime import JobClient, parse_range, run_job
from stockpilot.runtime.progress import Progress


TRADE = {"account": "main", "source": "statement", "trade_key": "t1", "source_ref": "r1", "kind": "stock", "symbol": "AAA",
         "isin": None, "side": "buy", "trade_date": "2026-11-27", "quantity": 1.0, "price": 10.0}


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


def test_a_job_keeps_its_rows_and_reports_ok_to_admin():
    w = FakeRuntimeWorker()
    out = io.StringIO()
    reports = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/health/job"):
            reports.append(json.loads(body))
            return 200, {"status": "ok"}
        return orig(method, url, headers, body)

    def handler(ctx):
        ctx.record("document_trades", [TRADE])
        return "ok then"

    run_job("feeds", handler, door=Door("https://x.invalid", KEY, spy), day="2026-11-27", out=out)
    assert [r["trade_key"] for r in w.ingested["document_trades"]] == ["t1"]
    assert [json.loads(x)["seq"] for x in out.getvalue().splitlines()] == [1, 2, 3, 4]  # started, kept, result, rows written
    assert reports == [{"job": "feeds", "outcome": "ok", "rows": 1}]


def test_a_job_asks_the_worker_for_no_run_key_and_no_lock():
    w = FakeRuntimeWorker()
    run_job("feeds", lambda ctx: "ok", door=door(w), day="2026-11-27", out=io.StringIO())
    run_job("feeds", lambda ctx: "ok", door=door(w), day="2026-11-27", out=io.StringIO())  # the same day twice is fine
    assert not [c for c in w.calls if c[1].startswith("/api/job/")]


def test_every_job_run_ends_with_a_line_naming_the_rows_it_wrote():
    w = FakeRuntimeWorker()
    out = io.StringIO()
    run_job("feeds", lambda ctx: ctx.record("document_trades", [TRADE]) and "ok", door=door(w), out=out)
    last = [json.loads(x) for x in out.getvalue().splitlines()][-1]
    assert last["text"] == "rows written: 1"


def test_a_kept_record_goes_through_the_ingest_door_not_the_publish_door():
    w = FakeRuntimeWorker()
    run_job("documents", lambda ctx: ctx.record("document_trades", [TRADE]) and "ok",
            door=door(w), out=io.StringIO())
    assert [r["trade_key"] for r in w.ingested["document_trades"]] == ["t1"]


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
        run_job("feeds", boom, door=Door("https://x.invalid", KEY, spy), out=io.StringIO())
    assert reports[0]["outcome"] == "error" and reports[0]["detail"] == "boom"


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
