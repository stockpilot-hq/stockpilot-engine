"""Yahoo Finance's unofficial JSON API as one source adapter behind the source port (#436, #449): the cookie and crumb sign-in, the polite
policy the spike decided (docs/research/yahoo-from-github-runners.md: one call a second, stop at the first 429) and the host. The
quotes Job (every 15 minutes in market hours, `v7/finance/quote`) rides on it.

The adapter (ADR 0030) owns the host, the batching (20 symbols a call), the `.NS` suffix, the field names of an answer and which quotes are no quote
(no price, a zero price, no time). `Yahoo` reads through the outbound call, whose sign-in session renews once after a 401 and whose `halt` status
(429) stops a sweep and keeps what arrived; `quote_items` and `quote_rows` serve a Job on the platform, whose runner fetches and parses. The recordings
hold no Yahoo answer yet (the weekly live check adds them): its tests use hand-built answers in the shape the Job parsed before the move."""
from __future__ import annotations

import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import quote

from stockpilot.io.clock import IST
from stockpilot.platform.client import BROWSER_AGENT, Client, Transport
from stockpilot.platform.job import Item, Policy, Session, Window
from stockpilot.sources.outcome import Changed, Refused

SOURCE = "yahoo"
BATCH = 20  # symbols a call, as the spike decided
HOST = "https://query2.finance.yahoo.com"
COOKIE_HOST = "https://fc.yahoo.com"  # answers 404 and still sets the cookie (the spike's finding); the finance page can redirect to a consent page instead
COOKIE_PAGE = "https://finance.yahoo.com/quote/{symbol}"
CRUMB = "https://query1.finance.yahoo.com/v1/test/getcrumb"
BROWSER = {"user-agent": BROWSER_AGENT}

POLICY = Policy(min_interval=1.0, retries=3, backoff=5.0, breaker=5, halt=(429,), headers=BROWSER,
                reject=lambda r: "HTML page instead of an answer" if r.body[:5].lower() in (b"<!doc", b"<html") else None, system="yahoo")


def signin(get) -> Session:
    """The cookie from a finance page, then the crumb that goes with it."""
    cookie, seen = "", []
    for url in (COOKIE_HOST, COOKIE_PAGE.format(symbol="RELIANCE.NS")):
        page = get(url)
        cookie = "; ".join(c.split(";")[0].strip() for c in page.headers.get("set-cookie", "").split("\n") if "=" in c)
        if cookie:
            break
        seen.append(f"HTTP {page.status}")
    if not cookie:
        raise RuntimeError(f"no cookie ({', '.join(seen)})")
    crumb = get(CRUMB, {"cookie": cookie})
    if crumb.status != 200 or not crumb.body.strip():
        raise RuntimeError(f"no crumb (HTTP {crumb.status})")
    return Session(headers={"cookie": cookie}, params={"crumb": crumb.body.decode().strip()})


# addresses

def quote_items(symbols: list[str], window: Window):
    """One call for each `BATCH` symbols, all listed on NSE."""
    for i in range(0, len(symbols), BATCH):
        names = ",".join(f"{quote(s, safe='')}.NS" for s in symbols[i:i + BATCH])
        yield Item(f"{HOST}/v7/finance/quote?symbols={names}", window.end)


# parsing: a call's bytes in, rows or Changed out

def _number(v) -> float | None:
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else None


def quote_rows(body: bytes) -> list[dict] | Changed:
    """The quotes an answer holds: `symbol` (no suffix), `close`, `prev_close` (None when Yahoo sent none) and `at` (IST). A name Yahoo does not know is not in
    the answer, and a quote with no price, a zero price or no time is no quote: both are left out."""
    try:
        got = json.loads(body)
        result = (got.get("quoteResponse") or {}).get("result")
    except (ValueError, AttributeError):
        return Changed("Yahoo quotes: not a quote answer")
    if not isinstance(result, list) or not all(isinstance(q, dict) for q in result):
        return Changed("Yahoo quotes: no list of quotes")
    out = []
    for q in result:
        close, moment = _number(q.get("regularMarketPrice")), q.get("regularMarketTime")
        if close is None or not isinstance(moment, int) or isinstance(moment, bool):
            continue
        out.append({"symbol": str(q.get("symbol", "")).removesuffix(".NS"), "close": close, "prev_close": _number(q.get("regularMarketPreviousClose")),
                    "at": datetime.fromtimestamp(moment, IST)})
    return out


@dataclass(frozen=True)
class QuoteSweep:
    """What a sweep over the batches got: the quotes that arrived, how many calls were asked and answered, and why it stopped early (None: it did not)."""

    rows: list
    asked: int
    answered: int
    stopped: str | None = None


class Yahoo:
    """Reads Yahoo's delayed quotes through one outbound call that carries the sign-in session (`Client(..., signin=signin)`). Answers a `QuoteSweep`,
    or `Refused(reason)` when no call answered, or `Changed(what)` for an answer in a shape it does not know."""

    def __init__(self, client: Client):
        self.client = client

    @classmethod
    def over(cls, transport: Transport, sleep: Callable[[float], None] = time.sleep) -> Yahoo:
        return cls(Client(transport, POLICY, "r0", sleep=sleep, source=SOURCE, signin=signin))

    def quotes(self, symbols: list[str]) -> QuoteSweep | Refused | Changed:
        urls = [i.url for i in quote_items(symbols, Window("", ""))]
        swept = self.client.sweep(urls)
        rows = []
        for body in (res.body for res in swept.arrived.values()):
            got = quote_rows(body)
            if isinstance(got, Changed):
                return got
            rows += got
        if not swept.arrived:
            return Refused(swept.stopped or swept.refused or "no call was answered")
        return QuoteSweep(rows, len(urls), len(swept.arrived), swept.stopped)
