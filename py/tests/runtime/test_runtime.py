import io
import json
from datetime import date

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.runtime import JobClient, JobRefused, parse_range, run_job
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


def test_a_job_begins_keeps_its_rows_and_ends():
    w = FakeRuntimeWorker()
    out = io.StringIO()

    def handler(ctx):
        ctx.record("document_trades", [TRADE])
        return "ok then"

    run_id = run_job("feeds", handler, door=door(w), day="2026-11-27", out=out)
    assert w.runs["feeds|all|2026-11-27"]["status"] == "done"
    assert w.runs["feeds|all|2026-11-27"]["run_id"] == run_id
    assert [r["trade_key"] for r in w.ingested["document_trades"]] == ["t1"]
    assert [json.loads(x)["seq"] for x in out.getvalue().splitlines()] == [1, 2, 3, 4]  # started, kept, result, rows written
    assert "usually about 12 seconds" in out.getvalue()


def test_a_failing_handler_ends_the_job_failed_and_raises():
    w = FakeRuntimeWorker()

    def handler(ctx):
        raise RuntimeError("source down")

    with pytest.raises(RuntimeError, match="source down"):
        run_job("feeds", handler, door=door(w), day="2026-11-27", out=io.StringIO())
    row = w.runs["feeds|all|2026-11-27"]
    assert (row["status"], row["error"]) == ("failed", "source down")


def test_a_refused_begin_runs_nothing():
    w = FakeRuntimeWorker()
    w.refuse_begin = (423, "locked: another calendar Job is running")
    ran = []
    with pytest.raises(JobRefused) as err:
        run_job("feeds", lambda ctx: ran.append(1), door=door(w), day="2026-11-27", out=io.StringIO())
    assert err.value.status == 423 and ran == []


def test_a_second_identical_job_is_refused_until_it_is_rerun():
    w = FakeRuntimeWorker()
    first = lambda: run_job("feeds", lambda ctx: "ok", door=door(w), day="2026-11-27", out=io.StringIO())
    first()
    with pytest.raises(JobRefused):
        first()
    run_job("feeds", lambda ctx: "ok", door=door(w), day="2026-11-27", rerun=True, out=io.StringIO())
    assert w.runs["feeds|all|2026-11-27"]["status"] == "done"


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
