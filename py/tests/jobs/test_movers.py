"""movers: the day's top 10 gainers and losers among stocks that traded at least 1 crore rupees, from `prices_raw`.
Seams: the platform's `run` on the recorded prices day, and the section builder. No network."""
import io
import json

import pyarrow.parquet as pq
from stockpilot.platform import stock_panel
from stockpilot.platform.publish import read_table

from stockpilot.jobs import movers

DAY = "2026-12-03"


def row(symbol, close, prev, turnover=5e7, series="EQ", date=DAY, isin=None):
    return {"date": date, "series": series, "symbol": symbol, "isin": isin or f"INE{symbol}", "close": close, "prev_close": prev, "turnover": turnover}


def test_the_last_recorded_day_gives_ten_and_ten_ranked_and_above_the_floor(real_run):
    store, reports = real_run
    assert reports["movers"].ok, reports["movers"].error
    prices = read_table(store, "prices_raw")
    body = json.loads(store.get("model", "payload_market.json"))["sections"]["movers"]["body"]
    assert body["as_of"] == DAY and body["floor_cr"] == 1
    g, l = body["gainers"], body["losers"]
    assert len(g) == 10 and len(l) == 10
    assert (g[0]["symbol"], g[0]["change_pct"], g[0]["name"]) == ("APOLLOHOSP", 3.03, "Apollo Hospitals Enterprise Limited")
    assert (l[0]["symbol"], l[0]["change_pct"]) == ("INDHOTEL", -2.07)
    assert [m["change_pct"] for m in g] == sorted((m["change_pct"] for m in g), reverse=True)
    assert [m["change_pct"] for m in l] == sorted(m["change_pct"] for m in l)
    day = {p["symbol"]: p for p in prices if p["series"] in ("EQ", "BE") and p["date"].isoformat() == DAY}
    assert all(day[m["symbol"]]["turnover"] >= stock_panel.LIQUIDITY_FLOOR for m in g + l)


def test_a_thin_stock_never_makes_the_list_however_far_it_moved():
    prices = [row("THIN", 150.0, 100.0, turnover=9_999_999.0), row("BIG", 110.0, 100.0), row("DOWN", 90.0, 100.0)]
    body = movers.build_section(prices, {})
    assert [m["symbol"] for m in body["gainers"]] == ["BIG"] and [m["symbol"] for m in body["losers"]] == ["DOWN"]


def test_exactly_one_crore_counts():
    body = movers.build_section([row("EDGE", 110.0, 100.0, turnover=1e7)], {})
    assert [m["symbol"] for m in body["gainers"]] == ["EDGE"]


def test_only_the_latest_day_counts_and_only_shares_that_changed():
    prices = [row("OLD", 200.0, 100.0, date="2026-11-19"), row("FLAT", 100.0, 100.0), row("UP", 101.0, 100.0), row("GOLDBOND", 130.0, 100.0, series="GB"),
              row("NEW", 100.0, None)]
    body = movers.build_section(prices, {})
    assert body["as_of"] == DAY
    assert [m["symbol"] for m in body["gainers"]] == ["UP"] and body["losers"] == []


def test_keeps_only_ten_each_side_and_names_come_from_the_master_list():
    prices = [row(f"S{i:02d}", 100 + i, 100.0) for i in range(1, 15)] + [row(f"D{i:02d}", 100 - i, 100.0) for i in range(1, 15)]
    body = movers.build_section(prices, {"INES14": "Fourteen Ltd"})
    assert [m["symbol"] for m in body["gainers"]][:2] == ["S14", "S13"] and len(body["gainers"]) == 10 and len(body["losers"]) == 10
    assert body["gainers"][0]["name"] == "Fourteen Ltd" and body["gainers"][1]["name"] is None  # not in the master list: the symbol shows
    assert body["unnamed"] == 19


def test_no_prices_is_empty():
    assert movers.build_section([], {}) == {"as_of": None, "floor_cr": 1, "gainers": [], "losers": [], "unnamed": 0}


def test_an_sme_stock_and_a_bse_only_stock_above_the_floor_are_listed_like_any_other():
    prices = [row("MAIN", 110.0, 100.0), row("SMECO", 120.0, 100.0, series="SM"), row("ONLYBSE", 90.0, 100.0, series="X"),
              row("THINSME", 150.0, 100.0, series="SM", turnover=9_999_999.0)]
    body = movers.build_section(prices, {})
    assert [m["symbol"] for m in body["gainers"]] == ["SMECO", "MAIN"] and [m["symbol"] for m in body["losers"]] == ["ONLYBSE"]


def test_a_stock_with_no_previous_close_moves_from_the_previous_days_close():
    prices = [row("FRESH", 100.0, 100.0, date="2026-12-02"), row("FRESH", 110.0, None)]
    assert [(m["symbol"], m["change_pct"]) for m in movers.build_section(prices, {})["gainers"]] == [("FRESH", 10.0)]
