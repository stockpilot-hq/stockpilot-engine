"""Point-in-time storage for revisable tables (ADR 0012, 0024): every row carries `known_from`, the day it became knowable; a revision
appends a row and nothing is rewritten. A reader asked for a past day sees, per identity (the table's `key`), the newest row whose
`known_from` is not after that day. The table's file records its key in its schema, so any reader resolves it the same way."""
from __future__ import annotations

from collections.abc import Iterable
from datetime import date

from .job import Output

KNOWN_FROM = "known_from"
IDENTITY = b"identity"  # the parquet schema metadata that names a revisable table's key columns


class RewriteError(Exception):
    pass


def revisable_problem(output: Output) -> str | None:
    """Why this revisable table cannot keep its history, or None (and None for a table that is not revisable)."""
    if not output.revisable:
        return None
    if output.columns.get(KNOWN_FROM) != "date":
        return f"{output.table} is revisable and has no known_from date column"
    if KNOWN_FROM in output.key:
        return f"{output.table}: key names the row's identity; known_from is stored beside it, never inside it"
    if output.by_year or not output.cumulative or output.door:
        return f"{output.table}: a revisable table is one cumulative file, not year files, a report or owner data"
    return None


def _day(v) -> date:
    return v if isinstance(v, date) else date.fromisoformat(str(v))


def latest(rows: Iterable[dict], identity: tuple[str, ...], as_of=None) -> list[dict]:
    """The newest row per identity known on `as_of` (the newest of all when None)."""
    cut = _day(as_of) if as_of else None
    best: dict[tuple, dict] = {}
    for r in rows:
        if cut and _day(r[KNOWN_FROM]) > cut:
            continue
        k = tuple(r[c] for c in identity)
        if k not in best or _day(r[KNOWN_FROM]) >= _day(best[k][KNOWN_FROM]):
            best[k] = r
    return list(best.values())


def _content(row: dict) -> dict:
    return {c: v for c, v in row.items() if c != KNOWN_FROM}


def append_revisions(history: list[dict], new: list[dict], identity: tuple[str, ...], known_from: str) -> list[dict]:
    """`history` plus a row for each of `new` (rows without known_from) that is not already the newest row for its identity.
    `known_from` is a day, so the newest row of that day is the day's answer: a changed row whose identity already has a row
    known from that same day replaces it (a second run the same day). A row known from a later day than `known_from` would be
    rewritten in the past: that raises."""
    day, newest = _day(known_from), {tuple(r[c] for c in identity): r for r in latest(history, identity)}
    out, replaced = list(history), []
    for r in new:
        k = tuple(r[c] for c in identity)
        have = newest.get(k)
        if have and _content(have) == _content(r):
            continue
        if have and _day(have[KNOWN_FROM]) > day:
            raise RewriteError(f"{k}: a revision on {day} would rewrite the row known from {have[KNOWN_FROM]}; a revision needs a day no earlier")
        if have and _day(have[KNOWN_FROM]) == day:
            replaced.append(id(have))
        out.append({**r, KNOWN_FROM: day})
    return [r for r in out if id(r) not in replaced]
