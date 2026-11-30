"""The mechanical Job: it tops the price files up, refuses a thin or stale file, uploads only a good one, and keeps the
liquidity signal `screen` ranks on. Synthetic data only; no network, no `gh`."""
import io
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from fake_runtime_worker import KEY, FakeRuntimeWorker
from panel_fixture import make_panel
from stockpilot.io import Door
from stockpilot.jobs import mechanical as job
from stockpilot.mechanical import run as mech
from stockpilot.runtime import run_job
from stockpilot.sources.history import NAMES, HistoryStore, nse_url

TODAY = date(2026, 11, 30)


def good_doc(**kw):
    doc = {"as_of": "2026-11-30", "universe_count": 1800, "observed_coverage": 0.8,
           "results": [{"symbol": "AAA", "exchange": "NSE", "signals": {"liquidity": 0.9}}]}
    return {**doc, **kw}


def test_a_complete_recent_file_passes():
    job.check_file(good_doc(), TODAY)


@pytest.mark.parametrize("change,why", [
    ({"universe_count": 900}, "only 900 stocks"),
    ({"observed_coverage": 0.3}, "outside"),
    ({"observed_coverage": None}, "outside"),
    ({"as_of": "2026-11-20"}, "did not arrive"),
])
def test_a_thin_or_stale_file_is_refused(change, why):
    with pytest.raises(RuntimeError, match=why):
        job.check_file(good_doc(**change), TODAY)


def test_a_stock_without_liquidity_is_refused():
    doc = good_doc(results=[{"symbol": "AAA", "exchange": "NSE", "signals": {"liquidity": None}}])
    with pytest.raises(RuntimeError, match="liquidity"):
        job.check_file(doc, TODAY)


def test_the_real_forecast_keeps_liquidity_for_every_stock():
    doc, _ = mech.forecast(make_panel(n=80, days=1500, seed=11), horizons=(63, 126))
    assert doc["results"] and all(0 <= r["signals"]["liquidity"] <= 1 for r in doc["results"])


def seed(directory: Path, day: date):
    row = dict.fromkeys(NAMES)
    row.update(exchange="NSE", symbol="AAA", series="EQ", date=day, close=10.0, prev_close=10.0, value=1e6, source="nse")
    HistoryStore(directory).append_days("NSE", {day: [row]})


def test_top_up_asks_for_every_weekday_since_the_newest_stored_day(tmp_path):
    seed(tmp_path, date(2026, 11, 26))
    asked = []

    def fetch(url):
        asked.append(url)

    job.top_up(tmp_path, TODAY, fetch)
    assert nse_url(date(2026, 11, 27)) in asked and nse_url(TODAY) in asked
    assert nse_url(date(2026, 11, 28)) not in asked        # a Saturday


def test_top_up_refuses_a_gap_too_long_to_fill_here(tmp_path):
    seed(tmp_path, date(2026, 1, 5))
    with pytest.raises(RuntimeError, match="too far"):
        job.top_up(tmp_path, TODAY, lambda url: None)


def go(doc, tmp_path, calls=None):
    w, calls = FakeRuntimeWorker(), [] if calls is None else calls

    def run_gh(*args):
        calls.append(args)
        if args[:2] == ("release", "view"):
            raise subprocess.CalledProcessError(1, "gh")

    def make(prices, out):
        (out / "mechanical").mkdir(parents=True)
        for name in (f"{doc['as_of']}.json", f"report-{doc['as_of']}.json", f"report-{doc['as_of']}.md"):
            (out / "mechanical" / name).write_text("{}")
        return doc, {}

    seed_dir = tmp_path / "work" / "history"
    seed(seed_dir, date(2026, 11, 27))
    run_job("mechanical", lambda ctx: job.run(ctx, fetch=lambda url: None, run_gh=run_gh, work=tmp_path / "work", make=make),
            door=Door("https://x.invalid", KEY, w.transport), day="2026-11-30", out=io.StringIO())
    return w, calls


def test_a_good_file_is_uploaded_and_published_with_its_day(tmp_path):
    w, calls = go(good_doc(), tmp_path)
    uploads = [c for c in calls if c[:2] == ("release", "upload")]
    assert uploads[0][2] == "mechanical-latest" and uploads[0][3].endswith("2026-11-30.json")
    assert any(c[:2] == ("release", "create") for c in calls)           # the release is made when it is missing
    assert [(r["day"], r["stocks"]) for r in w.rows["mechanical"].values()] == [("2026-11-30", 1800)]


def test_a_refused_file_is_neither_uploaded_nor_published(tmp_path):
    calls = []
    with pytest.raises(RuntimeError, match="only 10 stocks"):
        go(good_doc(universe_count=10), tmp_path, calls)
    assert not [c for c in calls if c[:2] in (("release", "upload"), ("release", "create"))]


def test_with_no_release_upload_set_the_file_is_made_and_published_but_no_release_is_written(tmp_path, monkeypatch):
    # The full-stack run (v3.2 #298) reads the real releases and must never rewrite them.
    monkeypatch.setenv("STOCKPILOT_NO_RELEASE_UPLOAD", "1")
    calls = []
    w, calls = go(good_doc(), tmp_path, calls)
    assert not [c for c in calls if c[:2] in (("release", "upload"), ("release", "create"))]
    assert [(r["day"], r["stocks"]) for r in w.rows["mechanical"].values()] == [("2026-11-30", 1800)]
