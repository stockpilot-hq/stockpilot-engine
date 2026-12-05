"""Owner and record rows gain an ISIN from the master list (ADR 0014, 0024), so a renamed symbol keeps its star, notes and holdings.
Runs on a SQLite file with every real D1 migration applied. No network."""
import sqlite3
from pathlib import Path

import pytest

from stockpilot.platform import owner_isin

REPO = Path(__file__).resolve().parents[3]
# NEWSYM was OLDSYM until 2025-06-30; BBB never changed.
MASTER = [{"isin": "INE001", "kind": "stock", "nse_symbol": "NEWSYM", "symbol_spans": ["OLDSYM|2018-01-01|2025-06-30", "NEWSYM|2025-07-01|2026-12-31"]},
          {"isin": "INE002", "kind": "stock", "nse_symbol": "BBB", "symbol_spans": ["BBB|2018-01-01|2026-12-31"]}]


@pytest.fixture
def db(tmp_path):
    con = sqlite3.connect(tmp_path / "d1.sqlite")
    for f in sorted((REPO / "api/src").glob("*/migrations/*.sql"), key=lambda p: p.name):
        con.executescript(f.read_text())
    return con


def test_a_star_placed_under_the_old_symbol_gets_the_stock_it_meant(db):
    db.execute("insert into watchlist (id, kind, name, added_at) values ('OLDSYM','stock',null,'2024-03-01T10:00:00+05:30')")
    report = owner_isin.backfill(db, MASTER)
    assert db.execute("select isin from watchlist").fetchall() == [("INE001",)]
    assert report["filled"]["watchlist"] == 1


def test_a_fund_on_the_watchlist_is_left_alone(db):
    db.execute("insert into watchlist (id, kind, name, added_at) values ('INF123','fund',null,'2024-03-01T10:00:00+05:30')")
    owner_isin.backfill(db, MASTER)
    assert db.execute("select isin from watchlist").fetchall() == [(None,)]


def test_rows_that_cannot_resolve_are_listed_and_kept(db):
    db.execute("insert into not_now (symbol, until, created_at) values ('ZZZ','2026-12-10T10:00:00+05:30','2026-12-03T10:00:00+05:30')")
    db.execute("insert into not_now (symbol, until, created_at) values ('BBB','2026-12-10T10:00:00+05:30','2026-12-03T10:00:00+05:30')")
    report = owner_isin.backfill(db, MASTER)
    assert report["unresolved"] == {"not_now": ["ZZZ"]}
    assert dict(db.execute("select symbol, isin from not_now").fetchall()) == {"ZZZ": None, "BBB": "INE002"}


def test_a_row_that_already_has_an_isin_keeps_it_and_a_second_run_changes_nothing(db):
    db.execute("insert into trades (trade_key, account, source, source_ref, kind, symbol, isin, side, trade_date, quantity)"
               " values ('t1','a','tradebook','r','stock','OLDSYM','INE777','buy','2024-01-02',1),"
               "        ('t2','a','tradebook','r','stock','OLDSYM',null,'buy','2024-01-02',1)")
    owner_isin.backfill(db, MASTER)
    assert db.execute("select trade_key, isin from trades order by trade_key").fetchall() == [("t1", "INE777"), ("t2", "INE001")]
    again = owner_isin.backfill(db, MASTER)
    assert again["filled"] == {}


def test_the_statements_replay_the_fill_on_another_database(db):
    db.execute("insert into postmortems (call_key, symbol, day, call, excess_pct, cause, why_en, why_bn, evidence, source, stored_at)"
               " values ('k','OLDSYM','2024-03-01','Buy',1.0,'c','w','w','e','s','2024-03-02')")
    sql = owner_isin.backfill_sql(db, MASTER)
    assert db.execute("select isin from postmortems").fetchall() == [(None,)]  # computing does not write
    db.executescript(sql)
    assert db.execute("select isin from postmortems").fetchall() == [("INE001",)]
