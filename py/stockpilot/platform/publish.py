"""Content-hash publish: a model table is written only when its parquet bytes differ from the release asset's."""
from __future__ import annotations

import hashlib
import io
import json
import re
import zlib
from pathlib import Path
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from stockpilot import keys_generated as keys
from stockpilot.io.clock import ist_now
from stockpilot.io.schemas import validate_section

from .job import Output
from .marks import MARKS_STATE, marks_screen, next_state
from .known_from import IDENTITY, KNOWN_FROM, append_revisions, latest

MODEL_TAG = "model"
_TYPES = {"string": pa.string(), "int64": pa.int64(), "float64": pa.float64(), "date": pa.date32(), "string_list": pa.list_(pa.string())}


class InvariantError(Exception):
    pass


def check_rows(rows: list[dict], output: Output, raw) -> None:
    seen: set = set()
    for r in rows if output.key else ():
        k = tuple(r[c] for c in output.key)
        if k in seen:
            raise InvariantError(f"duplicate key {k} in {output.table}")
        seen.add(k)
    for inv in output.invariants:
        problem = inv(rows, raw)
        if problem:
            raise InvariantError(problem)


def _norm(r: dict, output: Output) -> dict:
    return {c: _cell(r.get(c), t) for c, t in output.columns.items()}


def _year_name(table: str, year: int) -> str:
    return f"{table}.{year}.parquet"


def _date_name(table: str, day: str) -> str:
    return f"{table}.{day}.parquet"


def table_years(store, table: str) -> list[int]:
    """The years a year-file table has files for, oldest first; [] for a table kept as one file."""
    prefix = f"{table}."
    return sorted(int(n[len(prefix):-len(".parquet")]) for n in store.assets(MODEL_TAG)
                  if n.startswith(prefix) and n.endswith(".parquet") and n[len(prefix):-len(".parquet")].isdigit())


def _split_parts(store, table: str) -> list[tuple[str, str]]:
    """(period, file name) of a split table's files, oldest first: the period is a year (`2026`) or a date (`2026-12-03`)."""
    prefix = f"{table}."
    out = []
    for n in store.assets(MODEL_TAG):
        period = n[len(prefix):-len(".parquet")] if n.startswith(prefix) and n.endswith(".parquet") else ""
        if period.isdigit() or _DATE.fullmatch(period):
            out.append((period, n))
    return sorted(out)


_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def _files(store, table: str, since: str | None = None) -> list[bytes]:
    """The parquet files of a model table, only the years (or dates) from `since` on when it is kept as year or date files."""
    parts = _split_parts(store, table)
    if not parts:
        raw = store.get(MODEL_TAG, f"{table}.parquet")
        return [raw] if raw is not None else []
    return [store.get(MODEL_TAG, n) for period, n in parts if not since or period >= since[:len(period)]]


def _by_key(rows: list[dict], output: Output) -> dict:
    return {tuple(r[c] for c in output.key): r for r in rows}


def _history(store, output: Output, rows: list[dict], known_from: str | None) -> list[dict]:
    """A revisable table's whole history with this run's changed rows appended (ADR 0012): nothing already stored is touched."""
    have = [r for raw in _files(store, output.table) if raw for r in pq.read_table(io.BytesIO(raw)).to_pylist()]
    return append_revisions(have, [_norm(r, output) for r in rows], output.key, known_from or ist_now().date().isoformat())


def merge_existing(store, output: Output, rows: list[dict], known_from: str | None = None) -> list[dict]:
    """The published table is cumulative: this run's rows replace rows with the same key, all others stay. A year-file
    table is merged only over the years this run's rows fall in, so only those files are read and returned. A revisable
    table appends instead (`known_from`, the run's day) and returns the newest row per key."""
    if output.revisable:
        return latest(_history(store, output, rows, known_from), output.key)
    new = [_norm(r, output) for r in rows]
    if not output.cumulative:
        return new
    if output.by_year:
        files = [store.get(MODEL_TAG, _year_name(output.table, y)) for y in sorted({r["date"].year for r in new})]
    elif output.by_date:
        files = [store.get(MODEL_TAG, _date_name(output.table, r.isoformat())) for r in sorted({r["date"] for r in new})]
    else:
        files = _files(store, output.table)
    have = _by_key([r for raw in files if raw for r in pq.read_table(io.BytesIO(raw)).to_pylist()], output)
    if output.by_date:  # a record: what is already in the day's file stays as it was
        have = _by_key(new, output) | have
    else:
        have.update(_by_key(new, output))
    return list(have.values())


