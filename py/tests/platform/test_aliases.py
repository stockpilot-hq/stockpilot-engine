"""Symbol to ISIN through the master list (ADR 0014, 0024): a renamed stock keeps one continuous price history."""
from datetime import date
from types import SimpleNamespace

import pyarrow as pa

from helpers import list_stocks

from stockpilot.platform import stock_panel
from stockpilot.jobs import master, prices_nse, stock_chart
from stockpilot.platform.aliases import alias_table, isin_on, with_isin
from stockpilot.platform.publish import ModelReader, publish_table
from stockpilot.platform.releases import DirReleases

OLD, NEW, OTHER = "OLDCO", "NEWCO", "OTHERCO"
ISIN, OTHER_ISIN = "INE000A01010", "INE000B01011"


def price(day, symbol, isin, close=10.0):
    return {"isin": isin, "symbol": symbol, "series": "EQ", "date": day, "open": close, "high": close, "low": close, "close": close,
            "prev_close": close, "volume": 1, "turnover": 1.0, "trades": 1, "delivery_qty": None, "delivery_pct": None}


# OLDCO traded without an ISIN before 2010, with one until 2015, then was renamed NEWCO.
HISTORY = [price("2005-01-03", OLD, None), price("2012-01-02", OLD, ISIN), price("2016-01-04", NEW, ISIN), price("2016-01-04", OTHER, OTHER_ISIN)]


def master_of(prices):
    """The master list built from today's NSE list (OTHERCO and NEWCO listed) and the price history."""
    n8 = SimpleNamespace(day="2016-01-04", body=(
        "SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, ISIN NUMBER\n"
        f"{NEW},New Co,EQ,01-JAN-2000,{ISIN}\n{OTHER},Other Co,EQ,01-JAN-2000,{OTHER_ISIN}\n").encode())
    return master.transform({"n8": [n8]}, {"prices_raw": pa.table({c: pa.array([(date.fromisoformat(str(r["date"])) if c == "date" else r.get(c, "NSE" if c == "exchange" else None)) for r in prices], pa.date32() if c == "date" else None) for c in master.ARROW_READS["prices_raw"]}), "master": []})


def test_a_symbol_the_stock_once_traded_under_resolves_to_its_isin():
    aliases = alias_table(master_of(HISTORY))
    assert [isin_on(aliases, s, "2014-06-02") for s in (OLD, NEW, OTHER)] == [ISIN, ISIN, OTHER_ISIN]


def test_rows_before_isins_existed_get_the_isin_and_keep_their_own_symbol():
    rows, dropped = with_isin(HISTORY, alias_table(master_of(HISTORY)))
    assert [(r["date"], r["symbol"], r["isin"]) for r in rows[:3]] == [("2005-01-03", OLD, ISIN), ("2012-01-02", OLD, ISIN), ("2016-01-04", NEW, ISIN)]
    assert dropped == []


def test_a_symbol_nobody_knows_is_dropped_and_named():
    ghost = price("1999-01-04", "GHOST", None)
    rows, dropped = with_isin([ghost, price("2016-01-04", NEW, ISIN)], alias_table([], [price("2016-01-04", NEW, ISIN)]))
    assert [r["symbol"] for r in rows] == [NEW] and dropped == [ghost]


def test_a_symbol_that_changed_isin_resolves_by_the_day():
    # the same symbol under a first ISIN until 2019 and a second after a split of face value
    aliases = alias_table([], [price("2012-01-02", OLD, ISIN), price("2019-01-02", OLD, ISIN), price("2019-09-02", OLD, OTHER_ISIN)])
    assert [isin_on(aliases, OLD, d) for d in ("2005-01-03", "2015-01-02", "2019-09-02", "2026-01-02")] == [ISIN, ISIN, OTHER_ISIN, OTHER_ISIN]


def test_two_stocks_with_no_dates_that_share_a_symbol_resolve_to_neither():
    rows = [{"isin": ISIN, "nse_symbol": "SAME"}, {"isin": OTHER_ISIN, "nse_symbol": "X", "name_variants": ["SAME"]}]
    assert isin_on(alias_table(rows), "SAME", "2015-01-02") is None


def test_a_renamed_stock_is_one_chart_under_its_newest_symbol(tmp_path):
    store = DirReleases(tmp_path)
    resolved, _ = with_isin(HISTORY, alias_table(master_of(HISTORY)))
    publish_table(store, prices_nse.OUTPUT, resolved)
    list_stocks(store, ISIN, OTHER_ISIN)
    stocks = {isin: (symbol, rows) for isin, symbol, rows in stock_panel.stocks_by_isin(ModelReader(store))}
    symbol, rows = stocks[ISIN]
    assert symbol == NEW and [str(r["date"]) for r in rows] == ["2005-01-03", "2012-01-02", "2016-01-04"]


def test_a_stock_whose_isin_changed_under_one_symbol_is_one_chart(tmp_path):
    store = DirReleases(tmp_path)
    rows = [price("2019-09-02", NEW, ISIN), price("2019-09-05", NEW, OTHER_ISIN), price("2019-09-06", NEW, OTHER_ISIN)]
    publish_table(store, prices_nse.OUTPUT, rows)
    list_stocks(store, ISIN, OTHER_ISIN)
    [(isin, symbol, got)] = list(stock_panel.stocks_by_isin(ModelReader(store)))
    assert (isin, symbol, len(got)) == (OTHER_ISIN, NEW, 3)


def test_a_stock_whose_new_isin_also_holds_older_bse_rows_is_still_one_chart(tmp_path):
    # BSE's legacy file carries no ISIN, so its old rows are placed on the stock's current one: the new ISIN's first row is years before NSE's old-ISIN rows end
    store = DirReleases(tmp_path)
    bse = {**price("2019-09-02", "500001", OTHER_ISIN, 11.0), "series": "A", "exchange": "BSE"}
    rows = [bse, price("2019-09-02", NEW, ISIN), price("2023-03-01", NEW, ISIN), price("2023-03-02", NEW, OTHER_ISIN), price("2023-03-03", NEW, OTHER_ISIN)]
    publish_table(store, prices_nse.OUTPUT, rows)
    list_stocks(store, ISIN, OTHER_ISIN)
    [(isin, symbol, got)] = list(stock_panel.stocks_by_isin(ModelReader(store)))
    assert (isin, symbol) == (OTHER_ISIN, NEW) and sorted({r["isin"] for r in got}) == [ISIN, OTHER_ISIN]


def test_the_stocks_of_a_full_market_are_joined_without_comparing_every_stock_to_every_other(tmp_path, monkeypatch):
    # ~2,600 listed stocks plus as many delisted ones: each ISIN is checked against the few stocks that share a symbol with it, never against all
    n, calls = 400, []
    real = stock_panel._takes_over
    monkeypatch.setattr(stock_panel, "_takes_over", lambda run, head: calls.append(1) or real(run, head))
    store = DirReleases(tmp_path)
    isins = [f"INE{i:06d}A01" for i in range(n)]
    rows = [price(day, f"S{i}", isin) for i, isin in enumerate(isins) for day in ("2026-11-02", "2026-12-02")]
    publish_table(store, prices_nse.OUTPUT, rows)
    list_stocks(store, *isins)
    assert len(list(stock_panel.stocks_by_isin(ModelReader(store)))) == n
    assert len(calls) <= 3 * n
