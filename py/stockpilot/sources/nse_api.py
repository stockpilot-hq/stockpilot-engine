"""The NSE JSON API adapter (ADR 0030): the website's `/api` answers the events, corporate-actions, feeds, results, shareholding and surveillance Jobs
read (corporate announcements, corporate actions, the FII and DII flows, the two results indexes, shareholding filings, the ASM and GSM lists). It owns the request policy every NSE JSON call shares (the headers a browser sends, one request every 1.1 s,
a cookie or error page refused), the addresses, the days an announcement file covers (today's is still filling), the field names of each answer and the
free-text reading of an action's subject (misspelt dividend amounts, split and bonus wordings), and answers typed rows or `Absent`, `Refused(reason)`
or `Changed(what)`.

Two ways in, as for the other adapters: `NseApi` reads through the outbound call (a `Client`), and the module's `*_items`, `*_rows`, `result_filings`,
`POLICY`, `HALT_POLICY` and `FILE_POLICY` serve a Job on the platform, whose runner fetches the files into the raw layer and parses what it kept.
No Job names a host, a cutover date, a field of an answer or a policy of its own."""
from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

from stockpilot.platform.client import (
    BROWSER_AGENT,
    Client,
    Missing,
    Transport,
    replay_transport,
)
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Item, Policy, Window
from stockpilot.sources.filing_pick import pick_xbrl
from stockpilot.sources.outcome import Absent, Changed, Refused, guarded

SOURCE = "nse_api"
HOST = "https://www.nseindia.in"
BROWSER = {"User-Agent": BROWSER_AGENT, "Accept": "application/json, text/plain, */*", "Referer": HOST + "/"}
IST = timezone(timedelta(hours=5, minutes=30))


def not_json(res) -> str | None:
    """The reason a 200 answer is a cookie or error page where JSON belongs, else None."""
    return "not JSON (a cookie or error page)" if res.body[:1] not in (b"[", b"{") else None


POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER, reject=not_json, system="nse_api")
HALT_POLICY = replace(POLICY, halt=(429,))  # a sweep that gets a 429 stops and keeps what arrived

ANNOUNCEMENTS = HOST + "/api/corporate-announcements?index=equities&from_date={d}&to_date={d}"
ACTIONS = HOST + "/api/corporates-corporateActions?index=equities&from_date={start}&to_date={end}"
FLOWS_URL = HOST + "/api/fiidiiTradeReact"
ANNOUNCEMENT_DAYS = 28  # the section shows 3 days and an older filing is not worth the 1.1 s a day
FILLS_TODAY = True  # a day's announcements keep arriving all day: today's file is asked again on the next run
ACTIONS_FIRST_DAY = "1996-01-01"  # NSE's lists reach back to its first years
LOOK_AHEAD_DAYS = 90  # a normal day's actions window reaches this far past its end, so an ex-date is known the day NSE lists it
ANNOUNCED = "%d-%b-%Y %H:%M:%S"

OLD_INDEX = HOST + "/api/corporates-financial-results?index=equities&period=Quarterly&from_date={start}&to_date={end}"  # the whole market, filed in the range
INTEGRATED_INDEX = HOST + "/api/integrated-filing-results?index=equities&from_date={start}&to_date={end}&period_ended=all"  # the whole market, filed in the range, 20 rows a page
HOLDINGS = HOST + "/api/corporate-share-holdings-master?index=equities&from_date={start}&to_date={end}"
ASM_URL = HOST + "/api/reportASM"
GSM_URL = HOST + "/api/reportGSM"
RESULTS_FIRST_DAY = "2012-01-01"  # XBRL results begin in 2012
RESULTS_HISTORY_DAYS = 2250  # how far back from a run's end quarters are read: 20 quarter ends of valuation history, each over four quarters of EPS, and the year-ago quarter of the oldest
OLD_INDEX_LAST_DAY = "2024-12-31"  # the old index stops at the December 2024 quarter; the integrated filing carries on from 2025
INTEGRATED_FIRST_DAY = "2025-01-01"  # the integrated filing carries on from the old index's end
INTEGRATED_WINDOW_DAYS = 7  # one call (and its pages) a week of filings, so a run that stops between weeks keeps the weeks it read
INTEGRATED_MAX_PAGES = 1000  # a sanity bound on a window's pages (20,000 rows), not a reach: a week of the whole market holds a few thousand rows
HOLDING_YEARS = 3  # windows of a year each: 8 quarters plus the lateness of filings and revisions
FILE_POLICY = Policy(min_interval=0.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER,
                     reject=lambda r: "not an XBRL file" if b"<" not in r.body[:200] else None, system="nse_api")  # the filings' XBRL files: NSE allows about 10 requests a second per runner


