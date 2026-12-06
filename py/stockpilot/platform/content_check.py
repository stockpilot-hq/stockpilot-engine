"""The content check (spec #426): reads the run's own outputs in the model store, never Cloudflare, and says in plain words what
is empty. The morning run fails on any problem it returns, so a screen with nothing in it is caught before the live-site check.
Later tickets add their checks to `problems`."""
from __future__ import annotations

from .publish import ModelReader
from .screens import current_screens


def _has_rows(node) -> bool:
    """Whether a screen body holds at least one row. A section with no day (`as_of` null) holds none, whatever else it lists."""
    if isinstance(node, dict):
        if "as_of" in node and node["as_of"] is None:
            return False
        return any(_has_rows(v) for v in node.values())
    if isinstance(node, list):
        return len(node) > 0
    return False


def empty_screens(store) -> list[str]:
    return [f"The {name} screen was published empty." for name, screen in sorted(current_screens(store).items()) if not _has_rows(screen["body"])]


def no_tagged_events(store, today: str) -> list[str]:
    rows = ModelReader(store).rows("events", ["isins", "known_from"], since=today)
    if any(r["isins"] and r["known_from"].isoformat() == today for r in rows):
        return []
    return [f"No event today ({today}) is tagged to a stock."]


def problems(store, today: str, ran: set[str]) -> list[str]:
    """Every problem in what the run left in the model store, as plain sentences; [] when the run is good. `ran` names the Jobs this
    run ran: a check of one Job's output applies only when that Job ran, so a rerun of other Jobs is not failed for it."""
    return [*empty_screens(store), *(no_tagged_events(store, today) if "events" in ran else [])]
