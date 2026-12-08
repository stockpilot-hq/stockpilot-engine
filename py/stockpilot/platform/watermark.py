"""Watermarks: the last day fetched per source. A run starts the day after it."""
from __future__ import annotations

from datetime import date, timedelta


class Watermarks:
    def __init__(self, days: dict | None = None, cursors: dict | None = None):
        self.days: dict[str, str] = dict(days or {})
        self.cursors: dict[str, str] = dict(cursors or {})  # Job -> the last stock of an unfinished pass over the stocks
        self.dirty = False

    def cursor(self, job: str) -> str | None:
        return self.cursors.get(job)

    def move_cursor(self, job: str, symbol: str | None) -> None:
        """Past `symbol`; None when the pass is complete (the next run starts again from the first stock)."""
        if symbol is None and job in self.cursors:
            del self.cursors[job]
            self.dirty = True
        elif symbol is not None and self.cursors.get(job) != symbol:
            self.cursors[job] = symbol
            self.dirty = True

    def next_day(self, source: str) -> str | None:
        last = self.days.get(source)
        return (date.fromisoformat(last) + timedelta(days=1)).isoformat() if last else None

    def advance(self, source: str, day: str) -> None:
        if day > self.days.get(source, ""):
            self.days[source] = day
            self.dirty = True
