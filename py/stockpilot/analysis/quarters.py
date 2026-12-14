"""Quarterly filings read as a run: used by the results section and the fundamentals figures alike, so it lives outside both Jobs."""
from datetime import date
from itertools import pairwise


def day(d) -> date:
    return d if isinstance(d, date) else date.fromisoformat(d)


def month_no(d: date) -> int:
    return d.year * 12 + d.month


def four_in_a_row(rows: list[dict]) -> list[dict] | None:
    """The newest four quarters when they are consecutive and share the newest one's basis; None otherwise. `rows` is newest first."""
    four = rows[:4]
    if len(four) < 4 or any(r["basis"] != four[0]["basis"] or r["eps"] is None for r in four):
        return None
    months = [month_no(day(r["period_end"])) for r in four]
    return four if all(a - b == 3 for a, b in pairwise(months)) else None
