"""Stocks are hash-sharded into screens `stock-NN` (ADR 0020, spec #394): each holds every section of its stocks and their recent
calls, so the stock pane reads one screen. Seams: `stock_shard`, `publish_stock_sections` (what it keeps), `current_screens` (what it
serves) and `publish_screens` (what goes to the store)."""
import json
from types import SimpleNamespace

from stockpilot.platform.publish import (
    STOCK_SHARDS,
    current_screens,
    publish_screens,
    publish_stock_sections,
    publish_table,
    stock_shard,
)
from stockpilot.platform.calls_history import CALLS  # after publish: calls_history imports it
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.releases import DirReleases

OUT = Output("t", ("k",), {"k": "string"})
DAY = "2026-12-04"


def head(symbol, close=100.0, day=DAY):
    return {"as_of": day, "symbol": symbol, "name": symbol + " Ltd", "isin": "INE000", "exchange": "NSE", "close": close, "prev_close": 99.0, "delivery_pct": None}


def rank(symbol):
    return {"as_of": DAY, "symbol": symbol, "rank": 1, "of": 10, "score": 0.5}


def job(section, bodies):
    return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("stock", section, lambda model: bodies, stock=True),)))


def call_row(symbol, day, horizon=63, verdict="Buy"):
    r = {c: None for c in CALLS.columns}
    return {**r, "date": day, "isin": "INE000", "symbol": symbol, "exchange": "NSE", "kind": "forecast", "horizon_days": horizon, "verdict": verdict,
            "chance": 0.6, "could_rise_to": 120.0, "sell_at_once_at": 90.0, "limited": 0, "sentences_json": "[]", "model_version": "t"}


class Store:
    def __init__(self):
        self.puts = {}

    def put(self, key, body):
        self.puts[key] = body


def test_a_stock_is_placed_by_crc32_of_its_symbol_as_the_client_places_it():
    assert STOCK_SHARDS == 32
    assert [stock_shard(s) for s in ("RELIANCE", "M&M", "TCS", "A")] == [8, 8, 22, 11]


def test_each_stocks_sections_from_different_jobs_land_in_its_shard_screen(tmp_path):
    rel = DirReleases(tmp_path)
    publish_stock_sections(rel, job("head", {"TCS": head("TCS"), "A": head("A")}), None)
    publish_stock_sections(rel, job("rank", {"TCS": rank("TCS")}), None)
    screens = current_screens(rel)
    assert sorted(screens) == ["stock-11", "stock-22"]
    tcs = screens["stock-22"]["body"]["stocks"]["TCS"]
    assert tcs["head"]["close"] == 100.0 and tcs["rank"]["rank"] == 1 and tcs["calls"] == []
    assert "rank" not in screens["stock-11"]["body"]["stocks"]["A"]
    assert screens["stock-22"]["key"] == "stock-22" and screens["stock-22"]["as_of"] == DAY


def test_a_job_rerun_replaces_its_section_and_drops_a_stock_it_no_longer_builds(tmp_path):
    rel = DirReleases(tmp_path)
    publish_stock_sections(rel, job("head", {"TCS": head("TCS", 100.0), "A": head("A")}), None)
    publish_stock_sections(rel, job("head", {"TCS": head("TCS", 105.0)}), None)
    screens = current_screens(rel)
    assert screens["stock-22"]["body"]["stocks"]["TCS"]["head"]["close"] == 105.0
    assert "stock-11" not in screens


def test_a_shard_carries_the_stocks_recent_calls_newest_first(tmp_path):
    rel = DirReleases(tmp_path)
    publish_stock_sections(rel, job("head", {"TCS": head("TCS")}), None)
    publish_table(rel, CALLS, [call_row("TCS", "2026-12-03", verdict="Hold"), call_row("TCS", DAY), call_row("OTHER", DAY)])
    calls = current_screens(rel)["stock-22"]["body"]["stocks"]["TCS"]["calls"]
    assert [(c["made_on"], c["verdict"], c["horizon_days"], c["exchange"]) for c in calls] == [(DAY, "Buy", 63, "NSE"), ("2026-12-03", "Hold", 63, "NSE")]
    assert calls[0]["could_rise_to"] == 120.0 and calls[0]["sell_at_once_at"] == 90.0


def test_shards_go_to_the_store_with_the_run_pointer_last_and_only_when_they_changed(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    publish_stock_sections(rel, job("head", {"TCS": head("TCS")}), None)
    assert publish_screens(rel, store, "r1") is True
    assert list(store.puts) == ["screen:r1:stock-22", "pointer:overlay:prices", "pointer:run"]
    assert json.loads(store.puts["screen:r1:stock-22"])["body"]["stocks"]["TCS"]["head"]["symbol"] == "TCS"
    assert publish_screens(rel, store, "r2") is False
