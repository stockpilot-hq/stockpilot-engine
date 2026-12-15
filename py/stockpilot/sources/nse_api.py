"""The NSE JSON API adapter (ADR 0030): the website's `/api` answers the events, corporate-actions and feeds Jobs read (corporate announcements,
corporate actions, the FII and DII flows). It owns the request policy every NSE JSON call shares (the headers a browser sends, one request every 1.1 s,
a cookie or error page refused), the addresses, the days an announcement file covers (today's is still filling), the field names of each answer and the
free-text reading of an action's subject (misspelt dividend amounts, split and bonus wordings), and answers typed rows or `Absent`, `Refused(reason)`
or `Changed(what)`.

Two ways in, as for the other adapters: `NseApi` reads through the outbound call (a `Client`), and the module's `*_items`, `*_rows`, `POLICY` and
`HALT_POLICY` serve a Job on the platform, whose runner fetches the files into the raw layer and parses what it kept. The results, shareholding and
surveillance Jobs still ask their own addresses but take their policy from here."""
from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone

from stockpilot.platform.client import (
    BROWSER_AGENT,
    Client,
    Missing,
    Transport,
    replay_transport,
)
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Item, Policy, Window
from stockpilot.sources.outcome import Absent, Changed, Refused, guarded

SOURCE = "nse_api"
HOST = "https://www.nseindia.in"
BROWSER = {"User-Agent": BROWSER_AGENT, "Accept": "application/json, text/plain, */*", "Referer": HOST + "/"}
IST = timezone(timedelta(hours=5, minutes=30))


def not_json(res) -> str | None:
    """The reason a 200 answer is a cookie or error page where JSON belongs, else None."""
    return "not JSON (a cookie or error page)" if res.body[:1] not in (b"[", b"{") else None


POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER, reject=not_json)
HALT_POLICY = replace(POLICY, halt=(429,))  # a sweep that gets a 429 stops and keeps what arrived

ANNOUNCEMENTS = HOST + "/api/corporate-announcements?index=equities&from_date={d}&to_date={d}"
ACTIONS = HOST + "/api/corporates-corporateActions?index=equities&from_date={start}&to_date={end}"
FLOWS_URL = HOST + "/api/fiidiiTradeReact"
ANNOUNCEMENT_DAYS = 28  # the section shows 3 days and an older filing is not worth the 1.1 s a day
FILLS_TODAY = True  # a day's announcements keep arriving all day: today's file is asked again on the next run
ACTIONS_FIRST_DAY = "1996-01-01"  # NSE's lists reach back to its first years
LOOK_AHEAD_DAYS = 90  # a normal day's actions window reaches this far past its end, so an ex-date is known the day NSE lists it
ANNOUNCED = "%d-%b-%Y %H:%M:%S"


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
