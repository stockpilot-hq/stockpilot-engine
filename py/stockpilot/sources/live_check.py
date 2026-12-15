"""The weekly live check (spec #640, ADR 0030): one known request per source goes through the source's own adapter and policy, over the live
transport (GET only), and its answer is compared with the recording of the same request by shape (field names and types, never values).

- Same shape, and the adapter reads it: nothing is written.
- A different shape, or an answer the adapter reports as `Changed`: the source is Changed, one issue is opened or updated for it (`tracker`) and the
  live answer is recorded, in the bundled layout, for the change to be reviewed in a pull request.
- No recording yet (or a recorded stub): the answer is recorded and nothing is reported. This is how the Yahoo, shareholding, surveillance and Atom
  answers get into the recordings.
- Nothing there or a refusal: counted in the source's health row, nothing else.

Every probe asks a fixed address (a reference day, a fixed window), so a recording is compared again each week and the bundles do not grow by a day a
week. The check writes no database rows beyond the health rows it returns; the entry point (`python -m stockpilot.sources.live_check`) sends them."""
from __future__ import annotations

import io
import json
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

from stockpilot.platform.client import Client, Missing, ReplayMiss, Request, Response, Transport, replay_transport, store_answer
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Policy, Window
from stockpilot.sources import amfi, bse, news_feeds, nse_api, nse_archives, yahoo
from stockpilot.sources.outcome import Absent, Changed

REFERENCE_DAY = date(2026, 12, 3)  # a trading day the recordings answer (the last of the recorded set)
HOLDINGS_WINDOW = (date(2026, 10, 19), date(2026, 10, 22))  # the days around a quarter's filing deadline, when the shareholding feed has rows
YAHOO_SYMBOL = "RELIANCE"


@dataclass(frozen=True)
class Probe:
    """One known request to one source: its address, the adapter's reading of the answer and the adapter's policy (and sign-in, when it has one)."""

    source: str
    name: str
    url: str
    parse: Callable[[bytes], object]
    policy: Policy
    signin: Callable | None = None


def probes() -> list[Probe]:
    d, d_text = REFERENCE_DAY, REFERENCE_DAY.isoformat()
    start, end = HOLDINGS_WINDOW
    found = [
        Probe("nse_archives", "bhavcopy", nse_archives.bhavcopy_url(d), lambda b: nse_archives.bhavcopy_rows(b, d_text), nse_archives.POLICY),
        Probe("nse_archives", "delivery", nse_archives.delivery_url(d), lambda b: nse_archives.delivery_rows(b, d_text), nse_archives.POLICY),
        Probe("nse_archives", "indices", nse_archives.indices_url(d), lambda b: nse_archives.indices_rows(b, d_text), nse_archives.POLICY),
        Probe("nse_archives", "equity list", nse_archives.EQUITY_LIST_URL, nse_archives.equity_list_rows, nse_archives.POLICY),
        Probe("bse", "prices", bse.price_url(d), lambda b: bse.price_rows(b, d_text), bse.POLICY),
        Probe("bse", "announcements", bse.FEED_URL, bse.announcement_rows, bse.FEED_POLICY),
        Probe("nse_api", "announcements", nse_api.announcements_url(d), nse_api.announcement_rows, nse_api.POLICY),
        Probe("nse_api", "actions", nse_api.actions_url(d - timedelta(days=30), d), nse_api.action_rows, nse_api.POLICY),
        Probe("nse_api", "flows", nse_api.FLOWS_URL, nse_api.flow_rows, nse_api.POLICY),
        Probe("nse_api", "holdings", nse_api.holdings_url(start, end), nse_api.holding_rows, nse_api.POLICY),
        Probe("nse_api", "asm", nse_api.ASM_URL, nse_api.surveillance_rows, nse_api.POLICY),
        Probe("nse_api", "gsm", nse_api.GSM_URL, nse_api.surveillance_rows, nse_api.POLICY),
        Probe("yahoo", "quote", next(iter(yahoo.quote_items([YAHOO_SYMBOL], Window("", "")))).url, yahoo.quote_rows, yahoo.POLICY, yahoo.signin),
        Probe("amfi", "nav", amfi.NAV_URL, amfi.nav_rows, amfi.POLICY),
        Probe("news_feeds", "google", next(iter(news_feeds.GOOGLE_FEEDS.values()))[0], news_feeds.feed_rows, news_feeds.POLICY),
    ]
    found += [Probe("news_feeds", f"feed {key}", url, lambda b, n=name: news_feeds.feed_rows(b, n), news_feeds.POLICY)
              for key, (name, url, _) in news_feeds.PUBLISHERS.items()]
    return found


