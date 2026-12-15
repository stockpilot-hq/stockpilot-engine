"""Model tables: published only when their parquet bytes differ from the release asset's, read back whole or by day."""
from __future__ import annotations

import hashlib
import io
import json
import re
from dataclasses import dataclass
from datetime import date

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from stockpilot.io.clock import ist_now

from .job import Output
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


def table_published(store, table: str) -> bool:
    """A run has published this model table at least once (whole, or as year or date files): there is history to read."""
    return bool(_split_parts(store, table)) or f"{table}.parquet" in store.assets(MODEL_TAG)


def _files(store, table: str, since: str | None = None) -> list[bytes]:
    """The parquet files of a model table, only the years (or dates) from `since` on when it is kept as year or date files."""
    parts = _split_parts(store, table)
    if not parts:
        raw = store.get(MODEL_TAG, f"{table}.parquet")
        return [raw] if raw is not None else []
    return [store.get(MODEL_TAG, n) for period, n in parts if not since or period >= since[:len(period)]]


def manifest_name(table: str) -> str:
    return f"{table}.manifest.json"


class MissingManifest(Exception):
    """A published model table has no manifest: `write_manifests` (the backfill step) has not been run on this store."""


def _manifest_bytes(files: dict[str, dict]) -> bytes:
    newest = max((f["last"] for f in files.values() if f.get("last")), default=None)
    return json.dumps({"newest": newest, "files": files}, sort_keys=True, indent=1).encode()


def _span(days) -> dict:
    days = sorted(d.isoformat() for d in days)
    return {"first": days[0], "last": days[-1]} if days else {}


def _write_manifest(store, table: str, spans: dict[str, dict]) -> None:
    """The manifest sits with the table: the newest day, and per file the first and last day it holds. `spans` are the files this run wrote;
    the files it did not touch keep their entries. Written only when it changed."""
    name = manifest_name(table)
    old = store.get(MODEL_TAG, name)
    files = {**(json.loads(old)["files"] if old else {}), **spans}
    data = _manifest_bytes(files)
    if data != old:
        store.put(MODEL_TAG, name, data)


def write_manifests(store) -> list[str]:
    """The one backfill step: a manifest for every model table already published, made from its parquet files. Returns the tables done."""
    names = [n for n in store.assets(MODEL_TAG) if n.endswith(".parquet")]
    tables: dict[str, list[str]] = {}
    for n in names:
        stem = n.removesuffix(".parquet")
        head, _, tail = stem.rpartition(".")
        tables.setdefault(head if head and (tail.isdigit() or _DATE.fullmatch(tail)) else stem, []).append(n)
    for table, parts in sorted(tables.items()):
        spans = {}
        for n in parts:
            raw = store.get(MODEL_TAG, n)
            t = pq.read_table(io.BytesIO(raw), columns=["date"] if "date" in pq.read_schema(io.BytesIO(raw)).names else [])
            spans[n] = _span({_cell(d, "date") for d in pc.unique(t["date"]).to_pylist() if d is not None}) if t.num_columns else {}
        _write_manifest(store, table, spans)
    return sorted(tables)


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
    if output.by_date:  # a record: what is already in the day's file stays as it was, unless it was never made (`unmade`) and this run made it
        unmade = output.unmade or (lambda r: False)
        fresh = _by_key(new, output)
        have = fresh | have
        have.update({k: r for k, r in fresh.items() if unmade(have[k]) and not unmade(r)})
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
    spans = {name: _span({_cell(r["date"], "date") for r in part}) if "date" in output.columns else {} for name, part in files.items()}
    for name, part in files.items():
        data = to_parquet(part, output)
        sha = hashlib.sha256(data).hexdigest()
        digest.update(sha.encode())
        if name not in have or have[name].sha256 != sha:
            store.put(MODEL_TAG, name, data)
            written = True
    _write_manifest(store, output.table, spans)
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


def _with_columns(raw: bytes, columns: list[str] | None, filters) -> pa.Table:
    """One parquet file's `columns`; a column the file was written without (the table gained it since) reads as empty, so a table can grow a
    column before every year's file has been rewritten."""
    have = set(pq.read_schema(io.BytesIO(raw)).names)
    t = pq.read_table(io.BytesIO(raw), columns=[c for c in columns if c in have] if columns else None, filters=filters)
    for c in (columns or []):
        if c not in have:
            t = t.append_column(c, pa.nulls(t.num_rows))
    return t.select(columns) if columns else t


def is_in(column: pa.ChunkedArray | pa.Array, values) -> pa.ChunkedArray | pa.Array:
    """Which cells of `column` are one of `values` (strings). A model table with no rows, or a column no stored file holds, reads as an
    all-null column of Arrow's `null` type, and `pc.is_in` refuses a string value set against it: such a column matches nothing."""
    if pa.types.is_null(column.type):
        return pa.array([False] * len(column), pa.bool_())
    return pc.is_in(column, value_set=pa.array(list(values), type=column.type))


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
                parts.append(_with_columns(raw, columns, filters))
                continue
            full = pq.read_table(io.BytesIO(raw))
            keep = latest(full.to_pylist(), identity, as_of)
            parts.append(pa.Table.from_pylist(keep, schema=full.schema).select(columns or full.column_names))
        return pa.concat_tables(parts, promote_options="default") if parts else pa.table({c: [] for c in columns or []})

    def newest(self, table: str) -> str | None:
        """The newest day a model table has rows for, read from its manifest alone (no table file is fetched); None before the table is published."""
        raw = self.store.get(MODEL_TAG, manifest_name(table))
        if raw is None:
            if table_published(self.store, table):
                raise MissingManifest(table)
            return None
        return json.loads(raw)["newest"]

    def rows(self, table: str, columns: list[str] | None = None, since: str | None = None, as_of: str | None = None) -> list[dict]:
        return self.table(table, columns, since, as_of).to_pylist()


    def days(self, table: str, since: str | None = None) -> list[str]:
        """The distinct days a model table has rows for (from `since`), oldest first; reads the `date` column only."""
        col = self.table(table, ["date"], since)["date"]
        return sorted(d.isoformat() for d in pc.unique(col).to_pylist())
