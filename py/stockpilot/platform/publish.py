"""Content-hash publish: a model table is written only when its parquet bytes differ from the release asset's."""
from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass
from datetime import date

import pyarrow as pa
import pyarrow.parquet as pq

from .job import Output

MODEL_TAG = "model"
_TYPES = {"string": pa.string(), "int64": pa.int64(), "float64": pa.float64(), "date": pa.date32()}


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


def merge_existing(store, output: Output, rows: list[dict]) -> list[dict]:
    """The published table is cumulative: this run's rows replace rows with the same key, all others stay."""
    raw = store.get(MODEL_TAG, f"{output.table}.parquet")
    new = [_norm(r, output) for r in rows]
    if raw is None:
        return new
    have = {tuple(r[c] for c in output.key): r for r in pq.read_table(io.BytesIO(raw)).to_pylist()}
    have.update({tuple(r[c] for c in output.key): r for r in new})
    return list(have.values())


def to_parquet(rows: list[dict], output: Output) -> bytes:
    rows = sorted((_norm(r, output) for r in rows), key=lambda r: tuple(r[c] for c in output.key))
    schema = pa.schema([(c, _TYPES[t]) for c, t in output.columns.items()])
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


def publish_table(store, output: Output, rows: list[dict]) -> Published:
    rows = merge_existing(store, output, rows)
    data = to_parquet(rows, output)
    sha = hashlib.sha256(data).hexdigest()
    name = f"{output.table}.parquet"
    have = store.assets(MODEL_TAG).get(name)
    if have is not None and have.sha256 == sha:
        return Published(False, sha, len(rows))
    store.put(MODEL_TAG, name, data)
    return Published(True, sha, len(rows))
