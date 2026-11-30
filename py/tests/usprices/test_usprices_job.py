import io
import json
import sys

import pytest

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parents[1] / "runtime"))
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import usprices as up
from stockpilot.runtime import run_job
from stockpilot.sources import yahoo


def chart(closes):
    ts = [1767225600 + 86400 * i for i in range(len(closes))]
    return {"chart": {"result": [{"timestamp": ts, "indicators": {"quote": [{"close": closes}]}}]}}


def go(series, symbols=("AAA", "BBB")):
    w = FakeRuntimeWorker()
    calls = []
    orig = w.transport

    def transport(method, url, headers, body):
        if url.endswith("/api/money/us-symbols"):
            return 200, {"symbols": list(symbols), "since": "2026-01-01", "fx_since": "2026-01-01"}
        if url.endswith("/api/money/fx-refresh"):
            calls.append(("fx", json.loads(body)))
            return 200, {"added": 3}
        if url.endswith("/api/money/us-prices"):
            calls.append(("prices", json.loads(body)))
            return 200, {"stored": 1}
        return orig(method, url, headers, body)

    def fetch_json(url):
        return series[next(s for s in series if s in url)]

    run_job("usprices", lambda ctx: up.run(ctx, fetch_json=fetch_json), door=Door("https://x.invalid", KEY, transport),
            day="2026-11-28", out=io.StringIO())
    return w, calls


def test_posts_each_symbol_asks_for_rates_and_holds_back_a_jump():
    w, calls = go({"AAA": chart([10.0, 11.0]), "BBB": chart([100.0, 40.0])})
    assert calls[0] == ("fx", {"since": "2026-01-01"})
    assert [c[1]["symbol"] for c in calls if c[0] == "prices"] == ["AAA"]
    assert [(r["symbols"], r["held_back"]) for r in w.rows["usprices"].values()] == [(1, 1)]


def test_fails_when_nothing_could_be_posted():
    with pytest.raises(RuntimeError, match="no prices posted"):
        go({"AAA": None, "BBB": None})


def test_one_symbol_whose_feed_fails_does_not_stop_the_others():
    w = FakeRuntimeWorker()
    calls = []
    orig = w.transport

    def transport(method, url, headers, body):
        if url.endswith("/api/money/us-symbols"):
            return 200, {"symbols": ["AAA", "BBB"], "since": "2026-01-01", "fx_since": "2026-01-01"}
        if url.endswith("/api/money/fx-refresh"):
            return 200, {"added": 0}
        if url.endswith("/api/money/us-prices"):
            calls.append(json.loads(body)["symbol"])
            return 200, {"stored": 1}
        return orig(method, url, headers, body)

    def fetch_json(url):
        if "AAA" in url:
            raise OSError("feed down")
        return chart([10.0, 11.0])

    run_job("usprices", lambda ctx: up.run(ctx, fetch_json=fetch_json), door=Door("https://x.invalid", KEY, transport),
            day="2026-11-28", out=io.StringIO())
    assert calls == ["BBB"]


def test_resilient_retries_a_429_on_the_other_host_and_then_after_a_wait():
    import urllib.error
    from datetime import date
    seen, waits = [], []

    def flaky(url):
        seen.append(url)
        if len(seen) < 4:
            raise urllib.error.HTTPError(url, 429, "Too Many Requests", {}, None)  # type: ignore[arg-type]
        return {"ok": url}

    got = yahoo.resilient(flaky, waits.append)(up.chart_url("AAA", date(2026, 1, 1), date(2026, 1, 5)))
    assert "query2" in seen[1] and "query1" in seen[2]
    assert waits == [10] and got["ok"] == seen[3]


def test_resilient_gives_up_with_the_last_error():
    def down(url):
        raise OSError("down")

    waits = []
    with pytest.raises(OSError, match="down"):
        yahoo.resilient(down, waits.append)("https://query1.finance.yahoo.com/x")
    assert waits == [10, 20, 40]


@pytest.fixture(autouse=True)
def no_pause(monkeypatch):
    monkeypatch.setattr(up, "PAUSE", 0)
