"""announcements: what a company filed that matters (X9 NSE `corporate-announcements`, B2 BSE `announcements.xml` RSS)
-> model table `events` (ISIN, source nse|bse, kind, headline, summary, filing link, disclosure time, confidence 1.0), and the
`events` payload that Today's Events section reads: the last 3 days, newest first, at most 300 rows.

A Job on the platform (ADR 0018). Every filing is kept raw; `ALLOWED_SUBJECTS` decides which become events (results outcome,
board meeting outcome, orders, management change, analyst meet, dividend, buy-back). Credit ratings are not events (v3.4).
A BSE row names its company by scrip code only; the master list maps it to the ISIN, and a scrip it does not know is counted, not guessed.
The `news` rows of the `events` table (source `news`) are another Job's (#338)."""
import json
import re
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape

from stockpilot.platform.job import Extra, Item, Output, Policy, Section, Source, Window

NSE_API = "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date={d}&to_date={d}"
BSE_FEED = "https://www.bseindia.com/data/xml/announcements.xml"
IST = timezone(timedelta(hours=5, minutes=30))
AFTER = ("master",)  # the BSE scrip code -> ISIN map is the master list
READS = ("master",)
NSE_DAYS = 28
WINDOW_DAYS = 3  # the Events section holds the newest filing day and the two before it
MAX_EVENTS = 300
SUMMARY_CHARS = 280
SOURCES_SHOWN = ("nse", "bse")
BROWSER = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
           "Accept": "application/json, text/plain, */*", "Referer": "https://www.nseindia.in/"}
NSE_POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER,
                    reject=lambda r: "not JSON (a cookie or error page)" if r.body[:1] not in (b"[", b"{") else None)
BSE_POLICY = Policy(min_interval=1.0, retries=3, backoff=2.0, breaker=5,
                    reject=lambda r: "not an RSS feed" if b"<rss" not in r.body[:2000].lower() else None)

# The subjects kept as events: the first pattern that matches a filing's subject (NSE `desc`, or the last part of a BSE title) names its kind.
ALLOWED_SUBJECTS: tuple[tuple[str, re.Pattern], ...] = tuple((kind, re.compile(p, re.IGNORECASE)) for kind, p in (
    ("results", r"financial results?"),
    ("board_meeting", r"outcome of board meeting|board meeting outcome"),
    ("orders", r"bagging|receiving of orders?|award of (order|contract)"),
    ("management", r"change in (management|directors|key managerial)"),
    ("analyst_meet", r"analyst.{0,20}meet"),
    ("dividend", r"dividend"),
    ("buy_back", r"buy[- ]?back"),
))


def kind_of(subject: str) -> str | None:
    return next((k for k, p in ALLOWED_SUBJECTS if p.search(subject or "")), None)


def nse_urls(window: Window):
    """One file per day, paced at 1.1 s: only the window's last NSE_DAYS days, as the section shows 3 and an older filing is not worth the wait."""
    for day in window.days()[-NSE_DAYS:]:
        yield Item(NSE_API.format(d=date.fromisoformat(day).strftime("%d-%m-%Y")), day)


# The BSE feed holds only recent days: one fetch a run, kept raw under the run's day.
SOURCES = [Source("x9", nse_urls, NSE_POLICY), Source("b2", [BSE_FEED], BSE_POLICY)]

COLUMNS = {"id": "string", "isin": "string", "source": "string", "kind": "string", "headline": "string", "summary": "string",
           "url": "string", "disclosed_at": "string", "confidence": "float64"}
ISIN = re.compile(r"IN[A-Z0-9]{10}")
BSE_TITLE = re.compile(r"^(?P<company>.+?)\s+-\s+(?P<code>\d{5,6})\s+-\s+(?P<subject>.+)$", re.DOTALL)


def _text(s: str | None) -> str:
    s = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
    return s if len(s) <= SUMMARY_CHARS else s[: SUMMARY_CHARS - 1].rstrip() + "…"


