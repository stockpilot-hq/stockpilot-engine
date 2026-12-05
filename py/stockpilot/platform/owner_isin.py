"""Owner and record rows get their stock's ISIN from the master list (ADR 0014, 0024), so a symbol rename keeps the watchlist star,
the notes and the holdings attached. Only an empty `isin` is filled; a row the list cannot place keeps it empty and is named in
`unresolved`, never dropped. Safe to run again: a second run finds nothing to fill.

    python -m stockpilot.platform.owner_isin <sqlite file> [--sql out.sql] [--local <folder>]

Run it on a SQLite copy of the D1 (`wrangler d1 export`); `--sql` also writes the statements to run on the real D1."""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import tempfile
from datetime import date

from .aliases import alias_table, isin_on

# table -> (symbol column, day column or None, a filter that picks the stock rows, whether an unplaced row is reported)
TABLES: dict[str, tuple[str, str | None, str, bool]] = {
    "watchlist": ("id", "added_at", "kind = 'stock'", True),
    "not_now": ("symbol", "created_at", "1", True),
    "mark_seen": ("row_key", "seen_at", "1", False),  # a key may name a stock or any other row; only a symbol the list knows is filled
    "holdings": ("symbol", "snapshot_at", "kind = 'stock'", True),
    "trades": ("symbol", "trade_date", "kind = 'stock'", True),
    "document_trades": ("symbol", "trade_date", "kind = 'stock'", True),
    "corporate_actions": ("symbol", "ex_date", "1", True),
    "action_terms": ("symbol", "ex_date", "1", True),
    "fidelity_holdings": ("symbol", "as_of", "1", True),
    "fidelity_lots": ("symbol", "acquired_on", "1", True),
    "analyse_calls": ("symbol", "day", "1", True),
    "news_impact": ("symbol", "judged_at", "1", True),
    "postmortems": ("symbol", "day", "1", True),
    "long_term_marks": ("symbol", "marked_at", "1", True),
}


def _plan(db: sqlite3.Connection, master: list[dict]) -> tuple[list[tuple[str, int, str]], dict[str, list[str]]]:
    aliases = alias_table(master)
    have = {r[0] for r in db.execute("select name from sqlite_master where type = 'table'")}
    updates, unresolved = [], {}
    for table, (sym, day, where, report) in TABLES.items():
        if table not in have:
            continue
        rows = db.execute(f"select rowid, {sym}, {day or 'null'} from {table} where {where} and isin is null").fetchall()  # noqa: S608
        missed = set()
        for rowid, symbol, when in rows:
            isin = isin_on(aliases, symbol, (when or date.today().isoformat())[:10])
            if isin:
                updates.append((table, rowid, isin))
            elif report:
                missed.add(symbol)
        if missed:
            unresolved[table] = sorted(missed)
    return updates, unresolved


def backfill(db: sqlite3.Connection, master: list[dict]) -> dict:
    """Fill every empty `isin` the master list can place. Returns `filled` (rows per table) and `unresolved` (symbols per table)."""
    updates, unresolved = _plan(db, master)
    filled: dict[str, int] = {}
    for table, rowid, isin in updates:
        db.execute(f"update {table} set isin = ? where rowid = ? and isin is null", (isin, rowid))  # noqa: S608
        filled[table] = filled.get(table, 0) + 1
    db.commit()
    return {"filled": filled, "unresolved": unresolved}


def backfill_sql(db: sqlite3.Connection, master: list[dict]) -> str:
    """The same fill as UPDATE statements for another database holding the same rows; this one is not written."""
    updates, _ = _plan(db, master)
    return "".join(f"update {t} set isin = '{isin}' where rowid = {rowid} and isin is null;\n" for t, rowid, isin in updates)


def main(argv: list[str] | None = None) -> int:
    from .model_store import SharedFolder
    from .publish import read_table
    from .releases import DirReleases, GithubReleases

    ap = argparse.ArgumentParser(prog="stockpilot.platform.owner_isin")
    ap.add_argument("sqlite", help="a SQLite copy of the D1")
    ap.add_argument("--sql", default=None, help="also write the UPDATE statements to this file, to run on the real D1")
    ap.add_argument("--local", default=None, help="a folder to use instead of GitHub releases")
    a = ap.parse_args(argv)
    store = DirReleases(a.local) if a.local else SharedFolder(GithubReleases(os.environ["GITHUB_REPOSITORY"]), tempfile.mkdtemp(prefix="model-"))
    db, master = sqlite3.connect(a.sqlite), read_table(store, "master")
    if a.sql:
        with open(a.sql, "w") as f:
            f.write(backfill_sql(db, master))
    print(json.dumps(backfill(db, master)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
