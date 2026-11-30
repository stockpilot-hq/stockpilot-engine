import io
import json
import sys
import urllib.error

import pytest

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parents[1] / "runtime"))
from fake_runtime_worker import KEY, FakeRuntimeWorker

from stockpilot.io import Door
from stockpilot.jobs import dividends as dv
from stockpilot.jobs import usprices as up
from stockpilot.runtime import run_job


def too_many(url):
    return urllib.error.HTTPError(url, 429, "Too Many Requests", {}, None)  # type: ignore[arg-type]


def div_chart(t=1752537600, a=3.5):
    return {"chart": {"result": [{"events": {"dividends": {str(t): {"date": t, "amount": a}}}}]}}


def us_chart():
    return {"chart": {"result": [{"timestamp": [1767225600, 1767312000], "indicators": {"quote": [{"close": [10.0, 11.0]}]}}]}}


def run(kind, module, feed, symbols=("AAA", "BBB"), sleeps=None):
    w = FakeRuntimeWorker()
    posted = []
    orig = w.transport
    waits = sleeps if sleeps is not None else []

    def transport(method, url, headers, body):
        if url.endswith("/api/money/held-symbols"):
            return 200, {"symbols": list(symbols), "since": "2024-01-01"}
        if url.endswith("/api/money/us-symbols"):
            return 200, {"symbols": list(symbols), "since": "2026-01-01", "fx_since": "2026-01-01"}
        if url.endswith("/api/money/fx-refresh"):
            return 200, {"added": 0}
        if url.endswith(("/api/money/dividends", "/api/money/us-prices")):
            posted.append(json.loads(body)["symbol"])
            return 200, {"stored": 1}
        return orig(method, url, headers, body)

    out = io.StringIO()
    def handler(ctx):
        return module.run(ctx, fetch_json=feed, sleep=waits.append)
    try:
        run_job(kind, handler, door=Door("https://x.invalid", KEY, transport), day="2026-11-28", out=out)
    finally:
        run.log, run.posted, run.waits, run.worker = out.getvalue(), posted, waits, w
    return run


def test_dividends_back_off_on_a_429_and_then_succeed():
    attempts = {"AAA": 0}

    def raw(url):
        if "AAA" in url:
            attempts["AAA"] += 1
            if attempts["AAA"] < 3:
                raise too_many(url)
        return div_chart()

    # the shared backoff wraps the raw fetch, as in production
    feed = dv.yahoo.resilient(raw, lambda s: None)
    r = run("dividends", dv, feed)
    assert attempts["AAA"] == 3
    assert r.posted == ["AAA", "BBB"]


def test_dividends_are_spaced_out_between_stocks():
    r = run("dividends", dv, lambda url: div_chart())
    assert dv.PAUSE in r.waits


def test_a_persistent_429_on_one_stock_finishes_green_and_counts_it():
    def feed(url):
        if "AAA" in url:
            raise too_many(url)
        return div_chart()

    r = run("dividends", dv, feed)
    assert r.posted == ["BBB"]
    assert "1 missed" in r.log and "AAA" not in r.log


def test_dividends_fail_when_every_stock_is_missed_and_the_log_counts_them():
    def feed(url):
        raise too_many(url)

    with pytest.raises(RuntimeError, match="no dividend feed could be read for 2 stocks"):
        run("dividends", dv, feed)


def test_usprices_count_the_symbols_it_missed():
    def feed(url):
        if "AAA" in url:
            raise too_many(url)
        return us_chart()

    r = run("usprices", up, feed)
    assert r.posted == ["BBB"]
    assert "1 missed" in r.log and "AAA" not in r.log


def test_usprices_and_dividends_share_one_backoff():
    assert up.yahoo is dv.yahoo


@pytest.fixture(autouse=True)
def no_pause(monkeypatch):
    monkeypatch.setattr(up, "PAUSE", 0)


def refused_feed(calls):
    def feed(url):
        calls.append(url)
        raise too_many(url)
    return feed


