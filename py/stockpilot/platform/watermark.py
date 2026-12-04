"""Watermarks: the last day fetched per source. A run starts the day after it."""
from __future__ import annotations

from datetime import date, timedelta


class Watermarks:
    def __init__(self, days: dict | None = None):
        self.days: dict[str, str] = dict(days or {})
        self.dirty = False

    def next_day(self, source: str) -> str | None:
        last = self.days.get(source)
        return (date.fromisoformat(last) + timedelta(days=1)).isoformat() if last else None

    def advance(self, source: str, day: str) -> None:
        if day > self.days.get(source, ""):
            self.days[source] = day
            self.dirty = True
