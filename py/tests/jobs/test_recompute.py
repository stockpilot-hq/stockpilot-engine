"""recompute (#527, spec #510 phase C): on the quotes refresh, a tracked stock that moved over 2% since its last forecast gets a partial `stock_call`, written
as its own `call.<SYMBOL>` overlay. Seam: the platform's `run` on the recorded year (fitted thin, as stock_call's tests do), the Worker's tracked read
faked, the overlays seen at the screen-store sink, the quota guard on a fake usage reader. No network."""
import json
import shutil
import tempfile
from datetime import date

import pytest
from helpers import REAL_END, REAL_ENV, REAL_START

from stockpilot.io.schemas import check
from stockpilot.jobs import indices, master, prices_nse, quotes, recompute, stock_call
from stockpilot.jobs.stock_call import method
from stockpilot.platform import Job, run
from stockpilot.platform.publish import publish_table, read_table
from stockpilot.platform.quota import FakeKvUsage, QuotaGuard
from stockpilot.platform.releases import DirReleases

LIVE_DAY = "2026-12-04"  # the day after the recorded year's last close
AT = "2026-12-04T11:30:00+05:30"


class Sink:
    def __init__(self):
        self.puts: dict[str, dict] = {}

    def put(self, key, body):
        self.puts[key] = json.loads(body)


@pytest.fixture(scope="module")
def morning():
    """The recorded year with the morning's calls: a store with prices, index, master and forecasts."""
    mp = pytest.MonkeyPatch()
    mp.setattr(stock_call, "SETTINGS", method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0)))
    store = DirReleases(tempfile.mkdtemp())
    mods = {"prices_nse": prices_nse, "master": master, "indices": indices, "stock_call": stock_call}
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END)
    assert all(r.ok for r in reports), [r.error for r in reports]
    yield store
    mp.undo()


@pytest.fixture
def world(morning, tmp_path, monkeypatch):
    """A copy of the store with a quotes table: every stock at yesterday's close, except A and B up 5% and C down 3%. A, C and D are tracked."""
    shutil.copytree(morning.root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    monkeypatch.setattr(stock_call, "SETTINGS", method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0)))
    closes = {r["isin"]: r["close"] for r in read_table(store, "prices_raw") if r["series"] == "EQ" and str(r["date"]) == REAL_END}
    stocks = sorted((r for r in read_table(store, "master") if r["kind"] == "stock" and r["nse_symbol"] and r["isin"] in closes), key=lambda r: r["nse_symbol"])[:6]
    a, b, c, d = stocks[:4]
    move = {a["isin"]: 1.05, b["isin"]: 1.05, c["isin"]: 0.97}
    rows = [{"symbol": s["nse_symbol"], "isin": s["isin"], "close": round(closes[s["isin"]] * move.get(s["isin"], 1.0), 2), "prev_close": closes[s["isin"]],
             "day": date.fromisoformat(LIVE_DAY), "at": AT} for s in stocks]
    publish_table(store, quotes.OUTPUT, rows, known_from=LIVE_DAY)
    tracked = {a["isin"], c["isin"], d["isin"]}
    monkeypatch.setattr(recompute, "tracked", lambda master_rows, door=None: tracked)
    return store, {"A": a["nse_symbol"], "B": b["nse_symbol"], "C": c["nse_symbol"], "D": d["nse_symbol"]}


def refresh(store, sink, quota=None):
    [rep] = run([Job.from_module("recompute", recompute)], releases=store, env=REAL_ENV, start=LIVE_DAY, end=LIVE_DAY, payload_sink=sink, refresh=True, quota=quota)
    return rep


def test_only_the_tracked_stocks_that_moved_get_their_own_overlay(world):
    store, who = world
    sink, quota = Sink(), QuotaGuard(FakeKvUsage(10))
    rep = refresh(store, sink, quota)
    assert rep.ok, rep.error
    assert set(sink.puts) == {f"pointer:overlay:call.{who['A']}", f"pointer:overlay:call.{who['C']}"}  # B moved but is not tracked, D is tracked but did not move
    for body in sink.puts.values():
        check("overlay.call", body)
        assert body["as_of"] == LIVE_DAY and body["at"] == AT
    assert sink.puts[f"pointer:overlay:call.{who['A']}"]["symbol"] == who["A"]


def test_a_stock_is_not_recomputed_again_until_it_moves_again(world):
    store, _ = world
    refresh(store, Sink())
    again = Sink()
    assert refresh(store, again).ok
    assert again.puts == {}  # same quotes: no pick, no overlay, no KV write


def test_the_summary_counts_the_stocks_and_names_none(world):
    store, who = world
    rep = refresh(store, Sink())
    text = json.dumps(rep.notes)
    assert "2 stocks recomputed" in text and not any(s in text for s in who.values())


def test_a_run_without_the_owners_lists_recomputes_nothing(world, monkeypatch):
    store, _ = world
    monkeypatch.setattr(recompute, "tracked", lambda master_rows, door=None: None)
    sink = Sink()
    assert refresh(store, sink).ok and sink.puts == {}


def test_the_quota_guard_holds_the_overlays_and_the_next_run_sends_them(world):
    store, _ = world
    sink, guard = Sink(), QuotaGuard(FakeKvUsage(899))
    assert refresh(store, sink, guard).ok
    assert sink.puts == {} and guard.hold is not None  # 899 + 2 passes 90% of 1,000
    assert refresh(store, sink, QuotaGuard(FakeKvUsage(100))).ok
    assert len(sink.puts) == 2