def to_parquet(rows: list[dict], output: Output) -> bytes:
    order = (*output.key, KNOWN_FROM) if output.revisable else output.key
    rows = sorted((_norm(r, output) for r in rows), key=lambda r: tuple(r[c] for c in order))
    schema = pa.schema([(c, _TYPES[t]) for c, t in output.columns.items()])
    if output.revisable:
        schema = schema.with_metadata({IDENTITY: ",".join(output.key).encode()})
    cols = {c: [_cell(r.get(c), t) for r in rows] for c, t in output.columns.items()}
    buf = io.BytesIO()
    pq.write_table(pa.table(cols, schema=schema), buf, compression="zstd", use_dictionary=False)
    return buf.getvalue()


def _cell(v, t: str):
    return date.fromisoformat(v) if (t == "date" and isinstance(v, str)) else v


@dataclass(frozen=True)
class Published:
    written: bool
    sha256: str
    rows: int


def publish_table(store, output: Output, rows: list[dict], known_from: str | None = None) -> Published:
    """`known_from` is the run's day: the day a revisable table's new or changed rows became knowable."""
    rows = _history(store, output, rows, known_from) if output.revisable else merge_existing(store, output, rows)
    if output.by_year:
        files = {_year_name(output.table, y): [r for r in rows if r["date"].year == y] for y in sorted({r["date"].year for r in rows})}
    elif output.by_date:
        files = {_date_name(output.table, d.isoformat()): [r for r in rows if r["date"] == d] for d in sorted({r["date"] for r in rows})}
    else:
        files = {f"{output.table}.parquet": rows}
    have, written, digest = store.assets(MODEL_TAG), False, hashlib.sha256()
    for name, part in files.items():
        data = to_parquet(part, output)
        sha = hashlib.sha256(data).hexdigest()
        digest.update(sha.encode())
        if name not in have or have[name].sha256 != sha:
            store.put(MODEL_TAG, name, data)
            written = True
    return Published(written, digest.hexdigest(), len(rows))


def _identity(schema: pa.Schema) -> tuple[str, ...] | None:
    meta = (schema.metadata or {}).get(IDENTITY)
    return tuple(meta.decode().split(",")) if meta else None


def read_table(store, table: str, since: str | None = None, as_of: str | None = None, history: bool = False) -> list[dict]:
    """A published model table's rows (from the year of `since` for a year-file table); [] when it has not been published yet.
    A revisable table gives the newest row per key known on `as_of` (the newest of all when None), or every row with `history`."""
    out: list[dict] = []
    for raw in _files(store, table, since):
        if not raw:
            continue
        t = pq.read_table(io.BytesIO(raw))
        rows, identity = t.to_pylist(), _identity(t.schema)
        out += rows if (history or not identity) else latest(rows, identity, as_of)
    return out


PAYLOAD_TAG = "payloads"


def publish_payloads(store, files: dict[str, bytes]) -> int:
    """Payload files (screen payload Parts), each written only when its bytes differ from the release asset's. Returns files written."""
    have = store.assets(PAYLOAD_TAG)
    written = 0
    for name, data in sorted(files.items()):
        if name in have and have[name].sha256 == hashlib.sha256(data).hexdigest():
            continue
        store.put(PAYLOAD_TAG, name, data)
        written += 1
    return written


# ---- screen payloads (ADR 0019): sections kept in the model release, one envelope per key, sent only when its hash changed ----

PAYLOAD_VERSION = 1


