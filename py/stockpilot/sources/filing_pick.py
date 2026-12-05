"""Which financial filing to read per period: the one the fixture recorder follows and the results Job follows (one rule, one place)."""
from __future__ import annotations

from datetime import datetime


def pick_xbrl(rows: list[dict], type_contains: str = "", quarters: int | None = None, period: str = "qe_Date",
              created: str = "creation_Date") -> list[dict]:
    """Per period end, the one financial filing to keep (consolidated first, then the newest filing), newest `quarters`
    (all when None). The new integrated filing names its fields qe_Date/creation_Date; the old results index toDate/broadCastDate."""
    def when(r, k):
        for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
            try:
                return datetime.strptime((r.get(k) or "").strip().title(), fmt)  # noqa: DTZ007
            except ValueError:
                continue
        return datetime(1970, 1, 1)  # noqa: DTZ001
    best: dict[str, dict] = {}
    for r in rows:
        if type_contains.lower() not in str(r.get("type", "")).lower() or not r.get("xbrl") or not r.get(period):
            continue
        if not str(r["xbrl"]).startswith("http") or str(r["xbrl"]).endswith("/-"):  # "-" is the index's mark for no file
            continue
        rank = (str(r.get("consolidated", "")).lower().startswith("consolidated"), when(r, created))
        cur = best.get(r[period])
        if cur is None or rank > cur[0]:
            best[r[period]] = (rank, r)
    order = sorted(best, key=lambda q: when({"q": q}, "q"), reverse=True)[:quarters]
    return [best[q][1] for q in order]