# addresses

def _dmy(d: date) -> str:
    return d.strftime("%d-%m-%Y")


def announcements_url(d: date) -> str:
    return ANNOUNCEMENTS.format(d=_dmy(d))


def actions_url(start: date, end: date) -> str:
    return ACTIONS.format(start=_dmy(start), end=_dmy(end))


def announcement_items(window: Window):
    """One file a day, paced at 1.1 s: only the window's last `ANNOUNCEMENT_DAYS` days."""
    for day in window.days()[-ANNOUNCEMENT_DAYS:]:
        yield Item(announcements_url(date.fromisoformat(day)), day)


def action_items(window: Window):
    """One call a calendar year from the window's start; the last reaches `LOOK_AHEAD_DAYS` past the window's end."""
    start, last = date.fromisoformat(window.start), date.fromisoformat(window.end)
    final = last + timedelta(days=LOOK_AHEAD_DAYS)
    while start <= final:
        year_end = date(start.year, 12, 31)
        end = final if last <= year_end else year_end
        yield Item(actions_url(start, end), min(end, last).isoformat())
        start = end + timedelta(days=1)


# parsing: a file's bytes in, rows or Changed out

def _json_list(what: str, body: bytes) -> list | Changed:
    try:
        got = json.loads(body)
    except ValueError as e:
        return Changed(f"{what}: not JSON ({e})")
    got = [] if got is None else got
    return got if isinstance(got, list) and all(isinstance(x, dict) for x in got) else Changed(f"{what}: not a list of records")


def announcement_rows(body: bytes) -> list[dict] | Changed:
    """A day's filings, every one (the Job decides which matter): `seq_id`, `isin` ('' when none), `name`, `subject` (NSE's `desc`), `at` (IST), `text`, `link`."""
    def read():
        out = []
        for x in rows:
            out.append({"seq_id": str(x["seq_id"]), "isin": (x.get("sm_isin") or "").strip(), "name": (x.get("sm_name") or "").strip(), "subject": (x.get("desc") or "").strip(),
                        "at": datetime.strptime(x["an_dt"], ANNOUNCED).replace(tzinfo=IST), "text": x.get("attchmntText") or "", "link": x.get("attchmntFile") or ""})
        return out

    rows = _json_list("NSE announcements", body)
    return rows if isinstance(rows, Changed) else guarded("NSE announcements", read)


_RS = re.compile(r"\b(?:rs|re)(?![a-z])\.?\s*-?\s*(\d+(?:\.\d+)?)", re.IGNORECASE)  # NSE writes "Rs 5", "Re. 1" and "Rs. - 2.80"
_BONUS = re.compile(r"bonus\s+(\d+)\s*:\s*(\d+)", re.IGNORECASE)
_SPLIT = re.compile(r"\b(?:rs|re)(?![a-z])\.?\s*(\d+(?:\.\d+)?)\D*?\bto\s+(?:rs|re)(?![a-z])\.?\s*(\d+(?:\.\d+)?)", re.IGNORECASE)  # "From Rs 10 To Re 1", "Fv Split Rs.10/- To Rs.2"


def _bonus_factor(s: str) -> float | None:
    m = _BONUS.search(s)
    return (int(m[1]) + int(m[2])) / int(m[2]) if m and int(m[2]) else None


def read_subject(subject: str | None) -> tuple[str, float | None, float | None]:
    """(kind, cash per share, share factor) from the exchange's subject text. `share_factor` is how many shares one becomes (bonus 1:1 gives 2, split Rs 10 to Rs 2 gives 5)."""
    s = re.sub(r"\.{2,}", ".", subject or "")  # the exchange types "Re 0..30" and "Rs 62..50"
    if re.search(r"spl(?:i)?t|sub-?division", s, re.IGNORECASE) and (m := _SPLIT.search(s)) and float(m[2]):
        bonus = _bonus_factor(s) or 1.0  # "Bonus 1:1/Face Value Split From Rs 10 To Re 1": both happen on the one ex-date
        return "split", None, round(float(m[1]) / float(m[2]) * bonus, 6)  # before the dividend branch: "Interim Div - Rs 6/- + Face Value Split From Rs 10 To Re 1" is a split
    if _BONUS.search(s) and _bonus_factor(s):
        return "bonus", None, _bonus_factor(s)  # "Bonus 1:1/Dividend- Rs 7": the share count moves the price, the cash is a lesser thing on the same day
    if re.search(r"dividend", s, re.IGNORECASE):
        return "dividend", round(sum(float(a) for a in _RS.findall(s)), 4) or None, None
    if re.search(r"spl(?:i)?t|sub-?division", s, re.IGNORECASE):
        return "split", None, None  # no face values in the subject: a split whose ratio the exchange did not write
    if re.search(r"buy\s*back", s, re.IGNORECASE):
        return "buyback", None, None
    if re.search(r"rights", s, re.IGNORECASE):
        return "rights", None, None
    if re.search(r"demerger", s, re.IGNORECASE):
        return "demerger", None, None
    return "other", None, None