# shape: what an answer is made of, never its values

@dataclass
class Shape:
    kind: str
    types: dict[str, set[str]] = field(default_factory=dict)  # path -> value types seen there ("null" says nothing)
    optional: set[str] = field(default_factory=set)  # paths that rows or items may leave out
    empty: set[str] = field(default_factory=set)  # lists with no element and values that were null: what lies under them is unknown


def _json_shape(node, path: str, out: Shape, optional: bool) -> None:
    kind = "null" if node is None else "bool" if isinstance(node, bool) else "number" if isinstance(node, (int, float)) else "text" if isinstance(node, str) else "list" if isinstance(node, list) else "object"
    out.types.setdefault(path, set()).add(kind)
    if optional:
        out.optional.add(path)
    if kind == "null" or (kind == "list" and not node):
        out.empty.add(path)
    if kind == "object":
        for k, v in node.items():
            _json_shape(v, f"{path}.{k}" if path else k, out, optional)
    elif kind == "list":
        for item in node:
            _json_shape(item, path + "[]", out, True)


def _xml_shape(el: ET.Element, path: str, out: Shape, root: bool) -> None:
    tag = el.tag.rpartition("}")[2]
    path = f"{path}/{tag}" if path else tag
    out.types.setdefault(path, set()).add("xml")
    if not root:
        out.optional.add(path)
    for child in el:
        _xml_shape(child, path, out, False)


def _columns(text: str) -> list[str]:
    head = text.lstrip("﻿").split("\n", 1)[0].strip()
    sep = ";" if head.count(";") > head.count(",") else ","
    return [c.strip() for c in head.split(sep) if c.strip()]


def shape_of(body: bytes) -> Shape:
    if body[:2] == b"PK":
        try:
            with zipfile.ZipFile(io.BytesIO(body)) as z:
                out = Shape("zip")
                for member in z.namelist():
                    inner = shape_of(z.read(member))
                    out.types.update({f"zip/{k}": v for k, v in inner.types.items()})
                return out
        except zipfile.BadZipFile:
            pass
    text = body.decode("utf-8", "replace")
    stripped = text.lstrip("﻿ \t\r\n")
    if stripped[:1] in ("{", "["):
        try:
            out = Shape("JSON")
            _json_shape(json.loads(stripped), "", out, False)
            return out
        except ValueError:
            pass
    if stripped[:1] == "<" and not stripped[:15].lower().startswith(("<!doctype", "<html")):
        try:
            out = Shape("XML")
            _xml_shape(ET.fromstring(body), "", out, True)
            return out
        except ET.ParseError:
            pass
    out = Shape("HTML" if stripped[:1] == "<" else "text")
    out.types.update({f"column {c}": {"text"} for c in _columns(text)} if out.kind == "text" else {})
    return out


def _parent(path: str) -> str:
    cut = max(path.rfind("."), path.rfind("/"))
    return path[:cut] if cut > 0 else ""


def _unknown_under(path: str, empty: set[str]) -> bool:
    return any(path.startswith(e) and path != e for e in empty)


def shape_change(recorded: bytes, live: bytes) -> str | None:
    """What differs in shape between the recorded answer and the live one, in words, or None. A value, a row count, a null and a field some rows leave
    out are not a change; a different kind of file, a field that went, a field that was renamed and a field of another type are."""
    old, new = shape_of(recorded), shape_of(live)
    if old.kind != new.kind:
        return f"the answer was {old.kind} and is now {new.kind}"
    added = sorted(p for p in new.types if p not in old.types and not _unknown_under(p, old.empty))
    gone = []
    for p in sorted(old.types):
        if p in new.types or _unknown_under(p, new.empty):
            continue
        if p not in old.optional or _parent(p) in {_parent(a) for a in added} or not any(_parent(q) == _parent(p) for q in new.types):
            gone.append(p)
    retyped = sorted(p for p in old.types if p in new.types and (old.types[p] - {"null"}) and (new.types[p] - {"null"}) and not (old.types[p] & new.types[p]))
    if not (gone or retyped):
        return None
    said = []
    if gone:
        said.append("gone: " + ", ".join(gone[:6]))
    if added and gone:
        said.append("new: " + ", ".join(added[:6]))
    if retyped:
        said.append("other type: " + ", ".join(f"{p} ({'/'.join(sorted(old.types[p]))} -> {'/'.join(sorted(new.types[p]))})" for p in retyped[:6]))
    return "; ".join(said)


