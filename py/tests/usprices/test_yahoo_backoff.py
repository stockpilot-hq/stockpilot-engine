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


def test_a_persistent_429_on_one_stock_finishes_green_and_names_it():
    def feed(url):
        if "AAA" in url:
            raise too_many(url)
        return div_chart()

    r = run("dividends", dv, feed)
    assert r.posted == ["BBB"]
    assert "missed AAA" in r.log


def test_dividends_fail_when_every_stock_is_missed():
    def feed(url):
        raise too_many(url)

    with pytest.raises(RuntimeError, match="AAA, BBB"):
        run("dividends", dv, feed)


def test_usprices_name_the_symbols_it_missed():
    def feed(url):
        if "AAA" in url:
            raise too_many(url)
        return us_chart()

    r = run("usprices", up, feed)
    assert r.posted == ["BBB"]
    assert "missed AAA" in r.log


def test_usprices_and_dividends_share_one_backoff():
    assert up.resilient is dv.yahoo.resilient


@pytest.fixture(autouse=True)
def no_pause(monkeypatch):
    monkeypatch.setattr(up, "PAUSE", 0)
