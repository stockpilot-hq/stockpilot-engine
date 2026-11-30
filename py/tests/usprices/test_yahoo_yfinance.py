import sys
import types
import urllib.error
from datetime import date

import pandas as pd
import pytest
from stockpilot.jobs import dividends as dv
from stockpilot.jobs import usprices as up
from stockpilot.sources import yahoo


class RateLimit(Exception):
    pass


class Missing(Exception):
    pass


def fake_yfinance(monkeypatch, frame=None, error=None):
    calls = []

    class Ticker:
        def __init__(self, symbol):
            calls.append(symbol)

        def history(self, **kw):
            calls.append(kw)
            if error:
                raise error
            return frame

    mod = types.ModuleType("yfinance")
    mod.Ticker = Ticker
    exc = types.ModuleType("yfinance.exceptions")
    exc.YFRateLimitError = RateLimit
    exc.YFTickerMissingError = Missing
    mod.exceptions = exc
    mod.config = types.SimpleNamespace(debug=types.SimpleNamespace(hide_exceptions=True))
    monkeypatch.setitem(sys.modules, "yfinance", mod)
    monkeypatch.setitem(sys.modules, "yfinance.exceptions", exc)
    fake_yfinance.module = mod
    return calls


def frame():
    idx = pd.DatetimeIndex(["2026-03-02", "2026-03-03", "2026-03-04"], tz="Asia/Kolkata")
    return pd.DataFrame({"Close": [100.0, float("nan"), 102.5], "Dividends": [0.0, 3.5, 0.0]}, index=idx)


URL = "https://query1.finance.yahoo.com/v8/finance/chart/ABC.NS?period1=1767225600&period2=1772409540&interval=1d&events=div"


def test_the_chart_answer_has_the_shape_both_jobs_already_parse(monkeypatch):
    calls = fake_yfinance(monkeypatch, frame())
    chart = yahoo.via_yfinance(URL)
    assert calls[0] == "ABC.NS"
    assert up.closes(chart) == [{"date": "2026-03-02", "close": 100.0}, {"date": "2026-03-04", "close": 102.5}]
    assert dv.dividends(chart) == [{"ex_date": "2026-03-03", "per_share": 3.5}]


def test_the_window_is_the_url_period_with_the_last_day_included(monkeypatch):
    calls = fake_yfinance(monkeypatch, frame())
    yahoo.via_yfinance(URL)
    kw = calls[1]
    assert kw["start"] == date(2026, 1, 1) and kw["end"] == date(2026, 3, 2)
    assert kw["interval"] == "1d" and kw["auto_adjust"] is False


def test_an_empty_frame_is_an_empty_chart(monkeypatch):
    fake_yfinance(monkeypatch, pd.DataFrame())
    chart = yahoo.via_yfinance(URL)
    assert up.closes(chart) == [] and dv.dividends(chart) == []


def test_a_rate_limit_becomes_the_429_the_backoff_and_breaker_know(monkeypatch):
    fake_yfinance(monkeypatch, error=RateLimit("Too Many Requests"))
    with pytest.raises(urllib.error.HTTPError) as e:
        yahoo.via_yfinance(URL)
    assert e.value.code == 429


def test_both_jobs_read_through_yfinance_by_default(monkeypatch):
    seen = []
    monkeypatch.setattr(yahoo, "via_yfinance", lambda url: seen.append(url) or {"chart": {"result": []}})
    run_default("dividends", dv)          # a stock with no dividends is a read, not a miss
    with pytest.raises(RuntimeError, match="no prices posted"):
        run_default("usprices", up)
    assert len(seen) == 2


def run_default(kind, mod):
    import io
    import json
    import sys as _s
    from pathlib import Path
    _s.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
    from fake_runtime_worker import KEY, FakeRuntimeWorker
    from stockpilot.io import Door
    from stockpilot.runtime import run_job
    w = FakeRuntimeWorker()
    orig = w.transport

    def transport(method, url, headers, body):
        if url.endswith("/api/money/held-symbols"):
            return 200, {"symbols": ["AAA"], "since": "2024-01-01"}
        if url.endswith("/api/money/us-symbols"):
            return 200, {"symbols": ["AAA"], "since": "2026-01-01", "fx_since": "2026-01-01"}
        if url.endswith("/api/money/fx-refresh"):
            return 200, {"added": 0}
        return orig(method, url, headers, body)

    run_job(kind, lambda ctx: mod.run(ctx, sleep=lambda s: None), door=Door("https://x.invalid", KEY, transport),
            day="2026-11-28", out=io.StringIO())
    json.dumps({})


def test_yfinance_is_told_to_raise_instead_of_hiding_errors(monkeypatch):
    fake_yfinance(monkeypatch, frame())
    yahoo.via_yfinance(URL)
    assert fake_yfinance.module.config.debug.hide_exceptions is False


def test_a_timeout_is_an_error_the_backoff_retries_not_an_empty_answer(monkeypatch):
    fake_yfinance(monkeypatch, error=TimeoutError("read timed out"))
    with pytest.raises(OSError, match="timed out"):
        yahoo.via_yfinance(URL)
    fake_yfinance(monkeypatch, error=ValueError("bad json"))
    with pytest.raises(OSError, match="bad json"):
        yahoo.via_yfinance(URL)


def test_a_symbol_yahoo_does_not_have_is_an_empty_answer(monkeypatch):
    fake_yfinance(monkeypatch, error=Missing("possibly delisted"))
    assert yahoo.via_yfinance(URL) == {"chart": {"result": []}}
