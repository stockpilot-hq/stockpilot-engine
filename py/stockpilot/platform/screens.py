"""Screens (ADR 0020): a Job's sections are kept in the model release, `publish_screens` sends the current ones to the screen
store as a run, and the run pointer moves last. `publish(store, job, rows, now)` is the one door a Job's output goes through."""
from __future__ import annotations

import hashlib
import json
import zlib
from collections.abc import Callable
from pathlib import Path

from stockpilot import keys_generated as keys
from stockpilot.io.schemas import validate_section

from .calls_history import CALLS
from .marks import MARKS_STATE, marks_screen, next_state
from .publish import MODEL_TAG, ModelReader, publish_table

PAYLOAD_VERSION = 1
SCREENS_SENT = "screens_sent.json"
OVERLAYS_SENT = "overlays_sent.json"  # overlay name -> hash of the body last written (a Job's overlays, e.g. the news archive)
MAX_OVERLAYS_PER_RUN = 300  # KV writes a run may spend on a Job's overlays; a first run over a long archive catches up over several runs
RUN_POINTER = keys.RUN_POINTER   # the key formats are defined once, in contract/src/keys/keys.ts
STOCK_SHARDS = json.loads((Path(__file__).resolve().parents[3] / "config" / "screens.json").read_text())["stock_shards"]  # the client reads the same file


def _canonical(body) -> bytes:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def _json(body: dict) -> str:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def screen_key(run: str, name: str) -> str:
    return keys.SCREEN.format(run=run, name=name)


def overlay_key(name: str) -> str:
    return keys.OVERLAY.format(name=name)


def stock_shard(symbol: str) -> int:
    """The shard a stock lives in: crc32 of its upper-case symbol, as the client's `stockShard` computes."""
    return zlib.crc32(symbol.upper().encode()) % STOCK_SHARDS


def _stock_screen(shard: int) -> str:
    return keys.STOCK_SHARD.format(shard=f"{shard:02d}")


def stock_screen_name(symbol: str) -> str:
    """The screen holding a stock: `stock-07`, as the client's `stockScreenName` makes it."""
    return _stock_screen(stock_shard(symbol))


CALLS_OVERLAY = "calls"  # the overlay of the day's recomputed calls, keyed by stock; the client's `CALLS_OVERLAY` (contract/src/screens)
NEWS_DAYS_OVERLAY = "news-days"  # the overlay listing the days that have news; the client's `NEWS_DAYS_OVERLAY` (contract/src/keys)
NEWS_LATEST_OVERLAY = "news-latest"  # the overlay of the latest news, rewritten every 15 minutes in market hours (#446); the client's `NEWS_LATEST_OVERLAY`


def news_month_overlay_name(month: str) -> str:
    """The overlay of one month of the news archive: `news.2026-12`, as the client's `newsMonthOverlayName` makes it."""
    return f"news.{month}"


# ---- building: a Job's sections, kept in the model release ----

def _payload_file(key: str) -> str:
    return f"payload_{key}.json"


def _shard_file(n: int) -> str:
    return f"stock_shard.{n:02d}.json"


def _keep_screen_sections(store, job, rows: list[dict], now: Callable[[], str]) -> int:
    """Rebuild this Job's screen sections and merge them into each screen's file; a screen whose content changed gets a new `built_at`."""
    reader, built = ModelReader(store), 0
    for key in sorted({p.key for p in job.screen_sections}):
        name = _payload_file(key)
        raw = store.get(MODEL_TAG, name)
        state = json.loads(raw) if raw else {"sections": {}}
        for p in (p for p in job.screen_sections if p.key == key):
            body = p.build(rows, reader)
            validate_section(p.key, p.section, body)
            state["sections"][p.section] = {"as_of": body["as_of"], "body": body}
            built += 1
        body = {"version": PAYLOAD_VERSION, "sections": {k: v["body"] for k, v in sorted(state["sections"].items())}}
        digest = hashlib.sha256(_canonical(body)).hexdigest()
        if digest != state.get("built_hash"):
            state["built_hash"], state["built_at"] = digest, now()
        out = json.dumps(state, sort_keys=True, indent=1).encode()
        if out != raw:
            store.put(MODEL_TAG, name, out)
    return built


