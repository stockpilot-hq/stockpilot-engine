"""Stocks are hash-sharded into screens `stock-NN` (ADR 0020, spec #394): each holds every section of its stocks and their recent
calls, so the stock pane reads one screen. Seams: `stock_shard`, `publish` (what it keeps), `current_screens` (what it
serves) and `publish_screens` (what goes to the store)."""
import json
from types import SimpleNamespace

from stockpilot.platform.screens import STOCK_SHARDS, current_screens, publish, publish_screens, stock_shard
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.releases import DirReleases

OUT = Output("t", ("k",), {"k": "string"})
DAY = "2026-12-04"
NOW = lambda: "t"  # noqa: E731


def head(symbol, close=100.0, day=DAY):
    return {"as_of": day, "symbol": symbol, "name": symbol + " Ltd", "isin": "INE000", "exchange": "NSE", "close": close, "prev_close": 99.0, "delivery_pct": None}


def call(symbol, verdict="Buy", chance=0.6):
    return {"as_of": DAY, "symbol": symbol, "verdict": verdict, "chance": chance, "horizon_days": 63, "months": 3, "low": None, "likely": None, "high": None,
            "could_rise_to": None, "sell_at_once_at": None, "up_at": None, "down_at": None, "base_rate": 0.5, "base_cases": 40, "limited": False,
            "sentences": [{"key": "k", "en": "e", "bn": "b"}], "score": 0.7, "thin": False, "contributions": {"momentum": 0.7}, "facts": {"mom12": 0.2}}


def rank(symbol):
    return {"as_of": DAY, "symbol": symbol, "rank": 1, "of": 10, "score": 0.5, "flags": []}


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
    assert STOCK_SHARDS == 192
    assert [stock_shard(s) for s in ("RELIANCE", "M&M", "TCS", "A")] == [40, 8, 54, 11]


def test_each_stocks_sections_from_different_jobs_land_in_its_shard_screen(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("head", {"TCS": head("TCS"), "A": head("A")}), [], NOW)
    publish(rel, job("rank", {"TCS": rank("TCS")}), [], NOW)
    screens = current_screens(rel)
    assert sorted(screens) == ["bundle", "stock-11", "stock-54"]
    tcs = screens["stock-54"]["body"]["stocks"]["TCS"]
    assert tcs["head"] == {"symbol": "TCS", "name": "TCS Ltd", "isin": "INE000", "exchange": "NSE"} and tcs["rank"]["rank"] == 1
    assert "rank" not in screens["stock-11"]["body"]["stocks"]["A"]
    assert screens["stock-54"]["key"] == "stock-54" and screens["stock-54"]["as_of"] == DAY


def test_a_job_rerun_replaces_its_section_and_drops_a_stock_it_no_longer_builds(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("head", {"TCS": head("TCS", 100.0), "A": head("A")}), [], NOW)
    publish(rel, job("head", {"TCS": head("TCS", 105.0)}), [], NOW)
    screens = current_screens(rel)
    assert screens["bundle"]["body"]["stocks"]["TCS"]["close"] == 105.0 and sorted(screens["bundle"]["body"]["stocks"]) == ["TCS"]
    assert "stock-11" not in screens


def test_the_bundle_holds_every_stocks_fast_content_and_its_shard_keeps_only_the_slow(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("head", {"TCS": head("TCS", 100.0), "A": head("A", 50.0)}), [], NOW)
    publish(rel, job("call", {"TCS": call("TCS", "Buy", 0.6)}), [], NOW)
    screens = current_screens(rel)
    bundle = screens["bundle"]
    assert bundle["key"] == "bundle" and bundle["as_of"] == DAY
    assert bundle["body"]["stocks"] == {
        "TCS": {"close": 100.0, "prev_close": 99.0, "delivery_pct": None, "price_on": DAY, "verdict": "Buy", "chance": 0.6, "call_on": DAY, "thin": False},
        "A": {"close": 50.0, "prev_close": 99.0, "delivery_pct": None, "price_on": DAY, "verdict": None, "chance": None, "call_on": None, "thin": False},
    }
    shard_call = screens["stock-54"]["body"]["stocks"]["TCS"]["call"]
    assert "verdict" not in shard_call and "chance" not in shard_call and "as_of" not in shard_call and shard_call["contributions"] == {"momentum": 0.7}


def test_a_stock_too_thinly_traded_says_so_in_the_bundle(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("head", {"TCS": head("TCS", 100.0)}), [], NOW)
    publish(rel, job("call", {"TCS": {**call("TCS", "No view yet", None), "thin": True}}), [], NOW)
    line = current_screens(rel)["bundle"]["body"]["stocks"]["TCS"]
    assert (line["verdict"], line["chance"], line["thin"]) == ("No view yet", None, True)


def run_of(rel, run):
    store = Store()
    publish_screens(rel, store, run)
    return store


