"""A Job whose items come from the owners' lists prints counts, never a name, on a success, a partial run and a failure (#281).
The names still reach Admin's Job health: they ride in the report the Job sends through the signed door.

Driven through `entry.main` against the in-memory ingest door; the sentinel names stand for held symbols."""
import json
import urllib.error

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import dividends as dv
from stockpilot.jobs import usprices as up
from stockpilot.runtime import entry

SHA = "0123456789abcdef0123456789abcdef01234567"
NAMES = ("ZQXAAA", "ZQXBBB", "ZQXCCC")


def us_chart():
    return {"chart": {"result": [{"timestamp": [1767225600, 1767312000], "indicators": {"quote": [{"close": [10.0, 11.0]}]}}]}}


def div_chart():
    return {"chart": {"result": [{"events": {"dividends": {"1752537600": {"date": 1752537600, "amount": 3.5}}}}]}}


@pytest.fixture
def run(monkeypatch, capsys):
    """Run `main` for a private-list Job with a feed; returns (result, reports, everything printed, run rows)."""
    def go(kind, module, feed, symbols=NAMES):
        w = FakeRuntimeWorker()
        reports: list[dict] = []
        orig = w.transport

        def spy(method, url, headers, body):
            if url.endswith("/api/health/job"):
                reports.append(json.loads(body))
                return 200, {"status": "ok"}
            if url.endswith(("/api/money/held-symbols", "/api/money/us-symbols")):
                return 200, {"symbols": list(symbols), "since": "2026-01-01", "fx_since": "2026-01-01"}
            if url.endswith("/api/money/fx-refresh"):
                return 200, {"added": 0}
            if url.endswith(("/api/money/dividends", "/api/money/us-prices")):
                return 200, {"stored": 1}
            return orig(method, url, headers, body)

        monkeypatch.setenv("STOCKPILOT_VERSION", SHA)
        monkeypatch.setattr(entry.Door, "from_env", classmethod(lambda cls: Door("https://x.invalid", KEY, spy)))
        monkeypatch.setattr(module, "PAUSE", 0)
        monkeypatch.setattr(entry, "load_handler", lambda k: lambda ctx: module.run(ctx, fetch_json=feed, sleep=lambda s: None))
        try:
            result = entry.main([kind, "--day", "2026-11-28"])
        except BaseException as err:  # noqa: BLE001
            result = err
        cap = capsys.readouterr()
        text = cap.out + cap.err + (f"\n{type(result).__name__}: {result}" if isinstance(result, BaseException) else "")
        return result, reports, text, w
    return go


JOBS = [("usprices", up, us_chart), ("dividends", dv, div_chart)]


def too_many(url):
    return urllib.error.HTTPError(url, 429, "Too Many Requests", {}, None)  # type: ignore[arg-type]


def holds_no_name(text):
    assert not [n for n in NAMES if n in text], text


@pytest.mark.parametrize(("kind", "module", "chart"), JOBS)
def test_a_clean_run_prints_counts_only(run, kind, module, chart):
    result, reports, text, _ = run(kind, module, lambda url: chart())
    assert result == 0
    holds_no_name(text)
    assert reports[0]["outcome"] == "ok"


@pytest.mark.parametrize(("kind", "module", "chart"), JOBS)
def test_a_partial_run_prints_how_many_were_missed_and_names_them_to_admin_only(run, kind, module, chart):
    def feed(url):
        if "ZQXBBB" in url:
            raise OSError("no data for ZQXBBB")
        if "ZQXCCC" in url:
            return {"chart": {"result": []}} if kind == "usprices" else (_ for _ in ()).throw(KeyError("ZQXCCC"))
        return chart()

    result, reports, text, _ = run(kind, module, feed)
    assert result == 0
    holds_no_name(text)
    assert "2 missed" in text
    assert reports[0]["outcome"] == "ok"
    assert "missed ZQXBBB, ZQXCCC" in reports[0]["detail"]


@pytest.mark.parametrize(("kind", "module", "chart"), JOBS)
def test_a_run_that_stops_when_yahoo_refuses_it_counts_the_rest_and_names_them_to_admin_only(run, kind, module, chart):
    result, reports, text, _ = run(kind, module, lambda url: (_ for _ in ()).throw(yahoo_refused()))
    assert isinstance(result, RuntimeError)
    holds_no_name(text)
    assert "refusing this runner" in text and "3" in text
    assert reports[0]["outcome"] == "error"
    assert all(n in reports[0]["detail"] for n in NAMES)


def yahoo_refused():
    return up.yahoo.Refused("Yahoo is refusing this runner (429)")


@pytest.mark.parametrize(("kind", "module", "chart"), JOBS)
def test_a_run_that_posts_nothing_fails_with_counts_and_names_the_misses_to_admin_only(run, kind, module, chart):
    result, reports, text, _ = run(kind, module, lambda url: (_ for _ in ()).throw(OSError("no data for ZQXAAA")))
    assert isinstance(result, RuntimeError)
    holds_no_name(text)
    assert reports[0]["outcome"] == "error" and all(n in reports[0]["detail"] for n in NAMES)


@pytest.mark.parametrize(("kind", "module", "chart"), JOBS)
def test_an_unexpected_error_prints_its_type_only_and_goes_to_admin_in_full(run, kind, module, chart, monkeypatch):
    def handler_that_breaks(ctx):
        raise ValueError("cannot read ZQXAAA")
    monkeypatch.setattr(module, "run", lambda ctx, **kw: handler_that_breaks(ctx))
    result, reports, text, _ = run(kind, module, lambda url: chart())
    assert isinstance(result, Exception)
    holds_no_name(text)
    assert "ValueError" in text
    assert reports[0]["outcome"] == "error" and "cannot read ZQXAAA" in reports[0]["detail"]


def test_a_public_job_still_prints_its_error_in_full(monkeypatch, capsys):
    w = FakeRuntimeWorker()
    door = Door("https://x.invalid", KEY, w.transport)
    monkeypatch.setenv("STOCKPILOT_VERSION", SHA)
    monkeypatch.setattr(entry.Door, "from_env", classmethod(lambda cls: door))

    def boom(ctx):
        raise RuntimeError("source down at ZQXAAA")
    monkeypatch.setattr(entry, "load_handler", lambda k: boom)
    with pytest.raises(RuntimeError, match="source down at ZQXAAA"):
        entry.main(["calendar", "--day", "2026-11-28"])
    assert "source down at ZQXAAA" in capsys.readouterr().out
