"""The merge step (ADR 0024, 0025): reports of what happened, from every source adapter, become events, one row per happening.

A report is what one source says: `title`, `url`, `text_ref` (a pointer to the full text, "" when the source gives none),
`source`, `published_at`, `isins` (the stocks it concerns, "|" between), and what the adapter adds (`thumbnail`, `summary`,
`filing_kind`, `key`), `source_kind` (filing, wire or blog; an event takes the best of its reports) and `region` (india, or world; Indian when any report is). Reports of one happening, within 48 hours and sharing most of their title words, are one event that lists
its sources, whoever told it. An event keeps the best report's link and picture (a publisher's own link with a picture first),
the first report's time and the first report's id. Reports that name different stocks are different events, however alike their titles.
A report's `key` names the document it came from, and a document already in an event is never added twice, so a source that lists
the same story again changes nothing. A filing (`filing_kind`) is one document an exchange published: another filing with the same words
from the same exchange is another event (three outcomes filed together), and only the other exchange's copy joins it.
Pure: rows in, rows out; the platform stamps `known_from` when the table appends."""
import hashlib
import re
from bisect import bisect_left, insort
from datetime import datetime, timedelta

SEP = "|"
KIND_WEIGHT = {"blog": 1, "wire": 2, "filing": 3}  # v2's source weights: an event takes the best kind among its sources
SAME_EVENT = 0.6  # share of title words two reports must have in common
SAME_EVENT_HOURS = 48
GOOGLE_HOST = "news.google.com"  # a link that only redirects to the publisher's own page
STOP_WORDS = frozenset({"the", "a", "an", "of", "in", "on", "to", "for", "and", "at", "by", "with", "as", "is", "its", "ltd", "limited"})


def words(title: str) -> frozenset:
    return frozenset(w for w in re.findall(r"[a-z0-9]+", title.lower()) if w not in STOP_WORDS)


def _same(a: frozenset, b: frozenset) -> bool:
    return len(a & b) / max(1, len(a | b)) >= SAME_EVENT


def _stocks(row: dict) -> frozenset:
    return frozenset(filter(None, row["isins"].split(SEP)))


def _keys(row: dict) -> frozenset:
    return frozenset(filter(None, row["keys"].split(SEP)))


def _compatible(a: frozenset, b: frozenset) -> bool:
    """Reports that name different stocks are different events, however alike their titles ("A Share Price Highlights", "B Share Price Highlights")."""
    return a <= b or b <= a


def key_of(source: str, ident: str) -> str:
    """The key of a document a source lists, from its address or its own id."""
    return hashlib.sha1(f"{source}|{ident}".encode()).hexdigest()[:12]


def _other_source(report: dict, event: dict) -> bool:
    """A filing joins only an event that holds no filing of its own exchange."""
    return not report["filing_kind"] or report["source"] not in event["sources"].split(SEP)


def _at(row: dict) -> datetime:
    return datetime.fromisoformat(row["published_at"])


def _best(a: dict, b: dict) -> dict:
    """The report to lead an event: its own publisher's link with a picture, then any picture, then its own publisher's link."""
    own = lambda r: GOOGLE_HOST not in r["url"]
    rank = lambda r: (own(r) and bool(r["thumbnail"]), bool(r["thumbnail"]), own(r))
    return b if rank(b) > rank(a) else a


def event_id(report: dict) -> str:
    """Fixed when the event is first seen, from its words, stocks, day and document, so the same words on another day are another event."""
    key = SEP.join((" ".join(sorted(words(report["title"]))), report["isins"], report["published_at"][:10], report["key"]))
    return hashlib.sha1(key.encode()).hexdigest()[:16]


def _event(report: dict) -> dict:
    return {**report, "id": event_id(report), "type": ""}


def _join(event: dict, report: dict) -> dict:
    """One more report of the same happening: its source is listed, the better report leads, the first time stays."""
    lead = _best(event, report)
    sources = sorted({*event["sources"].split(SEP), *report["sources"].split(SEP)})
    isins = sorted(_stocks(event) | _stocks(report))
    keys = sorted(_keys(event) | _keys(report))
    first = min(_at(event), _at(report))
    kind = max(event["source_kind"], report["source_kind"], key=KIND_WEIGHT.__getitem__)
    region = "india" if "india" in (event["region"], report["region"]) else "world"
    return {**lead, "source_kind": kind, "region": region, "id": event["id"], "type": event["type"], "sources": SEP.join(sources), "isins": SEP.join(isins), "keys": SEP.join(keys),
            "published_at": first.isoformat(timespec="seconds")}


def merge(known: list[dict], fresh: list[dict]) -> list[dict]:
    """The events after adding `fresh` reports to the `known` events: a report joins the event whose title it mostly repeats within 48 hours."""
    events = [{**r} for r in known]
    bag = [words(r["title"]) for r in events]
    named = [_stocks(r) for r in events]
    by_time = sorted((_at(r), i) for i, r in enumerate(events))  # (time, index): the events a report can join are a slice of it
    seen = {k for r in events for k in _keys(r)}
    window = timedelta(hours=SAME_EVENT_HOURS)
    for rep in sorted(fresh, key=lambda r: (_at(r), r["source"], r["url"])):
        if rep["key"] in seen:
            continue
        seen.add(rep["key"])
        rep = {**rep, "sources": rep["source"], "keys": rep["key"]}
        w, n, t = words(rep["title"]), _stocks(rep), _at(rep)
        near = by_time[bisect_left(by_time, (t - window,)):bisect_left(by_time, (t + window,))]
        at = next((i for _, i in near if _same(w, bag[i]) and _compatible(n, named[i]) and _other_source(rep, events[i])), None)
        if at is None:
            at = len(events)
            events.append(_event(rep))
            bag.append(w)
            named.append(n)
            insort(by_time, (t, at))
            continue
        events[at] = _join(events[at], rep)
        named[at] = _stocks(events[at])
    return sorted(events, key=lambda r: (_at(r), r["id"]))
