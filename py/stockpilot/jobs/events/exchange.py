"""The exchange adapter: what a company filed that matters (X9 NSE `corporate-announcements`, B2 BSE `announcements.xml` RSS)
-> reports for the merge step, tagged `nse` or `bse` (ISIN, headline, summary, the filing's link, disclosure time).

Every filing is kept raw; `ALLOWED_SUBJECTS` decides which become reports (results outcome, board meeting outcome, orders,
management change, analyst meet, dividend, buy-back), and the subject's kind is the report's `filing_kind`. Credit ratings are not events (v3.4).
A BSE row names its company by scrip code only; the master list maps it to the ISIN, and a scrip it does not know is counted, not guessed."""
import json
import re
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape

from stockpilot.platform.job import Item, Policy, Source, Window

from .merge import key_of

NSE_API = "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date={d}&to_date={d}"
BSE_FEED = "https://www.bseindia.com/data/xml/announcements.xml"
IST = timezone(timedelta(hours=5, minutes=30))
NSE_DAYS = 28
SUMMARY_CHARS = 280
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
SOURCES = [Source("x9", nse_urls, NSE_POLICY, fills_today=True), Source("b2", [BSE_FEED], BSE_POLICY)]

BSE_TITLE = re.compile(r"^(?P<company>.+?)\s+-\s+(?P<code>\d{5,6})\s+-\s+(?P<subject>.+)$", re.DOTALL)


def _text(s: str | None) -> str:
    s = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
    return s if len(s) <= SUMMARY_CHARS else s[: SUMMARY_CHARS - 1].rstrip() + "…"


def _report(source: str, key: str, isin: str, kind: str, headline: str, summary: str, url: str, at: str) -> dict:
    return {"title": headline, "url": url, "text_ref": url, "source": source, "published_at": at, "isins": isin,
            "thumbnail": "", "summary": summary, "filing_kind": kind, "key": key_of(source, key), "source_kind": "filing", "region": "india"}


def _nse(files):
    seen, out = 0, []
    for f in files:
        for x in json.loads(f.body):
            seen += 1
            kind = kind_of(x.get("desc"))
            if not kind or not x.get("sm_isin"):
                continue
            at = datetime.strptime(x["an_dt"], "%d-%b-%Y %H:%M:%S").replace(tzinfo=IST).isoformat()
            out.append(_report("nse", str(x["seq_id"]), x["sm_isin"], kind, f"{x['sm_name'].strip()}: {x['desc'].strip()}", _text(x.get("attchmntText")), x.get("attchmntFile") or "", at))
    return out, seen


def _bse(files, isin_of_code):
    seen = unmapped = 0
    out = {}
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
            link = (item.findtext("link") or "").strip()
            at = parsedate_to_datetime(item.findtext("pubDate")).astimezone(IST).isoformat()
            key = (m["code"], link or at)
            out[key] = _report("bse", f"{key[0]}:{key[1]}", isin, kind, f"{m['company'].strip()}: {m['subject'].strip()}", _text(item.findtext("description")), link, at)
    return list(out.values()), seen, unmapped


def _scan(raw, tables):
    isin_of_code = {r["bse_code"]: r["isin"] for r in tables.get("master", []) if r.get("bse_code")}
    nse, nse_seen = _nse(raw.get("x9", []))
    bse, bse_seen, unmapped = _bse(raw.get("b2", []), isin_of_code)
    stats = {"nse": f"{nse_seen} filings, {len(nse)} kept", "bse": f"{bse_seen} filings, {len(bse)} kept", "bse_scrip_not_in_master": unmapped}
    return nse + bse, stats


def reports(raw, tables) -> list[dict]:
    return _scan(raw, tables)[0]


def notes(raw, tables) -> dict:
    return _scan(raw, tables)[1]