class ModelReader:
    """Reads other model tables from the release store, only the columns and days asked for."""

    def __init__(self, store):
        self.store = store

    def table(self, table: str, columns: list[str] | None = None, since: str | None = None, as_of: str | None = None) -> pa.Table:
        """The model table as an Arrow table (compact for the wide ones); empty before the first run. A revisable table
        gives the newest row per key known on `as_of` (the newest of all when None)."""
        filters = [("date", ">=", date.fromisoformat(since))] if since else None
        parts = []
        for raw in _files(self.store, table, since):
            if not raw:
                continue
            identity = _identity(pq.read_schema(io.BytesIO(raw)))
            if identity is None:
                parts.append(pq.read_table(io.BytesIO(raw), columns=columns, filters=filters))
                continue
            full = pq.read_table(io.BytesIO(raw))
            keep = latest(full.to_pylist(), identity, as_of)
            parts.append(pa.Table.from_pylist(keep, schema=full.schema).select(columns or full.column_names))
        return pa.concat_tables(parts) if parts else pa.table({c: [] for c in columns or []})

    def rows(self, table: str, columns: list[str] | None = None, since: str | None = None, as_of: str | None = None) -> list[dict]:
        return self.table(table, columns, since, as_of).to_pylist()


    def days(self, table: str, since: str | None = None) -> list[str]:
        """The distinct days a model table has rows for (from `since`), oldest first; reads the `date` column only."""
        col = self.table(table, ["date"], since)["date"]
        return sorted(d.isoformat() for d in pc.unique(col).to_pylist())


def _payload_file(key: str) -> str:
    return f"payload_{key}.json"


def _canonical(body) -> bytes:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


# The payload keys the old Parts path still serves (the morning email and the payload routes read them) until #414 deletes it; every other
# screen goes only through the screen store (`publish_screens`).
PARTS_KEYS = frozenset({"market", "events", "ideas"})


def publish_screen_payloads(store, job, table_rows: list[dict], sink, now: Callable[[], str]) -> int:
    """Rebuild this Job's sections, merge them into each payload's file in the release, and send the envelope through
    `sink` only when its content hash differs from the one last sent. Returns how many payloads were sent."""
    sent = 0
    reader = ModelReader(store)
    for key in sorted({p.key for p in job.screen_sections}):
        name = _payload_file(key)
        raw = store.get(MODEL_TAG, name)
        state = json.loads(raw) if raw else {"sections": {}, "sent_hash": None}
        for p in (p for p in job.screen_sections if p.key == key):
            body = p.build(table_rows, reader)
            validate_section(p.key, p.section, body)
            state["sections"][p.section] = {"as_of": body["as_of"], "body": body}
        body = {"version": PAYLOAD_VERSION, "sections": {k: v["body"] for k, v in sorted(state["sections"].items())}}
        digest = hashlib.sha256(_canonical(body)).hexdigest()
        if digest != state.get("built_hash"):
            state["built_hash"], state["built_at"] = digest, now()
        as_of = max((v["as_of"] for v in state["sections"].values() if v["as_of"]), default=None)
        if sink is not None and key in PARTS_KEYS and as_of and digest != state.get("sent_hash"):  # a payload with no day is kept, not sent
            sink.publish(key, {"key": key, "as_of": as_of, "built_at": now(), "hash": digest, "body": body})
            state["sent_hash"] = digest
            sent += 1
        out = json.dumps(state, sort_keys=True, indent=1).encode()
        if out != raw:
            store.put(MODEL_TAG, name, out)
    return sent


SCREENS_SENT = "screens_sent.json"
RUN_POINTER = keys.RUN_POINTER   # the key formats are defined once, in contract/src/keys/keys.ts


def screen_key(run: str, name: str) -> str:
    return keys.SCREEN.format(run=run, name=name)


def stock_part_key(dataset: str, part: str) -> str:
    return keys.STOCK_PART.format(dataset=dataset, part=part)


def current_screens(store) -> dict[str, dict]:
    """Every screen as it stands now, by name: the payload files' sections (a Job that did not run keeps the section it built
    last, so a failed Job shows its older data) wrapped in the envelope the client checks."""
    screens = {}
    for name in sorted(store.assets(MODEL_TAG)):
        if not (name.startswith("payload_") and name.endswith(".json")):
            continue
        state = json.loads(store.get(MODEL_TAG, name))
        sections = {k: v["body"] for k, v in sorted(state["sections"].items())}
        body = {"version": PAYLOAD_VERSION, "sections": sections}
        key = name[len("payload_"):-len(".json")]
        screens[key] = {"key": key, "as_of": max((v["as_of"] for v in state["sections"].values() if v["as_of"]), default=None),
                        "built_at": state.get("built_at"), "hash": hashlib.sha256(_canonical(body)).hexdigest(), "body": body}
    return {**screens, **stock_screens(store)}