# the check

@dataclass
class Result:
    rows: list[dict] = field(default_factory=list)  # one source health row per source (the Worker's `/api/health/sources` shape)
    changed: dict[str, str] = field(default_factory=dict)  # source -> what changed
    issues: dict[str, int] = field(default_factory=dict)  # source -> the number of its open issue
    refreshed: list[str] = field(default_factory=list)  # hosts whose recordings were written


def _recorded(root: Path, url: str) -> Response | None:
    try:
        return replay_transport(root)(Request(url))
    except ReplayMiss:
        return None


def check(found: list[Probe], live: Transport, recordings: Path, tracker, sleep: Callable[[float], None]) -> Result:
    """Run each probe through its adapter's policy over `live`, compare with `recordings`, and report to `tracker` (`report(source, what) -> issue number`).
    One source's refusal or surprise never stops the other sources."""
    result, tally, said, wrote = Result(), {}, {}, []
    clients: dict[str, Client] = {}
    for p in found:
        row = tally.setdefault(p.source, {"source": p.source, "asked": 0, "answered": 0, "absent": 0, "refused": 0, "changed": None, "short": False})
        row["asked"] += 1
        client = clients.setdefault(p.source, Client(live, p.policy, "live", sleep=sleep, source=p.source, signin=p.signin))
        try:
            res = client.get(p.url)
        except Missing:
            row["absent"] += 1
            continue
        except RefusedCall:
            row["refused"] += 1
            continue
        row["answered"] += 1
        parsed = p.parse(res.body)
        before = _recorded(recordings, p.url)
        if isinstance(parsed, Changed):
            what = f"{p.name}: {parsed.what}"
        elif before is not None and before.status == 200 and (diff := shape_change(before.body, res.body)):
            what = f"{p.name}: {diff}"
        else:
            what = None
            if isinstance(parsed, Absent) or (before is not None and before.status == 200):
                continue
        if what:
            said.setdefault(p.source, []).append(what)
        host = store_answer(recordings, p.url, res)  # under the address asked, not the one with a crumb
        if host not in wrote:
            wrote.append(host)
    for source, whats in said.items():
        text = "; ".join(whats)
        result.changed[source] = text
        tally[source]["changed"] = text[:500]
        result.issues[source] = tracker.report(source, text)
        tally[source]["issue"] = result.issues[source]
    result.rows, result.refreshed = list(tally.values()), wrote
    return result


# the entry the weekly workflow calls, after its Jobs

def main(argv: list[str] | None = None, *, live: Transport | None = None, tracker=None, door=None, sleep: Callable[[float], None] | None = None) -> int:
    """`python -m stockpilot.sources.live_check --recordings DIR --result FILE`: runs the check, sends the health rows when the Worker's door is configured,
    and writes what the workflow's next steps need (the changed sources, their issue numbers, the hosts whose recordings were written). Exits 0 whatever
    the sources did: a Changed source is the issue's business, not a failed run. Tests pass the transport, the tracker and the door."""
    import argparse
    import os
    import time

    from stockpilot.io import JobClient
    from stockpilot.io.door import Door
    from stockpilot.platform.client import urllib_transport
    from stockpilot.platform.issues import GithubIssues

    ap = argparse.ArgumentParser(prog="stockpilot.sources.live_check")
    ap.add_argument("--recordings", default="py/tests/fixtures/real")
    ap.add_argument("--result", default="live-check.json")
    a = ap.parse_args(argv)
    tracker = tracker or GithubIssues(os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_TOKEN"])
    result = check(probes(), live or urllib_transport, Path(a.recordings), tracker, sleep or time.sleep)
    if door is None and os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY"):
        door = Door.from_env()
    if door is not None:
        JobClient(door).report_sources(result.rows)  # health rows are the only database rows the check writes
    Path(a.result).write_text(json.dumps({"changed": result.changed, "issues": result.issues, "refreshed": result.refreshed}))
    for row in result.rows:
        print(f"live check {row['source']}: asked {row['asked']}, answered {row['answered']}, absent {row['absent']}, refused {row['refused']}" + (f", CHANGED: {row['changed']}" if row["changed"] else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