def test_resilient_stops_after_three_symbols_in_a_row_are_refused():
    calls, waits = [], []
    get = dv.yahoo.resilient(refused_feed(calls), waits.append)
    for symbol in ("AAA", "BBB"):
        with pytest.raises(urllib.error.HTTPError):
            get(f"https://query1.finance.yahoo.com/{symbol}")
    with pytest.raises(dv.yahoo.Refused):
        get("https://query1.finance.yahoo.com/CCC")
    attempts = len(calls)
    with pytest.raises(dv.yahoo.Refused):
        get("https://query1.finance.yahoo.com/DDD")
    assert len(calls) == attempts and waits == [10, 20, 40] * 3


def test_a_read_that_works_resets_the_refusal_count():
    calls = []
    answers = iter([False] * 16 + [True] + [False] * 8)

    def feed(url):
        calls.append(url)
        if next(answers):
            return {"ok": 1}
        raise too_many(url)

    get = dv.yahoo.resilient(feed, lambda s: None)
    for _ in range(2):
        with pytest.raises(urllib.error.HTTPError):
            get("https://query1.finance.yahoo.com/a")
    assert get("https://query1.finance.yahoo.com/b") == {"ok": 1}
    with pytest.raises(urllib.error.HTTPError):
        get("https://query1.finance.yahoo.com/c")


def test_dividends_stop_early_when_yahoo_refuses_every_stock_and_count_them_all():
    calls = []
    syms = ("AAA", "BBB", "CCC", "DDD", "EEE")
    feed = dv.yahoo.resilient(refused_feed(calls), lambda s: None)
    with pytest.raises(RuntimeError, match="no dividend feed could be read for 5 stocks") as e:
        run("dividends", dv, feed, symbols=syms)
    assert "refusing" in str(e.value)
    assert len(calls) == 3 * 4 * 2   # three stocks, four rounds, two hosts; DDD and EEE never tried


def test_dividends_keep_what_was_read_when_yahoo_starts_refusing_midway():
    syms = ("AAA", "BBB", "CCC", "DDD", "EEE", "FFF")

    def raw(url):
        if "AAA" in url:
            return div_chart()
        raise too_many(url)

    r = run("dividends", dv, dv.yahoo.resilient(raw, lambda s: None), symbols=syms)
    assert r.posted == ["AAA"]
    assert "5 missed" in r.log and "BBB" not in r.log


def test_usprices_stop_early_and_count_every_symbol_not_read():
    calls = []
    syms = ("AAA", "BBB", "CCC", "DDD")
    feed = up.yahoo.resilient(refused_feed(calls), lambda s: None)
    with pytest.raises(RuntimeError, match="4 without prices"):
        run("usprices", up, feed, symbols=syms)
    assert len(calls) == 3 * 4 * 2


def test_a_server_error_never_counts_as_a_refusal_and_resets_the_count():
    def feed(url):
        if "/s5xx" in url:
            raise urllib.error.HTTPError(url, 500, "Server Error", {}, None)  # type: ignore[arg-type]
        raise too_many(url)

    get = dv.yahoo.resilient(feed, lambda s: None)
    for name in ("a", "b", "s5xx", "c", "d"):
        with pytest.raises(urllib.error.HTTPError):
            get(f"https://query1.finance.yahoo.com/{name}")
    with pytest.raises(dv.yahoo.Refused):
        get("https://query1.finance.yahoo.com/e")


def test_usprices_refusal_message_and_count():
    feed = up.yahoo.resilient(refused_feed([]), lambda s: None)
    with pytest.raises(RuntimeError, match="refusing this runner") as e:
        run("usprices", up, feed, symbols=("AAA", "BBB", "CCC", "DDD"))
    assert "4 without prices" in str(e.value)


def test_usprices_keep_what_was_read_when_yahoo_starts_refusing_midway():
    def raw(url):
        if "AAA" in url:
            return us_chart()
        raise too_many(url)

    r = run("usprices", up, up.yahoo.resilient(raw, lambda s: None), symbols=("AAA", "BBB", "CCC", "DDD", "EEE"))
    assert r.posted == ["AAA"]
    assert "4 missed" in r.log and "BBB" not in r.log