def _day(text) -> str | None:
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime((text or "").strip().title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _face_value(text) -> float | None:
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def action_rows(body: bytes) -> list[dict] | Changed:
    """The actions an answer lists: `symbol`, `isin` ('' when none), `ex_date`, `record_date`, `kind`, `subject`, `amount`, `share_factor`, `face_value`.
    A record with no ex-date or no symbol (a meeting, a notice) is not an action and is left out."""
    def read():
        out = []
        for r in rows:
            ex = _day(r.get("exDate"))
            if not ex or not r.get("symbol"):
                continue
            kind, amount, factor = read_subject(r.get("subject", ""))
            out.append({"symbol": r["symbol"], "isin": (r.get("isin") or "").strip(), "ex_date": ex, "record_date": _day(r.get("recDate")), "kind": kind,
                        "subject": r["subject"], "amount": amount, "share_factor": factor, "face_value": _face_value(r.get("faceVal"))})
        return out

    rows = _json_list("NSE actions", body)
    return rows if isinstance(rows, Changed) else guarded("NSE actions", read)


class FlowRows(list):
    """The FII and DII cash-flow rows as NSE sent them, and `day` they are for (YYYY-MM-DD)."""

    day = ""


def flow_rows(body: bytes) -> FlowRows | Absent | Changed:
    """The flows answer: its rows and their trading day. An empty list is `Absent` (nothing yet); anything else that is not rows with a dated first row is `Changed`."""
    rows = _json_list("NSE flows", body)
    if isinstance(rows, Changed):
        return rows
    if not rows:
        return Absent("no flows in the answer")
    try:
        day = datetime.strptime(rows[0]["date"], "%d-%b-%Y").strftime("%Y-%m-%d")
    except (KeyError, TypeError, ValueError):
        return Changed("NSE flows: the first row has no readable date")
    out = FlowRows(rows)
    out.day = day
    return out


# the results indexes: the old one (until Dec 2024) and the integrated filing (from 2025)

def result_items(window: Window):
    """One call a month of the old index, from `RESULTS_HISTORY_DAYS` before the run's end to the day the index stops, whatever the window's start: the
    index is final, so once the pass completes the watermark passes `OLD_INDEX_LAST_DAY` and no later run asks it again."""
    end = date.fromisoformat(window.end)
    last = min(end, date.fromisoformat(OLD_INDEX_LAST_DAY))
    day = max(date.fromisoformat(RESULTS_FIRST_DAY), end - timedelta(days=RESULTS_HISTORY_DAYS))
    while day <= last:
        month_end = min(last, (day.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1))
        yield Item(OLD_INDEX.format(start=_dmy(day), end=_dmy(month_end)), month_end.isoformat())
        day = month_end + timedelta(days=1)


def filing_items(window: Window):
    """One integrated-filing call a week of the whole market, from `INTEGRATED_FIRST_DAY` or the window's start to its end. A steady-state day's
    window is the day or two since the last complete run: one call, plus the pages its answer says follow."""
    day = max(date.fromisoformat(INTEGRATED_FIRST_DAY), date.fromisoformat(window.start))
    end = date.fromisoformat(window.end)
    while day <= end:
        last = min(end, day + timedelta(days=INTEGRATED_WINDOW_DAYS - 1))
        yield Item(INTEGRATED_INDEX.format(start=_dmy(day), end=_dmy(last)), last.isoformat())
        day = last + timedelta(days=1)


def _more_pages(url: str, body: bytes):
    """The addresses of page 2 onward of an integrated-filing answer that says it holds more rows than the page shows."""
    try:
        doc = json.loads(body)
    except ValueError:
        return
    if not isinstance(doc, dict) or not isinstance(doc.get("data"), list):
        return
    total, size = int(doc.get("totalCount") or 0), len(doc["data"])
    page = 1
    while size and total > page * size and page < INTEGRATED_MAX_PAGES:
        page += 1
        yield f"{url}&page={page}"


def filing_page_items(fetched, window: Window, source: str = "if"):
    """Page 2 onward of every integrated-filing answer the run fetched under `source`."""
    for raw in fetched.get(source, []):
        for url in _more_pages(raw.url, raw.body):
            yield Item(url, window.end)


def _answer_rows(what: str, body: bytes) -> list[dict] | Changed:
    """The records of an index answer: a bare list (the old index) or `{"data": [...]}` (the integrated filing); null is none."""
    try:
        doc = json.loads(body)
    except ValueError as e:
        return Changed(f"{what}: not JSON ({e})")
    rows = doc.get("data") if isinstance(doc, dict) else doc
    rows = [] if rows is None and doc is None else rows
    return rows if isinstance(rows, list) and all(isinstance(x, dict) for x in rows) else Changed(f"{what}: not a list of records")


# per index: the field of a quarter's end, the field of the filing's time, the filing type that holds results
RESULT_INDEXES = {"old": ("toDate", "broadCastDate", ""), "integrated": ("qe_Date", "creation_Date", "Financ")}


def _period(text) -> str | None:
    try:
        return datetime.strptime(text.strip().title(), "%d-%b-%Y").date().isoformat()
    except (ValueError, AttributeError):
        return None


def _filed(text) -> str | None:
    for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
        try:
            return datetime.strptime((text or "").strip().title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


def result_filings(index: str, bodies: list[bytes]) -> list[dict] | Changed:
    """The one filing to read per stock and quarter from the answers of one index (`old` or `integrated`, every page and month together): the
    consolidated one, else the newest. Each is `symbol`, `period_end`, `filed_on` (None when unread), `xbrl` (the file's address), `basis`
    (consolidated or standalone), `version` and `audited`. A filing with no file or no readable quarter is left out."""
    period, created, kind = RESULT_INDEXES[index]
    by_symbol: dict[str, list[dict]] = {}
    for body in bodies:
        rows = _answer_rows(f"NSE {index} results index", body)
        if isinstance(rows, Changed):
            return rows
        for r in rows:
            if r.get("symbol"):
                by_symbol.setdefault(r["symbol"], []).append(r)
    out = []
    for symbol in sorted(by_symbol):
        for r in pick_xbrl(by_symbol[symbol], kind, None, period, created):
            if end := _period(r[period]):
                out.append({"symbol": symbol, "period_end": end, "filed_on": _filed(r.get(created)), "xbrl": r["xbrl"],
                            "basis": "consolidated" if str(r.get("consolidated") or "").lower().startswith("consolidated") else "standalone",
                            "version": r.get("type_Sub") or "", "audited": r.get("audited") or ""})
    return out


# shareholding

def holding_items(window: Window):
    """`HOLDING_YEARS` windows of a year ending on the run's day: the feed is asked by the day a filing was submitted."""
    end = date.fromisoformat(window.end)
    for k in range(HOLDING_YEARS, 0, -1):
        to = end - timedelta(days=365 * (k - 1))
        yield Item(holdings_url(to - timedelta(days=364), to), window.end)


def holdings_url(start: date, end: date) -> str:
    return HOLDINGS.format(start=_dmy(start), end=_dmy(end))


def _pct(text) -> float | None:
    try:
        v = float(str(text).strip())
    except ValueError:
        return None
    return v if 0 <= v <= 100 else None


def _filing_day(text) -> date | None:
    got = _filed(str(text or ""))
    return date.fromisoformat(got) if got else None


def holding_rows(body: bytes) -> list[dict] | Changed:
    """The shareholding filings of an answer: `symbol` (upper case), `date` (the quarter's end), `promoter_pct`, `public_pct` (None when unread) and
    `filed_on` (None when the filing names no day). A filing with no readable quarter or a promoter share outside 0 to 100 is left out."""
    try:
        doc = json.loads(body)
    except ValueError as e:
        return Changed(f"NSE shareholding: not JSON ({e})")
    items = doc.get("data") if isinstance(doc, dict) else doc
    if items is None and doc is None:
        items = []
    if not isinstance(items, list):
        return Changed("NSE shareholding: not a list of filings")
    out = []
    for r in items:
        if not isinstance(r, dict) or not isinstance(r.get("symbol"), str):
            continue
        period, promoter = _filing_day(r.get("date") or r.get("recordDate")), _pct(r.get("pr_and_prgrp"))
        if period is None or promoter is None:
            continue
        out.append({"symbol": r["symbol"].strip().upper(), "date": period, "promoter_pct": promoter, "public_pct": _pct(r.get("public_val")),
                    "filed_on": _filing_day(r.get("submissionDate") or r.get("broadcastDate"))})
    return out


# the surveillance lists

STAGE_FIELDS = ("asmSurvIndicator", "gsmStage", "survIndicator", "stage")  # what the lists call the stage, ASM then GSM


def asm_items(window: Window):
    return [Item(ASM_URL, window.end)]


def gsm_items(window: Window):
    return [Item(GSM_URL, window.end)]


def surveillance_rows(body: bytes) -> list[tuple[str, str]] | Changed:
    """(symbol, stage) of every stock a list's answer names, in the order it names them; the stage is "" when the list gives none. Any object that
    names a `symbol` is a stock, so ASM's long-term and short-term blocks and GSM's flat list read alike."""
    try:
        doc = json.loads(body)
    except ValueError as e:
        return Changed(f"NSE surveillance list: not JSON ({e})")
    found: list[tuple[str, str]] = []

    def walk(node):
        if isinstance(node, dict):
            symbol = node.get("symbol")
            if isinstance(symbol, str) and symbol.strip():
                found.append((symbol.strip().upper(), next((str(node[f]).strip() for f in STAGE_FIELDS if node.get(f)), "")))
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(doc)
    return found


# the adapter over the outbound call

class NseApi:
    """Reads the NSE JSON API through one outbound call. Every read answers rows or `Absent`, `Refused(reason)`, `Changed(what)`; a recording missing
    from a replay still raises (`ReplayMiss`): the test is wrong, not the source."""

    def __init__(self, client: Client):
        self.client = client

    @classmethod
    def over(cls, transport: Transport, sleep: Callable[[float], None] = time.sleep, policy: Policy = POLICY) -> NseApi:
        return cls(Client(transport, policy, "r0", sleep=sleep, source="nse"))

    @classmethod
    def replaying(cls, folder) -> NseApi:
        """An adapter answered from the recordings under `folder`, with no pacing: a replayed run reaches no network."""
        return cls.over(replay_transport(folder), sleep=lambda _s: None)

    def _read(self, url: str, parse: Callable[[bytes], object]):
        try:
            res = self.client.get(url)
        except Missing as e:
            return Absent(str(e))
        except RefusedCall as e:
            return Refused(str(e))
        return parse(res.body)

    def announcements(self, d: date) -> list[dict] | Absent | Refused | Changed:
        return self._read(announcements_url(d), announcement_rows)

    def actions(self, start: date, end: date) -> list[dict] | Absent | Refused | Changed:
        return self._read(actions_url(start, end), action_rows)

    def flows(self) -> FlowRows | Absent | Refused | Changed:
        return self._read(FLOWS_URL, flow_rows)

    def quarterly_results(self, start: date, end: date) -> list[dict] | Absent | Refused | Changed:
        """The old results index for the whole market, filed in the range (`result_filings` rows)."""
        return self._read(OLD_INDEX.format(start=_dmy(start), end=_dmy(end)), lambda body: result_filings("old", [body]))

    def integrated_filings(self, start: date, end: date) -> list[dict] | Absent | Refused | Changed:
        """The integrated-filing results of the whole market filed in the range, every page the index says it holds (`result_filings` rows)."""
        url = INTEGRATED_INDEX.format(start=_dmy(start), end=_dmy(end))
        try:
            first = self.client.get(url)
            bodies = [first.body]
            for page in _more_pages(url, first.body):
                bodies.append(self.client.get(page).body)
        except Missing as e:
            return Absent(str(e))
        except RefusedCall as e:
            return Refused(str(e))
        return result_filings("integrated", bodies)

    def holdings(self, start: date, end: date) -> list[dict] | Absent | Refused | Changed:
        return self._read(holdings_url(start, end), holding_rows)

    def asm(self) -> list[tuple[str, str]] | Absent | Refused | Changed:
        return self._read(ASM_URL, surveillance_rows)

    def gsm(self) -> list[tuple[str, str]] | Absent | Refused | Changed:
        return self._read(GSM_URL, surveillance_rows)
