"""Symbol to ISIN through the master list (ADR 0014, 0024), so a row that carries only a symbol (a price from before ISINs
existed, a filing listed by symbol) gets its stock's ISIN and a renamed stock keeps one history.

A symbol is not one stock for ever: a stock can change ISIN under the same symbol (a split of face value), and an old symbol can
be reused. So each alias carries the days it was seen (`symbol|first|last`, the master list's `symbol_spans`), and a row takes
the ISIN whose days contain its day, or are nearest to it."""
from __future__ import annotations

from datetime import date

OPEN = ("0001-01-01", "9999-12-31")  # an alias with no recorded days is taken to hold for ever
SEP = "|"

Aliases = dict[str, list[tuple[str, str, str]]]  # symbol -> [(first day, last day, isin)]


def span(symbol: str, first: str, last: str) -> str:
    return SEP.join((symbol, first, last))


def alias_table(master_rows: list[dict], own_rows: list[dict] = ()) -> Aliases:
    """Every symbol on the master list (NSE, BSE, earlier ones) with the ISINs it has meant and when. `own_rows` are price
    rows that hold both symbol and ISIN, so a backfill that carries both sides of an ISIN's start needs no master yet."""
    out: Aliases = {}
    for r in master_rows:
        if r.get("kind", "stock") not in ("stock", "etf"):
            continue
        spans = [s.split(SEP) for s in r.get("symbol_spans") or ()]
        known = {s[0] for s in spans}
        for symbol, first, last in spans:
            out.setdefault(symbol, []).append((first, last, r["isin"]))
        for symbol in (r.get("nse_symbol"), r.get("bse_symbol"), r.get("bse_code"), *(r.get("name_variants") or ())):  # a BSE scrip code stands in as the symbol of its legacy files
            if symbol and symbol not in known:
                out.setdefault(symbol, []).append((*OPEN, r["isin"]))
    seen: dict[tuple[str, str], list[str]] = {}
    for r in own_rows:
        days = seen.setdefault((r["symbol"], r["isin"]), [str(r["date"]), str(r["date"])])
        days[0], days[1] = min(days[0], str(r["date"])), max(days[1], str(r["date"]))
    for (symbol, isin), (first, last) in seen.items():
        out.setdefault(symbol, []).append((first, last, isin))
    return out


def _gap(day: date, first: str, last: str) -> int:
    a, b = date.fromisoformat(first), date.fromisoformat(last)
    return 0 if a <= day <= b else (a - day).days if day < a else (day - b).days


def isin_on(aliases: Aliases, symbol: str, day) -> str | None:
    """The ISIN `symbol` meant on `day`: the one whose days contain it, else the nearest. None when the symbol is unknown or
    two stocks tie (a guess would key a price under the wrong stock)."""
    spans = aliases.get(symbol)
    if not spans:
        return None
    d = day if isinstance(day, date) else date.fromisoformat(str(day))
    best = sorted((_gap(d, first, last), isin) for first, last, isin in spans)
    top = {isin for gap, isin in best if gap == best[0][0]}
    return next(iter(top)) if len(top) == 1 else None


def with_isin(rows: list[dict], aliases: Aliases) -> tuple[list[dict], list[dict]]:
    """The rows that have an ISIN, taken from the row itself or from `aliases` by its symbol and day; and the rows that could not
    get one, exactly as given (dropped, never keyed by symbol). A symbol can place on some days and not on others: each row is judged alone."""
    kept, dropped = [], []
    for r in rows:
        isin = r.get("isin") or isin_on(aliases, r["symbol"], r["date"])
        if isin:
            kept.append({**r, "isin": isin})
        else:
            dropped.append(r)
    return kept, dropped