def _keep_in_shards(store, section: str, built: dict[str, dict]) -> None:
    """Make `built` (symbol -> body) the shards' `section`: a stock the Job no longer builds loses it, every other section stays."""
    by_shard: dict[int, dict[str, dict]] = {n: {} for n in range(STOCK_SHARDS)}
    for symbol, body in built.items():
        by_shard[stock_shard(symbol)][symbol] = body
    for n, bodies in by_shard.items():
        raw = store.get(MODEL_TAG, _shard_file(n))
        stocks = json.loads(raw) if raw else {}
        for symbol in [s for s in stocks if s not in bodies]:
            stocks[symbol].pop(section, None)
            if not stocks[symbol]:
                del stocks[symbol]
        for symbol, body in bodies.items():
            stocks.setdefault(symbol, {})[section] = body
        out = json.dumps(stocks, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
        if out != raw and (raw or stocks):
            store.put(MODEL_TAG, _shard_file(n), out)


def _keep_stock_sections(store, job) -> int:
    """Rebuild this Job's stock sections into the shards; the day's calls a section records join the history (one file per date)."""
    reader, built = ModelReader(store), 0
    for sec in job.stock_sections:
        bodies = sec.build(reader)
        if sec.record and bodies:
            publish_table(store, CALLS, sec.record(bodies, reader))
        for body in bodies.values():
            validate_section(sec.key, sec.section, body)
        _keep_in_shards(store, sec.section, bodies)
        built += len(bodies)
    return built


def publish(store, job, rows: list[dict], now: Callable[[], str]) -> int:
    """Keep what this Job's sections build, for the screens to serve. Returns how many section bodies were built."""
    return _keep_screen_sections(store, job, rows, now) + _keep_stock_sections(store, job)


# ---- serving: the current screens, sent to the screen store as a run ----

BUNDLE_SCREEN = "bundle"  # the every-stock bundle's screen name; the client's `BUNDLE_SCREEN` (contract/src/screens/bundle.ts)
FAST_HEAD = frozenset({"as_of", "close", "prev_close", "delivery_pct"})  # a head's fast content: what a price day moves
FAST_CALL = frozenset({"as_of", "verdict", "chance"})  # a call's fast content: its word, its chance and the day it was made


def _slow(entry: dict) -> dict:
    """A stock's sections as its shard keeps them: the head and the call without their fast content, every other section whole."""
    out = dict(entry)
    for section, fast in (("head", FAST_HEAD), ("call", FAST_CALL)):
        if section in out:
            out[section] = {k: v for k, v in out[section].items() if k not in fast}
    return out


def _bundle_row(entry: dict) -> dict | None:
    """One stock's line of the every-stock bundle: its price, and its call's word and chance (null with no call) and whether the stock is too thinly traded to forecast. None for a stock with no head."""
    head, call = entry.get("head"), entry.get("call")
    if not head:
        return None
    return {"close": head["close"], "prev_close": head["prev_close"], "delivery_pct": head["delivery_pct"], "price_on": head["as_of"],
            "verdict": call["verdict"] if call else None, "chance": call["chance"] if call else None, "call_on": call["as_of"] if call else None,
            "thin": bool(call and call.get("thin"))}


def _screen(key: str, as_of: str, body: dict) -> dict:
    return {"key": key, "as_of": as_of, "hash": hashlib.sha256(_canonical(body)).hexdigest(), "body": body}


def stock_sections(store, section: str) -> dict[str, dict]:
    """One section of every stock as the shards hold it now, whole (symbol -> body): what a Job built after the Job of that section reads back."""
    out = {}
    for n in range(STOCK_SHARDS):
        raw = store.get(MODEL_TAG, _shard_file(n))
        out.update({s: e[section] for s, e in (json.loads(raw) if raw else {}).items() if section in e})
    return out


def stock_screens(store) -> dict[str, dict]:
    """The `stock-NN` screens (every stock's slow sections as its Jobs built them) and the every-stock bundle (its fast content, ADR 0029).
    An empty shard has no screen, and the bundle none while no stock has a head."""
    out, rows = {}, {}
    for n in range(STOCK_SHARDS):
        raw = store.get(MODEL_TAG, _shard_file(n))
        stocks = json.loads(raw) if raw else {}
        if not stocks:
            continue
        key = _stock_screen(n)
        as_of = max(sec["as_of"] for e in stocks.values() for sec in e.values())
        out[key] = _screen(key, as_of, {"version": PAYLOAD_VERSION, "stocks": {s: _slow(e) for s, e in stocks.items()}})
        rows.update({s: row for s, e in stocks.items() if (row := _bundle_row(e))})
    if rows:
        out[BUNDLE_SCREEN] = _screen(BUNDLE_SCREEN, max(r["price_on"] for r in rows.values()), {"version": PAYLOAD_VERSION, "stocks": dict(sorted(rows.items()))})
    return out


def current_screens(store) -> dict[str, dict]:
    """Every screen as it stands now, by name: the kept sections (a Job that did not run keeps the section it built last, so a
    failed Job shows its older data) wrapped in the envelope the client checks."""
    screens = {}
    for name in sorted(store.assets(MODEL_TAG)):
        if not (name.startswith("payload_") and name.endswith(".json")):
            continue
        state = json.loads(store.get(MODEL_TAG, name))
        body = {"version": PAYLOAD_VERSION, "sections": {k: v["body"] for k, v in sorted(state["sections"].items())}}
        key = name[len("payload_"):-len(".json")]
        screens[key] = {"key": key, "as_of": max((v["as_of"] for v in state["sections"].values() if v["as_of"]), default=None),
                        "built_at": state.get("built_at"), "hash": hashlib.sha256(_canonical(body)).hexdigest(), "body": body}
    return {**screens, **stock_screens(store)}


def prices_overlay(store) -> dict | None:
    """The latest close and previous close of every stock the shards hold, or None before any stock has a head."""
    prices: dict[str, dict] = {}
    days: list[str] = []
    for n in range(STOCK_SHARDS):
        raw = store.get(MODEL_TAG, _shard_file(n))
        for symbol, entry in (json.loads(raw) if raw else {}).items():
            head = entry.get("head")
            if head:
                prices[symbol] = {"close": head["close"], "prev_close": head["prev_close"]}
                days.append(head["as_of"])
    return {"as_of": max(days), "prices": prices} if prices else None


def _landed(sink, key: str, body: str) -> bool:
    """Whether the write landed: a sink says False when the write door held the key (ADR 0029); one that says nothing landed it."""
    return sink.put(key, body) is not False


def publish_overlay(sink, name: str, body: dict) -> bool:
    """One overlay update is one store write: the bundle lives at its own pointer key (ADR 0023). False when the write door held it."""
    return _landed(sink, overlay_key(name), _json(body))


def _reverted(store, remember: dict[str, str], held: set[str]) -> dict[str, str]:
    """`remember` with each held overlay back at the hash it had before this run, so the next run sends it again."""
    raw = store.get(MODEL_TAG, OVERLAYS_SENT)
    before = json.loads(raw) if raw else {}
    out = {k: v for k, v in remember.items() if k not in held}
    return {**out, **{k: before[k] for k in held if k in before}}


def publish_run(sink, run: str, screens: dict[str, dict], overlays: dict[str, dict] | None = None, placed: dict[str, str] | None = None,
                before: dict[str, str] | None = None) -> tuple[set[str], set[str]]:
    """Send the screens given to the screen store under `run`, its overlays, then the run pointer last: a crash anywhere before the pointer
    leaves the previous run live. `placed` (screen name -> the run that holds its content now) goes into the pointer, so a screen that did not
    change keeps its older address (#502). `sink.put(key, json_text)` is the store's write (the signed door, or a fake in tests); the write door
    may hold a key (ADR 0029), and a held screen is placed at the run it had before (`before`), or nowhere. Returns the held screen names and the
    held overlay names; the pointer is never held."""
    held_screens = {n for n in sorted(screens) if not _landed(sink, screen_key(run, n), _json(screens[n]))}
    held_overlays = {n for n in sorted(overlays or {}) if not publish_overlay(sink, n, overlays[n])}
    where = {n: r for n, r in (placed or {}).items() if n not in held_screens}
    where.update({n: before[n] for n in held_screens if before and n in before})
    sink.put(RUN_POINTER, json.dumps({"run": run, **({"screens": dict(sorted(where.items()))} if where else {})}))
    return held_screens, held_overlays


CLOCK_KEYS = frozenset({"ranked_at", "fade", "slow_fade"})  # what a news bundle holds only because of the moment it was built at


def _without_clock(node):
    """The body minus the numbers that only age: a bundle whose stories are the same as the last one written is not a change (a 15-minute refresh of quiet news writes nothing)."""
    if isinstance(node, dict):
        return {k: _without_clock(v) for k, v in node.items() if k not in CLOCK_KEYS}
    if isinstance(node, list):
        return [_without_clock(v) for v in node]
    return node


def _changed_overlays(store, builders) -> tuple[dict[str, dict], dict[str, str]]:
    """The overlays the Jobs' builders make that the store has not got as they are now, at most MAX_OVERLAYS_PER_RUN in builder order (the rest
    wait for the next run), and the hashes to remember once they are written."""
    raw = store.get(MODEL_TAG, OVERLAYS_SENT)
    sent = json.loads(raw) if raw else {}
    reader, changed, hashes = ModelReader(store), {}, {}
    for build in builders:
        for name, body in build(reader).items():
            digest = hashlib.sha256(_canonical(_without_clock(body))).hexdigest()
            if sent.get(name) != digest and len(changed) < MAX_OVERLAYS_PER_RUN:
                changed[name], hashes[name] = body, digest
    return changed, {**sent, **hashes}


def publish_overlays(store, sink, overlay_builders) -> int:
    """Write only the overlays the Jobs' builders make that changed, never a screen or the run pointer (the 15-minute news refresh, #446).
    Each is remembered once written, so a crash leaves the unwritten ones for the next run. The write door's hold on one (ADR 0029) leaves it for the next run. Returns how many it wrote."""
    overlays, remember = _changed_overlays(store, overlay_builders)
    held = {name for name in sorted(overlays) if not publish_overlay(sink, name, overlays[name])}
    if overlays:
        store.put(MODEL_TAG, OVERLAYS_SENT, json.dumps(_reverted(store, remember, held), sort_keys=True).encode())
    return len(overlays) - len(held)


def publish_screens(store, sink, run: str, overlay_builders=()) -> bool:
    """Publish the current screens as run `run` unless they are what the last published run held, and the overlays the Jobs' builders make
    (`build(model) -> {name: body}`) when they changed: with the run, or alone when no screen changed. A screen whose content is what the last run
    wrote is not written again; the run pointer lists the run that holds each screen (#502). Returns whether it wrote."""
    screens = current_screens(store)
    digest = hashlib.sha256(_canonical({n: s["hash"] for n, s in screens.items()})).hexdigest()
    sent = store.get(MODEL_TAG, SCREENS_SENT)
    if not screens:
        return False
    unchanged = bool(sent) and json.loads(sent)["hash"] == digest
    if unchanged:
        return bool(publish_overlays(store, sink, overlay_builders))
    overlays, remember = _changed_overlays(store, overlay_builders)
    prices = prices_overlay(store)
    placed = json.loads(sent).get("screens", {}) if sent else {}  # screen name -> {hash, run} as last written
    marks = None
    if "today" in screens:  # marks are about stocks: no Today screen, no marks
        raw = store.get(MODEL_TAG, MARKS_STATE)
        marks = next_state(json.loads(raw) if raw else None, screens, run)
        screens = {**screens, "marks": marks_screen(marks, screens)}
    laid = {**({"prices": prices} if prices else {}), **overlays}
    changed = {n: sc for n, sc in screens.items() if placed.get(n, {}).get("hash") != sc["hash"]}  # an unchanged screen is not written again (#502)
    where = {n: run if n in changed else placed[n]["run"] for n in screens}
    held_screens, held_overlays = publish_run(sink, run, changed, laid or None, where, {n: r["run"] for n, r in placed.items()})
    if marks:
        store.put(MODEL_TAG, MARKS_STATE, json.dumps(marks, sort_keys=True).encode())
    if prices and "prices" not in overlays:  # this run's own prices (the last close) replaced any live quotes: those must go out again
        remember = {k: v for k, v in remember.items() if k != "prices"}
    if overlays or prices:
        store.put(MODEL_TAG, OVERLAYS_SENT, json.dumps(_reverted(store, remember, held_overlays), sort_keys=True).encode())
    # a held screen keeps the record it had (or none), and the whole-day hash is left unset so the next run looks again
    sent_screens = {n: {"hash": (placed[n]["hash"] if n in held_screens else sc["hash"]), "run": (placed[n]["run"] if n in held_screens else where[n])} for n, sc in screens.items() if n not in held_screens or n in placed}
    store.put(MODEL_TAG, SCREENS_SENT, json.dumps({"hash": "" if held_screens else digest, "run": run, "screens": sent_screens}, sort_keys=True).encode())
    return True


class CountingSink:
    """A sink that writes nowhere and counts: a dry run's screen store (`writes` is what a real run would have written)."""

    def __init__(self, run_id: str):
        self.run_id, self.writes = run_id, 0

    def put(self, key: str, body: str) -> None:
        self.writes += 1


class DoorSink:
    """The screen store's write, through the signed door; `run_id` names the run a platform run publishes."""

    def __init__(self, client, run_id: str):
        self.client, self.run_id, self.writes, self.refused = client, run_id, 0, 0  # writes that landed, writes the door held (ADR 0029)
        self.held: list[str] = []  # the keys the door held: the run blames each on the Job that feeds it

    def put(self, key: str, body: str) -> bool:
        landed = self.client.put_screen(key, body) is not False
        if landed:
            self.writes += 1
        else:
            self.refused += 1
            self.held.append(key)
        return landed