STOCK_SHARDS = json.loads((Path(__file__).resolve().parents[3] / "config" / "screens.json").read_text())["stock_shards"]  # the stocks' bundles; the client reads the same file
STOCK_CALL_DAYS = 30  # a stock's shard carries its calls of the last month


def stock_shard(symbol: str) -> int:
    """The shard a stock lives in: crc32 of its upper-case symbol, as the client's `stockShard` computes."""
    return zlib.crc32(symbol.upper().encode()) % STOCK_SHARDS


def _stock_screen(shard: int) -> str:
    return keys.STOCK_SHARD.format(shard=f"{shard:02d}")


def stock_screen_name(symbol: str) -> str:
    """The screen holding a stock: `stock-07`, as the client's `stockScreenName` makes it."""
    return _stock_screen(stock_shard(symbol))


def _shard_file(n: int) -> str:
    return f"stock_shard.{n:02d}.json"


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


def _recent_calls(store, newest: str) -> dict[str, list[dict]]:
    """The forecasts of the last month by symbol, newest day first, NSE first within a day, the shortest horizon first."""
    from datetime import timedelta

    since = (date.fromisoformat(newest) - timedelta(days=STOCK_CALL_DAYS)).isoformat()
    rows = [r for r in read_table(store, "calls", since=since) if r["kind"] == "forecast" and str(r["date"]) >= since]
    rows.sort(key=lambda r: (-r["date"].toordinal(), r["exchange"] != "NSE", r["horizon_days"]))
    out: dict[str, list[dict]] = {}
    for r in rows:
        out.setdefault(r["symbol"], []).append({"made_on": str(r["date"]), "exchange": r["exchange"], "horizon_days": r["horizon_days"], "verdict": r["verdict"],
                                                "chance": r["chance"], "could_rise_to": r["could_rise_to"], "sell_at_once_at": r["sell_at_once_at"]})
    return out


def stock_screens(store) -> dict[str, dict]:
    """The `stock-NN` screens: every stock's sections as its Jobs built them, with its recent calls. An empty shard has no screen."""
    shards = {}
    for n in range(STOCK_SHARDS):
        raw = store.get(MODEL_TAG, _shard_file(n))
        if raw and json.loads(raw):
            shards[n] = json.loads(raw)
    newest = max((sec["as_of"] for stocks in shards.values() for e in stocks.values() for sec in e.values()), default=None)
    calls = _recent_calls(store, newest) if newest else {}
    out = {}
    for n, stocks in shards.items():
        as_of = max(sec["as_of"] for e in stocks.values() for sec in e.values())
        stocks = {s: {**e, "calls": calls.get(s, [])} for s, e in stocks.items()}
        body = {"version": PAYLOAD_VERSION, "stocks": stocks}
        key = _stock_screen(n)
        out[key] = {"key": key, "as_of": as_of, "hash": hashlib.sha256(_canonical(body)).hexdigest(), "body": body}
    return out


def overlay_key(name: str) -> str:
    return keys.OVERLAY.format(name=name)


def analyse_overlay_name(symbol: str) -> str:
    """The overlay of one stock's Analyse result: `analyse.TCS`; a symbol's `&` is spelled `-and-` (a store token has no `&`).
    The client's `analyseOverlayName` (contract/src/screens) makes the same name."""
    return f"analyse.{symbol.upper().replace('&', '-and-')}"


def _json(body: dict) -> str:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def publish_overlay(sink, name: str, body: dict) -> None:
    """One overlay update is one store write: the bundle lives at its own pointer key (ADR 0023)."""
    sink.put(overlay_key(name), _json(body))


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


def publish_run(sink, run: str, screens: dict[str, dict], overlays: dict[str, dict] | None = None) -> None:
    """Send a run's screens to the screen store, its overlays, then the run pointer last: a crash anywhere before the pointer
    leaves the previous run live. `sink.put(key, json_text)` is the store's write (the signed door, or a fake in tests)."""
    for name in sorted(screens):
        sink.put(screen_key(run, name), _json(screens[name]))
    for name in sorted(overlays or {}):
        publish_overlay(sink, name, overlays[name])
    sink.put(RUN_POINTER, json.dumps({"run": run}))


