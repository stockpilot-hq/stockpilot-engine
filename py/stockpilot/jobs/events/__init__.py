"""events: everything public that can move a stock, one append-only table (ADR 0024, 0025): news from 12 Google News topic feeds and
6 publisher feeds, and exchange filings (NSE, BSE) -> model table `events`, and the `events` section Today's Events reads.

Each source is an adapter (`news`, `exchange`) that reads its raw files into reports, each tagged with its source. One merge step
(`merge`) turns the reports into events: a happening told by two sources is one row listing both. A row carries `known_from`, the
day it became knowable; a second source arriving later appends a revised row, nothing is rewritten. `type` stays empty until v4.1's taxonomy
(`filing_kind` is the exchange adapter's own kind until then). `text_ref` points at the full text, which today is only a filing's own document.
`news_tag` tags the news rows to stocks and publishes Market's news section from this table.

The Job reads the events it already has back (READS) but merges only those within the merge window of the first fresh report."""
import re
from datetime import date, datetime, timedelta

from stockpilot.platform.job import Extra, Output, Section

from . import exchange, merge, news

AFTER = ("master",)  # the name hints and the BSE scrip code -> ISIN map come from the master list
READS = ("master", "events")
ADAPTERS = (news, exchange)
SOURCES = [s for a in ADAPTERS for s in a.SOURCES]

COLUMNS = {"id": "string", "title": "string", "url": "string", "text_ref": "string", "source": "string", "sources": "string",
           "isins": "string", "keys": "string", "published_at": "string", "known_from": "date", "type": "string", "filing_kind": "string",
           "summary": "string", "thumbnail": "string"}
ISIN = re.compile(r"IN[A-Z0-9]{10}")
SOURCES_SHOWN = ("nse", "bse")
KEEP_DAYS = 90  # a report older than this against the newest one is not taken in
WINDOW_DAYS = 3  # the Events section holds the newest filing day and the two before it
MAX_EVENTS = 300


def transform(raw, tables):
    master = {"master": tables.get("master", [])}
    fresh = [r for a in ADAPTERS for r in a.reports(raw, master)]
    if not fresh:
        return []
    newest = max(datetime.fromisoformat(r["published_at"]) for r in fresh)
    fresh = [r for r in fresh if newest - datetime.fromisoformat(r["published_at"]) <= timedelta(days=KEEP_DAYS)]  # a stale feed (months old) adds nothing
    since = min(datetime.fromisoformat(r["published_at"]) for r in fresh) - timedelta(hours=merge.SAME_EVENT_HOURS)
    known = [r for r in tables.get("events", []) if datetime.fromisoformat(r["published_at"]) >= since]
    return merge.merge(known, fresh)


def also(rows, raw, tables):
    notes = {**news.notes(raw), **exchange.notes(raw, tables)}
    stories = [r for r in rows if not r["filing_kind"]]
    notes["stories"] = f"{len(stories)} touched, {sum(1 for r in stories if r['isins'])} naming a stock, {sum(1 for r in stories if r['thumbnail'])} with a picture"
    known = {r["isin"] for r in tables.get("master", [])}
    notes["isin_not_in_master"] = len({i for r in rows for i in r["isins"].split(merge.SEP) if i} - known)
    return Extra(notes=notes)


def _valid(rows, raw):
    for r in rows:
        if not r["title"] or (not r["filing_kind"] and not r["url"].startswith("https://")) or (r["thumbnail"] and not r["thumbnail"].startswith("https://")):
            return f"event {r['id']} has no title, or a story link or picture that is not https"
        if r["filing_kind"] and not ISIN.fullmatch(r["isins"].split(merge.SEP)[0]):
            return f"filing {r['id']} names no valid isin ({r['isins']!r})"
        try:
            datetime.fromisoformat(r["published_at"])
        except ValueError:
            return f"event {r['id']} has an unreadable published_at {r['published_at']!r}"
    return None


# One cumulative, append-only table: `id` is the event's identity, a revision (another source) appends a row (ADR 0012, 0024).
OUTPUT = Output(table="events", key=("id",), columns=COLUMNS, invariants=(_valid,), revisable=True)

def _filing(r: dict) -> dict:
    sources = r["sources"].split(merge.SEP)
    return {"id": r["id"], "isin": r["isins"].split(merge.SEP)[0], "source": next(s for s in SOURCES_SHOWN if s in sources), "kind": r["filing_kind"],
            "headline": r["title"], "summary": r["summary"], "url": r["url"], "disclosed_at": r["published_at"]}


def build_section(rows: list[dict]) -> dict:
    """The `events.events` section: the newest filing day and the two before it, newest first, at most 300, and which
    sources gave nothing in that window (all of them when there is no data)."""
    mine = [_filing(r) for r in rows if r["filing_kind"] and set(r["sources"].split(merge.SEP)) & set(SOURCES_SHOWN)]
    days = sorted({r["disclosed_at"][:10] for r in mine})
    if not days:
        return {"as_of": None, "since": None, "missing_sources": list(SOURCES_SHOWN), "events": []}
    as_of = days[-1]
    since = (date.fromisoformat(as_of) - timedelta(days=WINDOW_DAYS - 1)).isoformat()
    inside = sorted((r for r in mine if r["disclosed_at"][:10] >= since), key=lambda r: (r["disclosed_at"], r["id"]), reverse=True)[:MAX_EVENTS]
    told = {s for r in rows if r["filing_kind"] and r["published_at"][:10] >= since for s in r["sources"].split(merge.SEP)}
    return {"as_of": as_of, "since": since, "missing_sources": [s for s in SOURCES_SHOWN if s not in told], "events": inside}


SECTIONS = (Section("events", "events", lambda rows, model: build_section(rows)), Section("today", "events", lambda rows, model: build_section(rows)))
