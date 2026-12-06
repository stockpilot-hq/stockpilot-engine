"""The one stock matcher, as the client's `stockIndex` (contract/src/stocks/stockref.ts) has it: ISIN first, then symbol."""
from datetime import date

import duckdb

from stockpilot import stockref
from stockpilot.book import positions


def test_an_isin_match_wins_and_a_renamed_symbol_keeps_its_row():
    rows = stockref.StockIndex()
    rows.add("INE000A00001", "OLD", "old")
    rows.add(None, "ABC", "by symbol")
    rows.add("INE000X00009", "XYZ", "by isin")
    assert rows.find("INE000A00001", "RENAMED") == "old"
    assert rows.find("INE000X00009", "ABC") == "by isin"


def test_the_symbol_matches_in_any_case_when_either_side_has_no_isin():
    rows = stockref.StockIndex()
    rows.add(None, "abc", "no isin")
    rows.add("INE000D00004", "DEF", "with isin")
    assert rows.find("INE000C00003", "ABC") == "no isin"
    assert rows.find(None, "def") == "with isin"


def test_the_same_symbol_on_another_isin_is_another_stock():
    rows = stockref.StockIndex()
    rows.add("INE000A00001", "OLD", "old")
    assert rows.find("INE000Q00007", "OLD") is None
    assert stockref.StockIndex().find(None, "A") is None


def _db():
    db = duckdb.connect()
    db.execute("create table lots (kind varchar, symbol varchar, isin varchar, acquired_on date, quantity double, closed_quantity double, "
               "cost_per_unit double, currency varchar, estimated boolean, id integer)")
    db.execute("create table holdings (kind varchar, symbol varchar, isin varchar, quantity double, avg_price double, snapshot_at timestamp)")
    db.execute("create table stocks (symbol varchar, name varchar, isin varchar)")
    db.execute("create table funds (scheme_code varchar, name varchar, plan varchar, option varchar, category varchar, "
               "isin_growth varchar, isin_reinvest varchar)")
    db.execute("create table holding_statements (isin varchar, quantity double, as_of date)")
    return db


def test_a_lot_saved_without_an_isin_joins_kites_holding_by_its_symbol(monkeypatch):
    monkeypatch.setattr(positions.fx, "usdinr_on", lambda db, day: None)
    monkeypatch.setattr(positions.fx, "rate_on", lambda db: lambda day: None)
    monkeypatch.setattr(positions.valuation, "unit_prices_inr", lambda db, items, *a, **k: [None] * len(items))
    db = _db()
    db.execute("insert into lots values ('equity', 'ABC', null, '2025-01-01', 10, 0, 100, 'INR', false, 1)")
    db.execute("insert into holdings values ('equity', 'ABC', 'INE000C00003', 10, 100, '2026-12-01 10:00:00')")
    db.execute("insert into stocks values ('ABC', 'ABC Mills', 'INE000C00003')")
    held = positions.held(db, date(2026, 12, 4))
    assert [(p.symbol, p.quantity, p.source) for p in held] == [("ABC", 10, "lots")]
