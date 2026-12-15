"""Marks: what changed per stock between the previous published run and this one (spec #426, ticket #430). A mark is made at publish time
from the screens themselves, so no Job computes it. The kinds: `verdict` (old word to new), `chance` (moved by `MOVE_POINTS` or more),
`result` (a new results filing), `announcement` (any other new filing) and `news` (a new story naming the stock).

The state kept in the model release is the last published run's snapshot and the marks of the last `HISTORY_RUNS` runs; the `marks`
screen is those marks, so a person who was away for a week still sees them. The browser keeps which ones each person has seen."""
from __future__ import annotations

import hashlib
import json

from stockpilot.contract_generated import NO_VIEW

MARKS_STATE = "marks_state.json"
MOVE_POINTS = 8  # a chance moves into a mark at this many percentage points
HISTORY_RUNS = 14
NO_CALL = (None, "", NO_VIEW)  # not a call: going to or from it is a stock getting or losing its first view, not a change of call


def _sections(screens: dict, key: str) -> dict:
    return ((screens.get(key) or {}).get("body") or {}).get("sections") or {}


def snapshot(screens: dict) -> dict:
    """Per ISIN: who the stock is, its word and chance (percent), and the filings and stories seen for it, by id."""
    out: dict[str, dict] = {}
    by_symbol: dict[str, str] = {}
    for s in (_sections(screens, "today").get("stocks") or {}).get("stocks", []):
        by_symbol[s["symbol"]] = s["isin"]
        chance = s.get("chance")
        out[s["isin"]] = {"symbol": s["symbol"], "name": s["name"], "verdict": s.get("verdict"),
                          "chance": None if chance is None else round(chance * 100),
                          "result": {}, "announcement": {}, "news": {}}
    for e in (_sections(screens, "today").get("events") or {}).get("events", []):
        if e["isin"] in out:
            out[e["isin"]]["result" if e["kind"] == "results" else "announcement"][e["id"]] = e["headline"]
    for story in (_sections(screens, "market").get("news") or {}).get("stories", []):
        for tagged in story.get("stocks", []):
            isin = by_symbol.get(tagged["symbol"])
            if isin:
                out[isin]["news"][story["id"]] = story["title"]
    return out


def _mark(isin: str, now: dict, kind: str, old, new, run: str) -> dict:
    return {"isin": isin, "symbol": now["symbol"], "name": now["name"], "kind": kind,
            "from": None if old is None else str(old), "to": None if new is None else str(new), "run": run}


def changes(before: dict, after: dict, run: str) -> list[dict]:
    """The marks that `after` shows over `before`. A stock `before` did not hold has no word or chance to compare, only new filings."""
    out: list[dict] = []
    for isin, now in sorted(after.items()):
        was = before.get(isin)
        if was and was["verdict"] != now["verdict"] and was["verdict"] not in NO_CALL and now["verdict"] not in NO_CALL:
            out.append(_mark(isin, now, "verdict", was["verdict"], now["verdict"], run))
        if was and None not in (was["chance"], now["chance"]) and abs(now["chance"] - was["chance"]) >= MOVE_POINTS:
            out.append(_mark(isin, now, "chance", was["chance"], now["chance"], run))
        for kind in ("result", "announcement", "news"):
            known = (was or {}).get(kind, {})
            out += [_mark(isin, now, kind, None, text, run) for id_, text in sorted(now[kind].items()) if id_ not in known]
    return out


def next_state(state: dict | None, screens: dict, run: str) -> dict:
    """The state after publishing `screens` as `run`. With no earlier state there is nothing to compare, so the first run marks nothing."""
    after = snapshot(screens)
    history = list((state or {}).get("history", []))
    history.append({"run": run, "items": changes(state["snapshot"], after, run) if state else []})
    return {"snapshot": after, "history": history[-HISTORY_RUNS:]}


def marks_screen(state: dict, screens: dict) -> dict:
    """The `marks` screen: every mark in the kept runs, newest run first, in the envelope the client checks."""
    items = [i for h in reversed(state["history"]) for i in h["items"]]
    today = screens.get("today") or {}
    as_of = today.get("as_of")
    body = {"version": 1, "sections": {"changes": {"as_of": as_of, "items": items}}}
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    return {"key": "marks", "as_of": as_of, "built_at": today.get("built_at") or "", "hash": digest, "body": body}
