"""A Job's outcome as the owner reads it: Admin's health line, driven through `run_kind` against the in-memory ingest door (#197).

Local only: no network, no production, no database rows read.
"""
import json

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.runtime import entry


@pytest.fixture
def run(monkeypatch):
    """Run `run_kind` for a Job whose handler is given; returns (raised error or None, worker, health reports)."""
    def go(handler, worker=None, kind="feeds"):
        w = worker or FakeRuntimeWorker()
        reports: list[dict] = []
        orig = w.transport

        def spy(method, url, headers, body):
            if url.endswith("/api/health/job"):
                reports.append(json.loads(body))
                return 200, {"status": "ok"}
            return orig(method, url, headers, body)
        monkeypatch.setattr(entry, "load_handler", lambda k: handler)
        try:
            entry.run_kind(Door("https://x.invalid", KEY, spy), kind, day="2026-11-27")
            err = None
        except Exception as e:  # noqa: BLE001
            err = e
        return err, w, reports
    return go


TRADE = {"account": "main", "source": "statement", "trade_key": "t1", "source_ref": "r1", "kind": "stock", "symbol": "AAA",
         "isin": None, "side": "buy", "trade_date": "2026-11-27", "quantity": 1.0, "price": 10.0}


def keeps_a_row(ctx):
    ctx.record("document_trades", [TRADE])
    return "ok"


def test_an_ok_run_reports_ok_with_the_rows_it_kept(run):
    err, w, reports = run(keeps_a_row)
    assert err is None and [r["trade_key"] for r in w.ingested["document_trades"]] == ["t1"]
    assert reports == [{"job": "feeds", "outcome": "ok", "rows": 1}]


def test_running_the_same_day_twice_is_not_refused(run):
    w = FakeRuntimeWorker()
    run(keeps_a_row, w)
    err, _, reports = run(keeps_a_row, w)
    assert err is None and [r["outcome"] for r in reports] == ["ok"]


def test_a_failure_reports_error_and_raises(run):
    def boom(ctx):
        raise RuntimeError("source down")
    err, _, reports = run(boom)
    assert isinstance(err, RuntimeError) and str(err) == "source down"
    assert reports[0]["outcome"] == "error" and reports[0]["detail"] == "source down"
