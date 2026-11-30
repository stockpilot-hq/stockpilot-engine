"""Published data as parts (brief D4, ADR 0011): the layout a Job publishes and the Worker reads.

Every part of a run carries the run's id; the finish that ends the run moves the dataset's run record to it, which publishes the parts.
- `meta`: {n, rows, as_of, parts}. `n` is the slice count for a per-stock dataset (1 otherwise); `parts` lists the part names.
- per-stock datasets (`stock`): `s0000`..`sNNNN`, slice = crc32(symbol) % n, body {rows}, sorted by symbol. Every slice is written.
- `universe` also writes the search index: `idx0000`.. hold {symbol, name, exchange, segment, aliases, status} of every stock in symbol order.
- `history` parts also carry `dates` (the last 50 trading days); each row is {symbol, exchange, c:[close per date, null if none], p: previous close of the last date}.
- small datasets (`all`): `all`, then `all1`, `all2`.. only when the rows do not fit one part; body {rows}, sorted by id.
Each part stays under PART_BYTES (about 50 KB) of JSON: the Worker has 10 ms of CPU a request.
"""
import json
import zlib

PART_BYTES = 50_000  # the owner's size for a part (the door's limit is 200 KB)
LAYOUT: dict[str, str] = {
    "calendar": "all", "funds": "all", "fund_calls": "all", "fund_holdings": "all", "market": "all", "lists": "all",
    "news_items": "all", "facts": "stock", "universe": "stock", "screen": "stock", "calls_runs": "stock", "history": "stock",
}
# Small datasets whose rows carry one heavy field that is read for one row at a time: the list parts (`all`, `all1`..)
# leave it out, and detail slices `d0000`.. hold {id, field}, slice = crc32(id) % n (`meta.n`). A fund's NAV history,
# a fund's holdings.
DETAIL = {"funds": "navs_json", "fund_holdings": "holdings_json"}
# A dataset that must stay one part `all` (a route reads that part and no other) gets a bigger part: news keeps 90 days.
PART_BYTES_OF = {"news_items": 190_000}
SEARCH_KEYS = ("symbol", "name", "exchange", "segment", "aliases", "status")
# Datasets whose parts are not their dataset rows (`calls_runs` rows are a one-line run summary; its parts are the whole
# night's calls): the Job passes the part rows itself, and `publish` builds none from the rows.
EXPLICIT = frozenset({"calls_runs", "history"})


def _size(obj) -> int:
    return len(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode())


def slice_of(symbol: str, n: int) -> int:
    return zlib.crc32(symbol.encode()) % n


def _chunks(rows: list[dict], limit: int = PART_BYTES) -> list[list[dict]]:
    out: list[list[dict]] = [[]]
    size = 0
    for r in rows:
        n = _size(r) + 1
        if n > limit:
            raise ValueError(f"a row is over {limit} bytes and cannot be part of any part")
        if out[-1] and size + n > limit:
            out.append([])
            size = 0
        out[-1].append(r)
        size += n
    return out


def _detail(parts: dict[str, dict], rows: list[dict], field: str) -> int:
    """Add the detail slices of `field` to `parts`; returns their count."""
    heavy = [{"id": r["id"], field: r.get(field)} for r in sorted(rows, key=lambda r: str(r["id"]))]
    for r in heavy:
        if _size({"rows": [r]}) > PART_BYTES:
            raise ValueError(f"the {field} of {r['id']} alone is over {PART_BYTES} bytes")
    n = max(1, -(-sum(_size(r) + 1 for r in heavy) * 12 // (PART_BYTES * 10)))
    while True:
        slices: list[list[dict]] = [[] for _ in range(n)]
        for r in heavy:
            slices[slice_of(str(r["id"]), n)].append(r)
        if all(_size({"rows": s}) <= PART_BYTES for s in slices):
            break
        n = n * 5 // 4 + 1
    for k, s in enumerate(slices):
        parts[f"d{k:04d}"] = {"rows": s}
    return n


def build_parts(dataset: str, rows: list[dict], as_of: str, extra: dict | None = None) -> dict[str, dict] | None:
    """The parts of one run, keyed by part name, or None for a dataset that is not published as parts. `extra` is added to
    every per-stock part body beside `rows` (history: the shared `dates`) and counted against the size limit."""
    kind = LAYOUT.get(dataset)
    if kind is None:
        return None
    parts: dict[str, dict] = {}
    if kind == "all":
        field = DETAIL.get(dataset)
        listed = [{k: v for k, v in r.items() if k != field} for r in rows] if field else rows
        for i, chunk in enumerate(_chunks(sorted(listed, key=lambda r: str(r.get("id", ""))), PART_BYTES_OF.get(dataset, PART_BYTES))):
            parts["all" if i == 0 else f"all{i}"] = {"rows": chunk}
        n = _detail(parts, rows, field) if field else 1
    else:
        for r in rows:
            if "symbol" not in r:
                raise ValueError(f"{dataset}: a row has no symbol, so it has no slice: {str(r)[:80]}")
            if _size({"rows": [r]}) > PART_BYTES:
                raise ValueError(f"{dataset}: the row of {r['symbol']} alone is over {PART_BYTES} bytes")
        total = sum(_size(r) + 1 for r in rows)
        n = max(1, -(-total * 12 // (PART_BYTES * 10)))  # aim for 80% full slices; hash spread does the rest
        while True:
            slices: list[list[dict]] = [[] for _ in range(n)]
            for r in sorted(rows, key=lambda r: (r["symbol"], r.get("exchange", ""))):
                slices[slice_of(r["symbol"], n)].append(r)
            if all(_size({**(extra or {}), "rows": s}) <= PART_BYTES for s in slices):
                break
            n = n * 5 // 4 + 1
        parts = {f"s{k:04d}": {**(extra or {}), "rows": s} for k, s in enumerate(slices)}
    if dataset == "universe":  # the search index (brief D4): every stock, slimmed to what a search shows, in a few parts
        slim = [{k: r.get(k) for k in SEARCH_KEYS} for r in sorted(rows, key=lambda r: (r["symbol"], r.get("exchange", "")))]
        for i, chunk in enumerate(_chunks(slim)):
            parts[f"idx{i:04d}"] = {"rows": chunk}
    parts["meta"] = {"n": n, "rows": len(rows), "as_of": as_of, "parts": [p for p in parts]}
    return parts