def test_two_price_only_runs_write_the_pointer_the_bundle_and_no_stock_shard(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("head", {"TCS": head("TCS", 100.0)}), [], NOW)
    publish(rel, job("call", {"TCS": call("TCS")}), [], NOW)
    assert any(":stock-" in k for k in run_of(rel, "r1").puts)
    for run, close, verdict, chance in (("r2", 101.0, "Hold", 0.4), ("r3", 103.0, "Hold", 0.45)):
        publish(rel, job("head", {"TCS": head("TCS", close)}), [], NOW)
        publish(rel, job("call", {"TCS": call("TCS", verdict, chance)}), [], NOW)
        assert list(run_of(rel, run).puts) == [f"screen:{run}:bundle", "pointer:overlay:prices", "pointer:run"]


def test_a_run_where_one_stocks_slow_content_changes_rewrites_only_its_shard(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("head", {"TCS": head("TCS"), "A": head("A")}), [], NOW)
    publish(rel, job("rank", {"TCS": rank("TCS"), "A": rank("A")}), [], NOW)
    run_of(rel, "r1")
    publish(rel, job("rank", {"TCS": {**rank("TCS"), "rank": 2}, "A": rank("A")}), [], NOW)
    assert [k for k in run_of(rel, "r2").puts if k.startswith("screen:")] == ["screen:r2:stock-54"]


def test_shards_go_to_the_store_with_the_run_pointer_last_and_only_when_they_changed(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    publish(rel, job("head", {"TCS": head("TCS")}), [], NOW)
    assert publish_screens(rel, store, "r1") is True
    assert list(store.puts) == ["screen:r1:bundle", "screen:r1:stock-54", "pointer:overlay:prices", "pointer:run"]
    assert json.loads(store.puts["screen:r1:stock-54"])["body"]["stocks"]["TCS"]["head"]["symbol"] == "TCS"
    assert publish_screens(rel, store, "r2") is False


# ---- what a price-only day changes in a stock's shard (ADR 0029) ----

def _results(close, day):
    from stockpilot.jobs.results import section as results_section
    rows = [{"period_end": p, "filed_on": f, "basis": "consolidated", "revenue_cr": 100.0 + i, "profit_cr": 10.0 + i, "eps": 2.5}
            for i, (p, f) in enumerate([("2025-12-31", "2026-02-01"), ("2026-03-31", "2026-05-01"), ("2026-06-30", "2026-08-01"), ("2026-09-30", "2026-11-01")])]
    return results_section.build(rows, close=close, price_on=day, as_of=day, symbol="TCS")


def _day_sections(close, day):
    """Every section of one stock as the Jobs build them for a day on which only the price moved: nothing filed, nothing in the news, no weekly Job ran."""
    import datetime
    from stockpilot.jobs.stock_chart import chart_of
    from stockpilot.analysis import calls
    rows, d, p = [], datetime.date(2025, 1, 1), 90.0
    while str(d) <= day:
        if d.weekday() < 5:
            p = 90.0 + (d - datetime.date(2025, 1, 1)).days * 0.03 + (close - 100.0) * (str(d) == day)
            rows.append({"date": d, "isin": "INE000", "symbol": "TCS", "open": p, "high": p * 1.01, "low": p * 0.99, "close": p, "prev_close": p - 1, "volume": 1000, "series": "EQ"})
        d += datetime.timedelta(1)
    chart = chart_of(rows)
    price = rows[-1]["close"]
    body = calls.call_body("TCS", day, 0.6, 0.7 + (close - 100.0) / 1000, {"momentum": 0.7}, {"mom12": 0.2 + (close - 100.0) / 1000}, 40, 0.5)
    news = {"as_of": day, "symbol": "TCS", "stories": [{"id": "n1", "title": "T", "link": "https://x.test/1", "source": "s", "source_count": 1, "published_at": "2026-12-01T05:00:00Z", "thumbnail": "",
                                                          "kind": "wire", "region": "india", "weight": 1, "fade": 0.5, "slow_fade": 0.5, "size": None, "sector": None, "stocks": []}]}
    return {"head": head("TCS", price, day), "chart": {"as_of": chart["d"][-1], "symbol": "TCS", **chart}, "call": {**body, "as_of": day},
            "rank": {**rank("TCS"), "as_of": day, "rank": 5 if close == 100.0 else 6}, "news": news, "results": _results(price, day)}


def test_a_price_only_day_changes_a_shard_only_in_the_sections_that_follow_the_price(tmp_path):
    """The finding behind ADR 0029's fast/slow split: the sections of a stock's shard that move on a day only the price moved. The chart gains
    a candle, the call's score and facts follow the price, the rank is a place among all stocks, the results' price-to-earnings
    follows the close; the news, which has not changed, carries only the price day's stamp."""
    rel = DirReleases(tmp_path)
    seen = []
    for close, day in ((100.0, "2026-12-03"), (103.0, "2026-12-04")):
        for section, body in _day_sections(close, day).items():
            publish(rel, job(section, {"TCS": body}), [], NOW)
        seen.append(json.loads(json.dumps(current_screens(rel)["stock-54"]["body"]["stocks"]["TCS"])))
    before, after = seen
    moved = {s for s in before if before[s] != after[s]}
    assert moved == {"chart", "call", "rank", "results", "news"}
    assert {k for k in before["news"] if before["news"][k] != after["news"][k]} == {"as_of"}  # a stamp, not a change
