"""events: everything public that can move a stock, one append-only table kept forever (ADR 0024, 0025, 0027): news from Google News topic
feeds (India, US and UK editions) and Indian and world publisher feeds, and exchange filings (NSE, BSE) -> model table `events`, and the
`events` section Today's Events reads. Each event has a `source_kind` (filing, wire, blog) and a `region` (india, world).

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
           "summary": "string", "thumbnail": "string", "source_kind": "string", "region": "string"}
SOURCE_KINDS = ("filing", "wire", "blog")
REGIONS = ("india", "world")
ISIN = re.compile(r"IN[A-Z0-9]{10}")
SOURCES_SHOWN = ("nse", "bse")
STALE_FEED_DAYS = 90  # a report older than this against the newest one is a stale feed and is not taken in; nothing already in the table is ever trimmed (ADR 0027)
WINDOW_DAYS = 3  # the Events section holds the newest filing day and the two before it
MAX_EVENTS = 300


def transform(raw, tables):
    master = {"master": tables.get("master", [])}
    fresh = [r for a in ADAPTERS for r in a.reports(raw, master)]
    if not fresh:
        return []
    newest = max(datetime.fromisoformat(r["published_at"]) for r in fresh)
    fresh = [r for r in fresh if newest - datetime.fromisoformat(r["published_at"]) <= timedelta(days=STALE_FEED_DAYS)]  # a stale feed (months old) adds nothing
    since = min(datetime.fromisoformat(r["published_at"]) for r in fresh) - timedelta(hours=merge.SAME_EVENT_HOURS)
    known = [with_kinds(r) for r in tables.get("events", []) if datetime.fromisoformat(r["published_at"]) >= since]
    return merge.merge(known, fresh)


def with_kinds(row: dict) -> dict:
    """A row written before the table had `source_kind` and `region` was a filing or an Indian wire story: it takes those."""
    return {**row, "source_kind": row.get("source_kind") or ("filing" if row["filing_kind"] else "wire"), "region": row.get("region") or "india"}


def for_haiku(row: dict) -> bool:
    """Code decides what Haiku reads: a news story from India, or a world story that names a listed stock. A world story that names none
    stays in the World section untagged. A filing is not a story. Rows from before `region` existed are Indian."""
    return not row["filing_kind"] and (row.get("region") != "world" or bool(row["isins"]))


def also(rows, raw, tables):
    notes = {**news.notes(raw), **exchange.notes(raw, tables)}
    master = {"master": tables.get("master", [])}
    fetched = sum(1 for r in news.reports(raw, master))
    stories = [r for r in rows if not r["filing_kind"]]
    notes["haiku"] = f"{fetched} stories fetched, {len(stories)} after merging duplicates, {sum(1 for r in stories if for_haiku(r))} sent to Haiku"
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
        if r["source_kind"] not in SOURCE_KINDS or r["region"] not in REGIONS or (r["filing_kind"] and r["source_kind"] != "filing"):
            return f"event {r['id']} has source kind {r['source_kind']!r} and region {r['region']!r}"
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


FILINGS_SHOWN = 10  # a stock's own announcements on its pane


def filings_of(rows: list[dict], symbols: dict[str, str]) -> dict[str, dict]:
    """{symbol: the `stock.filings` body}: each stock's newest exchange filings (`symbols` places an ISIN), newest first, at most `FILINGS_SHOWN`."""
    mine: dict[str, list[dict]] = {}
    for r in rows:
        f = _filing(r) if r["filing_kind"] and set(r["sources"].split(merge.SEP)) & set(SOURCES_SHOWN) else None
        if f and f["isin"] in symbols:
            mine.setdefault(symbols[f["isin"]], []).append(f)
    out = {}
    for symbol, fs in mine.items():
        newest = sorted(fs, key=lambda f: (f["disclosed_at"], f["id"]), reverse=True)[:FILINGS_SHOWN]
        out[symbol] = {"as_of": newest[0]["disclosed_at"][:10], "symbol": symbol,
                       "filings": [{"id": f["id"], "kind": f["kind"], "headline": f["headline"], "url": f["url"], "disclosed_at": f["disclosed_at"], "source": f["source"]} for f in newest]}
    return out


def _stock_filings(model) -> dict[str, dict]:
    symbols = {r["isin"]: r["nse_symbol"] for r in model.rows("master", ["isin", "nse_symbol", "kind"]) if r["nse_symbol"] and r["kind"] in ("stock", "etf")}
    return filings_of(model.rows("events", ["id", "isins", "title", "url", "summary", "sources", "filing_kind", "published_at"]), symbols)


SECTIONS = (Section("events", "events", lambda rows, model: build_section(rows)), Section("today", "events", lambda rows, model: build_section(rows)),
            Section("stock", "filings", _stock_filings, stock=True))
