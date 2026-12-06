"""The content check (spec #426): reads the run's own outputs in the model store, never Cloudflare, and says in plain words what
is empty. The morning run fails on any problem it returns, so a screen with nothing in it is caught before the live-site check.
Later tickets add their checks to `problems`."""
from __future__ import annotations

from datetime import date, timedelta

from .publish import ModelReader, _canonical, current_screens

FIRST_FILE = "1994-11-03"  # the exchange's first daily file: a stock listed before it can have no older price
SHARD_MAX_BYTES = 3_000_000  # a stock shard past this is a slow first open: raise `stock_shards` in config/screens.json
HISTORY_SLACK_DAYS = 30  # a stock may trade a month after its listing day, or be held at its first file's edge, without failing


def _has_rows(node) -> bool:
    """Whether a screen body holds at least one row. A section with no day (`as_of` null) holds none, whatever else it lists."""
    if isinstance(node, dict):
        if "as_of" in node and node["as_of"] is None:
            return False
        return any(_has_rows(v) for v in node.values())
    if isinstance(node, list):
        return len(node) > 0
    return False


def empty_screens(screens: dict) -> list[str]:
    return [f"The {name} screen was published empty." for name, screen in sorted(screens.items()) if not _has_rows(screen["body"])]


def big_shards(screens: dict) -> list[str]:
    """A built stock shard is a screen a browser downloads whole: over `SHARD_MAX_BYTES` the shard count is too low (config/screens.json)."""
    sizes = {name: len(_canonical(screen["body"])) for name, screen in screens.items() if name.startswith("stock-")}
    return [f"The {name} shard is {size / 1e6:.1f} MB, over the {SHARD_MAX_BYTES // 1_000_000} MB limit." for name, size in sorted(sizes.items()) if size > SHARD_MAX_BYTES]


def no_tagged_events(store, today: str) -> list[str]:
    rows = ModelReader(store).rows("events", ["isins", "known_from"], since=today)
    if any(r["isins"] and r["known_from"].isoformat() == today for r in rows):
        return []
    return [f"No event today ({today}) is tagged to a stock."]


def short_history(store) -> list[str]:
    """Listed stocks whose first price is later than their listing age allows (a backfill that stopped short, a year file lost)."""
    reader = ModelReader(store)
    first: dict[str, date] = {}
    for r in reader.rows("prices_raw", ["isin", "date"]):
        if r["isin"] not in first or r["date"] < first[r["isin"]]:
            first[r["isin"]] = r["date"]
    floor = date.fromisoformat(FIRST_FILE)
    short = []
    for r in sorted(reader.rows("master", ["isin", "kind", "nse_symbol", "listed_on", "delisted_on"]), key=lambda r: r["nse_symbol"] or ""):
        if r["kind"] != "stock" or r["delisted_on"] or not r["listed_on"] or not r["nse_symbol"]:
            continue
        since = first.get(r["isin"])
        if since is None or since > max(r["listed_on"], floor) + timedelta(days=HISTORY_SLACK_DAYS):
            short.append((r["nse_symbol"], r["listed_on"], since))
    if not short:
        return []
    symbol, listed, since = short[0]
    return [f"{len(short)} listed stock{'s have' if len(short) > 1 else ' has'} less price history than its listing age allows, first {symbol} (listed {listed}, prices from {since or 'none'})."]


def problems(store, today: str, ran: set[str], history: bool = True) -> list[str]:
    """Every problem in what the run left in the model store, as plain sentences; [] when the run is good. `history` is False for a run on recordings, which hold a few recent days by design. `ran` names the Jobs this
    run ran: a check of one Job's output applies only when that Job ran, so a rerun of other Jobs is not failed for it."""
    screens = current_screens(store)
    return [*empty_screens(screens), *big_shards(screens), *(no_tagged_events(store, today) if "events" in ran else []), *(short_history(store) if history and "prices_nse" in ran else [])]