def _nse_rows(files):
    seen = kept = 0
    rows = []
    for f in files:
        for x in json.loads(f.body):
            seen += 1
            kind = kind_of(x.get("desc"))
            if not kind or not x.get("sm_isin"):
                continue
            kept += 1
            at = datetime.strptime(x["an_dt"], "%d-%b-%Y %H:%M:%S").replace(tzinfo=IST).isoformat()
            rows.append({"id": f"nse-{x['seq_id']}", "isin": x["sm_isin"], "source": "nse", "kind": kind,
                         "headline": f"{x['sm_name'].strip()}: {x['desc'].strip()}", "summary": _text(x.get("attchmntText")),
                         "url": x.get("attchmntFile") or "", "disclosed_at": at, "confidence": 1.0})
    return rows, seen, kept


def _bse_rows(files, isin_of_code):
    seen = kept = unmapped = 0
    rows = {}
    for f in files:
        for item in ET.fromstring(f.body).iter("item"):
            seen += 1
            m = BSE_TITLE.match((item.findtext("title") or "").strip())
            kind = kind_of(m["subject"]) if m else None
            if not kind:
                continue
            isin = isin_of_code.get(m["code"])
            if not isin:
                unmapped += 1
                continue
            kept += 1
            link = (item.findtext("link") or "").strip()
            at = parsedate_to_datetime(item.findtext("pubDate")).astimezone(IST).isoformat()
            key = f"bse-{link.rsplit('/', 1)[-1].removesuffix('.pdf') or m['code'] + at}"
            rows[key] = {"id": key, "isin": isin, "source": "bse", "kind": kind,
                         "headline": f"{m['company'].strip()}: {m['subject'].strip()}", "summary": _text(item.findtext("description")),
                         "url": link, "disclosed_at": at, "confidence": 1.0}
    return list(rows.values()), seen, kept, unmapped


def _scan(raw, tables):
    isin_of_code = {r["bse_code"]: r["isin"] for r in tables.get("master", []) if r.get("bse_code")}
    nse, nse_seen, nse_kept = _nse_rows(raw.get("x9", []))
    bse, bse_seen, bse_kept, unmapped = _bse_rows(raw.get("b2", []), isin_of_code)
    stats = {"nse": f"{nse_seen} filings, {nse_kept} kept", "bse": f"{bse_seen} filings, {bse_kept} kept", "bse_scrip_not_in_master": unmapped}
    return nse + bse, stats


def transform(raw, tables):
    return _scan(raw, tables)[0]


def also(rows, raw, tables):
    known = {r["isin"] for r in tables.get("master", [])}
    stats = _scan(raw, tables)[1]
    stats["isin_not_in_master"] = len({r["isin"] for r in rows} - known)
    return Extra(notes=stats)


def _valid(rows, raw):
    bad = [r for r in rows if not ISIN.fullmatch(r["isin"] or "") or not r["headline"]]
    if bad:
        return f"{len(bad)} events have no valid isin or no headline, first {bad[0]['id']} (isin: {bad[0]['isin']!r})"
    for r in rows:
        try:
            datetime.fromisoformat(r["disclosed_at"])
        except ValueError:
            return f"event {r['id']} has an unreadable disclosed_at {r['disclosed_at']!r}"
    return None


OUTPUT = Output(table="events", key=("id",), columns=COLUMNS, invariants=(_valid,))

SHOWN = ("id", "isin", "source", "kind", "headline", "summary", "url", "disclosed_at")


def build_section(rows: list[dict]) -> dict:
    """The `events.events` section: the newest filing day and the two before it, newest first, at most 300, and which
    sources gave nothing in that window (all of them when there is no data)."""
    mine = [r for r in rows if r["source"] in SOURCES_SHOWN]
    days = sorted({r["disclosed_at"][:10] for r in mine})
    if not days:
        return {"as_of": None, "since": None, "missing_sources": list(SOURCES_SHOWN), "events": []}
    as_of = days[-1]
    since = (date.fromisoformat(as_of) - timedelta(days=WINDOW_DAYS - 1)).isoformat()
    inside = sorted((r for r in mine if r["disclosed_at"][:10] >= since), key=lambda r: (r["disclosed_at"], r["id"]), reverse=True)[:MAX_EVENTS]
    return {"as_of": as_of, "since": since, "missing_sources": [s for s in SOURCES_SHOWN if not any(r["source"] == s for r in inside)],
            "events": [{k: r[k] for k in SHOWN} for r in inside]}


SECTIONS = (Section("events", "events", lambda rows, model: build_section(rows)), Section("today", "events", lambda rows, model: build_section(rows)))