def publish_screens(store, sink, run: str) -> bool:
    """Publish the current screens as run `run` unless they are what the last published run held. Returns whether it wrote."""
    screens = current_screens(store)
    digest = hashlib.sha256(_canonical({n: s["hash"] for n, s in screens.items()})).hexdigest()
    sent = store.get(MODEL_TAG, SCREENS_SENT)
    if not screens or (sent and json.loads(sent)["hash"] == digest):
        return False
    prices = prices_overlay(store)
    marks = None
    if "today" in screens:  # marks are about stocks: no Today screen, no marks
        raw = store.get(MODEL_TAG, MARKS_STATE)
        marks = next_state(json.loads(raw) if raw else None, screens, run)
        screens = {**screens, "marks": marks_screen(marks, screens)}
    publish_run(sink, run, screens, {"prices": prices} if prices else None)
    if marks:
        store.put(MODEL_TAG, MARKS_STATE, json.dumps(marks, sort_keys=True).encode())
    store.put(MODEL_TAG, SCREENS_SENT, json.dumps({"hash": digest, "run": run}).encode())
    return True


STOCK_DATASET = "payload_stock"


def stock_part_name(symbol: str, section: str) -> str:
    """The Part that holds one section of one stock's payload: `reliance.chart`. The Worker's `stockPart` (contract/src/payload)
    makes the same name; a symbol's `&` is spelled `-and-` because a Part name allows only a-z, 0-9, `_`, `.` and `-`."""
    return f"{symbol.lower().replace('&', '-and-')}.{section}"


def publish_stock_sections(store, job, sink) -> int:
    """Rebuild this Job's stock sections and send them, one Part per stock and section, through `sink`. The run is the newest
    price day's (every Job of that day adds its Parts to it); a Part whose bytes did not change writes nothing in the app.
    Returns the Parts sent."""
    from .calls_history import CALLS

    reader = ModelReader(store)
    parts: dict[str, dict] = {}
    for sec in job.stock_sections:
        built = sec.build(reader)
        if sec.record and built:  # the day's calls join the history (one file per date), sink or not
            publish_table(store, CALLS, sec.record(built, reader))
        _keep_in_shards(store, sec.section, built)
        for symbol, body in built.items():
            validate_section(sec.key, sec.section, body)
            hashed = hashlib.sha256(_canonical(body)).hexdigest()
            parts[stock_part_name(symbol, sec.section)] = {"key": "stock", "symbol": symbol, "section": sec.section, "as_of": body["as_of"], "hash": hashed, "body": body}
    if sink is None or not parts:
        return 0
    sink.publish_stock(max(p["as_of"] for p in parts.values()), parts)
    return len(parts)


class DoorSink:
    """Sends an envelope to the app as one Part `body` of dataset `payload_<key>` (ADR 0011), then finishes the run."""

    def __init__(self, client, run_id: str, fetched_at: Callable[[], str]):
        self.client, self.run_id, self.fetched_at = client, run_id, fetched_at

    def publish(self, key: str, envelope: dict) -> None:
        dataset, run_id = f"payload_{key}", f"{self.run_id}-{envelope['hash'][:8]}"
        self.client.publish_parts(dataset, run_id, {"body": envelope})
        out = self.client.publish_finish(dataset, run_id, source="platform", fetched_at=self.fetched_at(), as_of=envelope["as_of"] or "", rows=1)
        if not out.get("published"):
            raise RuntimeError(f"{dataset} was not published: {out.get('reason')}")

    def put(self, key: str, body: str) -> None:
        """One write to the screen store, through the signed door."""
        self.client.put_screen(key, body)

    def publish_stock(self, as_of: str, parts: dict[str, dict]) -> None:
        """Parts of the `payload_stock` dataset under the run of the price day `as_of`, then the run finishes (its pointer moves)."""
        run_id = f"stock-{as_of}"
        self.client.publish_parts(STOCK_DATASET, run_id, parts)
        out = self.client.publish_finish(STOCK_DATASET, run_id, source="platform", fetched_at=self.fetched_at(), as_of=as_of, rows=len(parts))
        if not out.get("published"):
            raise RuntimeError(f"{STOCK_DATASET} was not published: {out.get('reason')}")
