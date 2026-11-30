"""History's series run reads /api/stocks/tracked, the stocks the owners hold or watch, so its log prints counts only (#281).
The names reach Admin's Job health through the report. Sentinel names stand for held symbols."""
import json
from datetime import date, timedelta

import duckdb
import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import history as hist
from stockpilot.runtime import entry

SHA = "0123456789abcdef0123456789abcdef01234567"
NAMES = ("ZQXAAA", "ZQXBBB", "ZQXCCC")


def series_run(monkeypatch, capsys, days_of):
    """Run the history series Job; `days_of` maps a sentinel name to how many days the price files hold for it."""
    con = duckdb.connect()
    con.execute("create table prices (exchange varchar, symbol varchar, code varchar, date date, open double, high double, "
                "low double, close double, prev_close double, volume bigint)")
    for name, days in days_of.items():
        for i in range(days):
            con.execute("insert into prices values ('NSE', ?, null, ?, 1, 1, 1, 10, 10, 5)", [name, date(2025, 1, 1) + timedelta(days=i)])
    w = FakeRuntimeWorker()
    reports: list[dict] = []
    orig = w.transport

    def spy(method, url, headers, body):
        if url.endswith("/api/health/job"):
            reports.append(json.loads(body))
            return 200, {"status": "ok"}
        if url.endswith("/api/stocks/tracked"):
            return 200, {"stocks": [{"symbol": n, "as_of": None} for n in NAMES]}
        if url.endswith("/api/stocks/series"):
            return 200, {"stored": 1}
        return orig(method, url, headers, body)

    monkeypatch.setenv("STOCKPILOT_VERSION", SHA)
    monkeypatch.setattr(entry.Door, "from_env", classmethod(lambda cls: Door("https://x.invalid", KEY, spy)))
    monkeypatch.setattr(entry, "load_handler", lambda k: lambda ctx: hist.refresh_series(ctx, date(2026, 11, 27), con=con))
    try:
        result = entry.main(["history", "--subject", "series", "--day", "2026-11-27"])
    except BaseException as err:  # noqa: BLE001
        result = err
    cap = capsys.readouterr()
    return result, reports, cap.out + cap.err + (f"\n{type(result).__name__}: {result}" if isinstance(result, BaseException) else "")


def holds_no_name(text):
    assert not [n for n in NAMES if n in text], text


def test_a_failed_series_run_prints_counts_and_names_the_thin_stocks_to_admin_only(monkeypatch, capsys):
    result, reports, text = series_run(monkeypatch, capsys, {})
    assert isinstance(result, RuntimeError)
    holds_no_name(text)
    assert "0 of 3" in text
    assert reports[0]["outcome"] == "error" and all(n in reports[0]["detail"] for n in NAMES)


def test_a_partial_series_run_prints_counts_and_names_the_thin_stocks_to_admin_only(monkeypatch, capsys):
    result, reports, text = series_run(monkeypatch, capsys, {"ZQXAAA": 300, "ZQXBBB": 300, "ZQXCCC": 10})
    assert result == 0
    holds_no_name(text)
    assert "1 without enough days" in text
    assert reports[0]["outcome"] == "ok" and "ZQXCCC" in reports[0]["detail"]


@pytest.mark.parametrize("kind", ["history"])
def test_history_is_classed_private(kind):
    from stockpilot.runtime.itemclass import PRIVATE, item_class
    assert item_class(kind) == PRIVATE
