"""recompute (#527, spec #510 phase C): on the quotes refresh, a tracked stock that moved over 2% since its last forecast gets a partial `stock_call`, written
as its one `calls` overlay, keyed by stock. Seam: the platform's `run` on the recorded year (fitted thin, as stock_call's tests do), the Worker's tracked read
faked, the overlays seen at the screen-store sink. No network."""
import json
import shutil
from datetime import date

import pytest
from helpers import REAL_END, REAL_ENV, REAL_START

from stockpilot.io.schemas import check
from stockpilot.jobs import events, indices, master, news_tag, prices_nse, quotes, recompute, stock_call
from stockpilot.analysis import stock_calls
from stockpilot.jobs.recompute import triggers
from stockpilot.analysis import method
from stockpilot.platform import Job, run
from stockpilot.platform.publish import publish_table, read_table
from stockpilot.platform.releases import DirReleases

LIVE_DAY = "2026-12-04"  # the day after the recorded year's last close
AT = "2026-12-04T11:30:00+05:30"


class Sink:
    def __init__(self):
        self.puts: dict[str, dict] = {}

    def put(self, key, body):
        self.puts[key] = json.loads(body)


@pytest.fixture(scope="module")
def morning(real_run, tmp_path_factory):
    """The recorded year with the morning's calls: a copy of the shared recorded run, its forecasts made again with the method fitted thin."""
    mp = pytest.MonkeyPatch()
    mp.setattr(stock_calls, "SETTINGS", method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0)))
    shutil.copytree(real_run[0].root, root := tmp_path_factory.mktemp("morning"), dirs_exist_ok=True)
    store = DirReleases(root)
    mods = {"stock_call": stock_call}
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END)
    assert all(r.ok for r in reports), [r.error for r in reports]
    yield store
    mp.undo()


@pytest.fixture
def world(morning, tmp_path, monkeypatch):
    """A copy of the store with a quotes table: every stock at yesterday's close, except A and B up 5% and C down 3%. A, C and D are tracked."""
    shutil.copytree(morning.root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    monkeypatch.setattr(stock_calls, "SETTINGS", method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0)))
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


def refresh(store, sink):
    [rep] = run([Job.from_module("recompute", recompute)], releases=store, env=REAL_ENV, start=LIVE_DAY, end=LIVE_DAY, payload_sink=sink, refresh=True)
    return rep


def test_one_calls_overlay_holds_every_tracked_stock_that_moved(world):
    store, who = world
    sink = Sink()
    rep = refresh(store, sink)
    assert rep.ok, rep.error
    assert set(sink.puts) == {"pointer:overlay:calls"}  # one KV write, whatever the number of stocks; B moved but is not tracked, D is tracked but did not move
    body = sink.puts["pointer:overlay:calls"]
    check("overlay.calls", body)
    assert set(body["calls"]) == {who["A"], who["C"]}
    for symbol, call in body["calls"].items():
        assert call["as_of"] == LIVE_DAY and call["at"] == AT and call["symbol"] == symbol


def test_a_later_run_rewrites_the_one_overlay_with_the_earlier_stocks_kept(world, monkeypatch):
    store, who = world
    first = Sink()
    assert refresh(store, first).ok
    publish_table(store, quotes.OUTPUT, [{**r, "close": round(r["close"] * 1.05, 2)} if r["symbol"] == who["D"] else r for r in read_table(store, "quotes")], known_from=LIVE_DAY)
    second = Sink()
    assert refresh(store, second).ok
    assert set(second.puts) == {"pointer:overlay:calls"}
    assert set(second.puts["pointer:overlay:calls"]["calls"]) == {who["A"], who["C"], who["D"]}


def _event(n, isins, filing="", at_="2026-12-04T11:45:00+05:30"):
    return {"id": f"e{n}", "title": f"headline {n}", "url": "https://example.com/x", "text_ref": "", "source": "x", "sources": "x", "isins": isins, "keys": "",
            "published_at": at_, "known_from": date.fromisoformat(LIVE_DAY), "type": "", "filing_kind": filing, "summary": "", "thumbnail": "",
            "source_kind": "filing" if filing else "wire", "region": "india"}


def _tag(n, isin, tagged="2026-12-04T11:50:00+05:30"):
    tags = [{"isin": isin, "direction": "good", "size": "small", "why_en": "x", "why_bn": "অ"}]
    return {"id": f"e{n}", "tagged_at": tagged, "tags": json.dumps(tags, ensure_ascii=False), "sector": ""}


def test_a_new_tagged_story_or_filing_recomputes_only_its_tracked_stock(world):
    store, who = world
    isin = {r["nse_symbol"]: r["isin"] for r in read_table(store, "master") if r["nse_symbol"]}
    publish_table(store, events.OUTPUT, [_event(1, isin[who["D"]]), _event(2, isin[who["B"]]), _event(3, isin[who["C"]], filing="results")], known_from=LIVE_DAY)
    publish_table(store, news_tag.OUTPUT, [_tag(1, isin[who["D"]]), _tag(2, isin[who["B"]])], known_from=LIVE_DAY)
    sink = Sink()
    assert refresh(store, sink).ok
    assert set(sink.puts) == {"pointer:overlay:calls"}  # D on its story (it did not move), A and C on price; B is not tracked
    again = Sink()
    assert refresh(store, again).ok and again.puts == {}  # the story is now behind D's recompute


def test_a_sharp_nifty_move_recomputes_every_tracked_stock_that_has_not_seen_it(world, monkeypatch):
    store, who = world
    monkeypatch.setattr(triggers, "MIN_MARKET", 3)
    rows = [{**r, "close": round(r["prev_close"] * 0.981, 2)} for r in read_table(store, "quotes")]  # every stock down 1.9%: none over 2% alone, the market over 1.5%
    publish_table(store, quotes.OUTPUT, rows, known_from=LIVE_DAY)
    sink = Sink()
    assert refresh(store, sink).ok
    assert set(sink.puts) == {"pointer:overlay:calls"}
    again = Sink()
    assert refresh(store, again).ok and again.puts == {}  # recorded: the same move is not recomputed on again


def test_a_sharp_sector_move_recomputes_the_tracked_stocks_of_that_sector(world, monkeypatch):
    store, who = world
    monkeypatch.setattr(triggers, "MIN_SECTOR", 3)
    monkeypatch.setattr(triggers, "SECTOR_MOVE", 0.01)
    monkeypatch.setattr(triggers, "NIFTY_MOVE", 0.5)  # the market rule is left out: only the sector rule can pick here
    quoted = {r["isin"] for r in read_table(store, "quotes")}
    stocks = [{**r, "industry": "Test sector", "known_from": date.fromisoformat(LIVE_DAY)} for r in read_table(store, "master") if r["isin"] in quoted]
    publish_table(store, master.OUTPUT, stocks, known_from=LIVE_DAY)  # all six quoted stocks in one sector, which falls 1.9%: under the 2% price rule, over the lowered sector rule
    publish_table(store, quotes.OUTPUT, [{**r, "close": round(r["prev_close"] * 0.981, 2)} for r in read_table(store, "quotes")], known_from=LIVE_DAY)
    sink = Sink()
    assert refresh(store, sink).ok
    assert set(sink.puts) == {"pointer:overlay:calls"}  # the tracked three, not B
    assert {r["why"] for r in read_table(store, "recompute")} == {"sector moved -1.9%"}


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
