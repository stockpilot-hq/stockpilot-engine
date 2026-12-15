"""Real local history (GLOSSARY): the `model` and `history-prices` releases copied into one folder outside git, which the model store port reads
as a local release folder (`DirReleases`), so the Replay and the factor families read real prices through the stock panel and the price reader.

    python -m stockpilot.platform.real_history [--folder DIR] [--offline]    # fetch, join, report

- `fetch`: only the files the Replay reads (not the screens' shards and payloads); a file already held with the same size and hash is not downloaded again.
- `join_early_prices`: `prices_raw` starts in 2013; each earlier year is written beside it as a `prices_raw.<year>.parquet` made from the exchanges'
  files in `history-prices`, joined to ISINs (the row's own, else `isin_map` by exchange and key), so the price reader sees one table.
- `RealHistory.coverage`: what the folder holds and every gap, reported, never filled. Nothing here reads anything but the folder: a missing folder is `HistoryMissing`.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from .price_reader import PriceReader
from .publish import MODEL_TAG, ModelReader, _write_manifest, table_years
from .releases import DirReleases

HISTORY_TAG = "history-prices"
REPO = "stockpilot-hq/stockpilot-engine"
JOIN_REPORT = "join_report.json"  # what the last join kept and dropped, beside the two releases in the folder
UNMAPPED_GAP = 0.05  # a year whose rows lack an ISIN at least this often is reported as a gap
JOIN_BEFORE = 2013  # `prices_raw` holds 2013 on; earlier years come from `history-prices`
MODEL_TABLES = ("prices_raw", "corporate_actions", "results", "fundamentals", "master", "index_levels", "shareholding", "calls", "model_views")  # the model files the Replay reads
HISTORY_FILES = ("isin_map.parquet", "corporate_actions.parquet")
TRI_CSV = Path(__file__).resolve().parents[3] / "data" / "nifty50_tri.csv"
DEFAULT_FOLDER = Path(os.environ.get("STOCKPILOT_HISTORY_DIR") or Path.home() / ".cache" / "stockpilot" / "real-history")

_PART = re.compile(r"(?P<table>.+?)(?:\.(?:\d{4}|\d{4}-\d{2}-\d{2}))?\.(?:parquet|manifest\.json)")
_TABLE_FILE = re.compile(r"(?P<table>[a-z_]+?)(?:\.(?P<period>\d{4}(?:-\d{2}-\d{2})?))?\.parquet")
_PRICE_FILE = re.compile(r"prices-(?P<exchange>[A-Z]+)-(?P<year>\d{4})\.parquet")
_RAW = pa.schema([("isin", pa.string()), ("symbol", pa.string()), ("series", pa.string()), ("date", pa.date32()), ("open", pa.float64()), ("high", pa.float64()),
                  ("low", pa.float64()), ("close", pa.float64()), ("prev_close", pa.float64()), ("volume", pa.int64()), ("turnover", pa.float64()),
                  ("trades", pa.int64()), ("delivery_qty", pa.int64()), ("delivery_pct", pa.float64()), ("exchange", pa.string())])


class HistoryMissing(Exception):
    """There is no real history to read. Past-data work stops on this and reports; it never falls back to made-up data."""


def _wanted(tag: str, name: str) -> bool:
    if tag == HISTORY_TAG:
        return name in HISTORY_FILES or name.startswith(("prices-", "checked-")) or name == "report.json"
    m = _PART.fullmatch(name)
    return bool(m) and m["table"] in MODEL_TABLES


def _download(remote, tag: str, name: str, sleep, attempts: int = 5) -> bytes | None:
    """One file; a connection the proxy or GitHub drops mid-transfer is asked for again, waiting longer each time."""
    for attempt in range(attempts):
        try:
            return remote.get(tag, name)
        except OSError:  # urllib's URLError and the socket errors are all OSErrors; GithubError (an HTTPError) already retried its own
            if attempt == attempts - 1:
                raise
            sleep(2.0 ** attempt)


def fetch(remote, folder: str | Path, tags=(MODEL_TAG, HISTORY_TAG), sleep=time.sleep) -> int:
    """Copy the wanted files of each release into `folder` (`<tag>/<name>`); returns how many files were downloaded. A file held with the same
    size and hash stays."""
    local = DirReleases(folder)
    fetched = 0
    for tag in tags:
        held = local.assets(tag)
        for name, asset in sorted(remote.assets(tag).items()):
            have = held.get(name)
            if not _wanted(tag, name) or (have and have.size == asset.size and (not asset.sha256 or have.sha256 == asset.sha256)):
                continue
            data = _download(remote, tag, name, sleep)
            if data is None:
                continue
            local.put(tag, name, data)
            fetched += 1
            print(f"  {tag}/{name} ({len(data) / 1e6:.1f} MB)", file=sys.stderr, flush=True)
    return fetched


@dataclass
class Joined:
    rows: dict[int, int] = field(default_factory=dict)  # year -> rows written to `prices_raw.<year>.parquet`
    unmapped: dict[int, int] = field(default_factory=dict)  # year -> rows no ISIN could be found for (dropped, as `prices_unmapped` keeps them apart)


def _isin_lookup(store) -> dict[tuple[str, str], list[tuple[date, date, str]]]:
    raw = store.get(HISTORY_TAG, "isin_map.parquet")
    if raw is None:
        return {}
    out: dict[tuple[str, str], list[tuple[date, date, str]]] = defaultdict(list)
    for r in pq.read_table(pa.BufferReader(raw)).to_pylist():
        out[(r["exchange"], r["key"])].append((r["first_seen"], r["last_seen"], r["isin"]))
    return out


def _isin_for(spans, day: date) -> str | None:
    """The ISIN a key had on `day`: the one whose seen span holds it, else the only one the key ever had."""
    for first, last, isin in spans:
        if first <= day <= last:
            return isin
    return spans[0][2] if len({s[2] for s in spans}) == 1 else None


def _as_prices_raw(table: pa.Table, lookup) -> tuple[pa.Table, int]:
    exchange, code, symbol, day = (table[c].to_pylist() for c in ("exchange", "code", "symbol", "date"))
    isin = [i or None for i in table["isin"].to_pylist()]
    for i, v in enumerate(isin):
        if v is None:
            key = symbol[i] if exchange[i] == "NSE" else code[i]
            spans = lookup.get((exchange[i], key))
            isin[i] = _isin_for(spans, day[i]) if spans else None
    keep = pa.array([v is not None for v in isin])
    cols = {"isin": pa.array(isin, pa.string()), "symbol": pc.coalesce(table["symbol"], table["code"]), "series": table["series"], "date": table["date"],
            "open": table["open"], "high": table["high"], "low": table["low"], "close": table["close"], "prev_close": table["prev_close"], "volume": table["volume"],
            "turnover": table["value"], "trades": table["trades"], "delivery_qty": pa.nulls(len(table), pa.int64()), "delivery_pct": pa.nulls(len(table), pa.float64()),
            "exchange": table["exchange"]}
    out = pa.table({c: cols[c] for c in _RAW.names}).cast(_RAW)
    return out.filter(keep), len(table) - sum(1 for v in isin if v is not None)


def join_early_prices(folder: str | Path) -> Joined:
    """Write `prices_raw.<year>.parquet` into the folder's model release for every year before 2013 that `history-prices` has exchange files for,
    and bring the table's manifest up to date. Safe to run again: a year whose file is already the same is left alone."""
    store = DirReleases(folder)
    files: dict[int, list[str]] = defaultdict(list)
    for name in store.assets(HISTORY_TAG):
        m = _PRICE_FILE.fullmatch(name)
        if m and int(m["year"]) < JOIN_BEFORE:
            files[int(m["year"])].append(name)
    lookup, joined, spans = _isin_lookup(store), Joined(), {}
    for year, names in sorted(files.items()):
        table = pa.concat_tables([pq.read_table(pa.BufferReader(store.get(HISTORY_TAG, n))) for n in sorted(names)], promote_options="default")
        out, dropped = _as_prices_raw(table, lookup)
        sink = pa.BufferOutputStream()
        pq.write_table(out, sink, compression="zstd")
        name = f"prices_raw.{year}.parquet"
        if store.get(MODEL_TAG, name) != sink.getvalue().to_pybytes():
            store.put(MODEL_TAG, name, sink.getvalue().to_pybytes())
        joined.rows[year] = len(out)
        if dropped:
            joined.unmapped[year] = dropped
        days = pc.min_max(out["date"]).as_py() if len(out) else None
        spans[name] = {"first": days["min"].isoformat(), "last": days["max"].isoformat()} if days else {}
    if spans:
        _write_manifest(store, "prices_raw", spans)
    (Path(folder) / JOIN_REPORT).write_text(json.dumps({"rows": joined.rows, "unmapped": joined.unmapped}, sort_keys=True))
    return joined


@dataclass
class Coverage:
    price_years: dict[str, list[int]]
    price_span: dict[str, tuple[str, str]]
    tri_span: tuple[str, str] | None
    tri_rows: int
    master: dict | None
    tables: dict[str, list[str]]  # model table -> its file periods, a year or a day ("whole" for a table kept as one file)
    history_files: list[str]
    gaps: list[str]

    def render(self) -> str:
        lines = ["Real local history"]
        for ex, years in self.price_years.items():
            lines.append(f"  prices {ex}: {_ranges(years)} ({self.price_span[ex][0]} to {self.price_span[ex][1]})")
        lines.append(f"  nifty50 tri: {self.tri_span[0]} to {self.tri_span[1]} ({self.tri_rows} days)" if self.tri_span else "  nifty50 tri: none")
        if self.master:
            m = self.master
            lines.append(f"  master: {m['stocks']} stocks, {m['labelled']} with an industry, {m['delisted']} delisted; labels known from {m['known_from'][0]} to {m['known_from'][1]}")
        for t, periods in self.tables.items():
            if t not in ("prices_raw", "master"):
                lines.append(f"  model {t}: {periods[0]} to {periods[-1]}" if len(periods) > 1 else f"  model {t}: {periods[0]}")
        lines.append(f"  history-prices: {', '.join(self.history_files) or 'nothing'}")
        lines += [f"GAP {g}" for g in self.gaps] or ["no gaps"]
        return "\n".join(lines)


def _ranges(years: list[int]) -> str:
    out, i = [], 0
    while i < len(years):
        j = i
        while j + 1 < len(years) and years[j + 1] == years[j] + 1:
            j += 1
        out.append(str(years[i]) if i == j else f"{years[i]}-{years[j]}")
        i = j + 1
    return ", ".join(out)


class RealHistory:
    """The folder as the Replay and the families see it: the price reader over its model release, and a report of what it holds."""

    def __init__(self, folder: str | Path, tri_csv: str | Path = TRI_CSV):
        self.folder, self.tri_csv = Path(folder), Path(tri_csv)

    def store(self) -> DirReleases:
        if not any((self.folder / MODEL_TAG).glob("prices_raw.*.parquet")):
            raise HistoryMissing(f"no real local history at {self.folder}: run the loader (python -m stockpilot.platform.real_history)")
        return DirReleases(self.folder)

    def prices(self) -> PriceReader:
        return PriceReader(ModelReader(self.store()))

    def coverage(self) -> Coverage:
        store = self.store()
        years: dict[str, set[int]] = defaultdict(set)
        spans: dict[str, tuple[str, str]] = {}
        for y in table_years(store, "prices_raw"):
            t = pq.read_table(self.folder / MODEL_TAG / f"prices_raw.{y}.parquet", columns=["exchange", "date"])
            for ex in pc.unique(t["exchange"]).to_pylist():
                lo_hi = pc.min_max(t.filter(pc.equal(t["exchange"], ex))["date"]).as_py()
                years[ex] |= {lo_hi["min"].year, lo_hi["max"].year}
                lo, hi = lo_hi["min"].isoformat(), lo_hi["max"].isoformat()
                spans[ex] = (min(spans.get(ex, (lo, hi))[0], lo), max(spans.get(ex, (lo, hi))[1], hi))
        price_years = {ex: sorted(ys) for ex, ys in sorted(years.items())}
        gaps = [f"{ex} has no prices for {y}" for ex, ys in price_years.items() for y in range(ys[0], ys[-1] + 1) if y not in ys]
        joined = json.loads((self.folder / JOIN_REPORT).read_text()) if (self.folder / JOIN_REPORT).exists() else {"rows": {}, "unmapped": {}}
        for y, dropped in sorted(joined["unmapped"].items()):
            share = dropped / (dropped + joined["rows"].get(y, 0))
            if share >= UNMAPPED_GAP:
                gaps.append(f"{y}: {share:.0%} of the rows have no ISIN and are left out")
        tri_span, tri_rows = None, 0
        if self.tri_csv.exists():
            days = [line.split(",")[0] for line in self.tri_csv.read_text().splitlines()[1:] if line]
            tri_span, tri_rows = ((days[0], days[-1]), len(days)) if days else (None, 0)
        if not tri_span:
            gaps.append(f"{self.tri_csv.name} is missing: no total-return index")
        tables = {}
        for t in MODEL_TABLES:
            periods = sorted((m["period"] or "" for n in store.assets(MODEL_TAG) if (m := _TABLE_FILE.fullmatch(n)) and m["table"] == t))
            if periods:
                tables[t] = [p for p in periods if p] or ["whole"]  # a table kept as year or day files may also hold a whole-table file; the periods say the span
            else:
                gaps.append(f"model table {t} is missing")
        history = sorted(n for n in store.assets(HISTORY_TAG) if n in HISTORY_FILES)
        gaps += [f"history-prices {n} is missing" for n in HISTORY_FILES if n not in history]
        master = self._master()
        first_price = min((lo for lo, _ in spans.values()), default=None)
        if master and first_price and master["known_from"][0] > first_price:
            gaps.append(f"master labels are dated only from {master['known_from'][0]}: no sector history before it")
        return Coverage(price_years, spans, tri_span, tri_rows, master, tables, history, gaps)

    def _master(self) -> dict | None:
        p = self.folder / MODEL_TAG / "master.parquet"
        if not p.exists():
            return None
        t = pq.read_table(p, columns=["industry", "delisted_on", "known_from"])
        known = pc.min_max(t["known_from"]).as_py()
        return {"stocks": len(t), "labelled": len(t) - t["industry"].null_count, "delisted": len(t) - t["delisted_on"].null_count,
                "known_from": (known["min"].isoformat(), known["max"].isoformat()) if known["min"] else ("none", "none")}


def main(argv: list[str] | None = None, remote=None) -> int:
    ap = argparse.ArgumentParser(description="Load the real local history and report what it holds")
    ap.add_argument("--folder", default=str(DEFAULT_FOLDER), help="the local release folder (outside git)")
    ap.add_argument("--repo", default=REPO)
    ap.add_argument("--offline", action="store_true", help="skip the download: join and report what the folder already holds")
    a = ap.parse_args(argv)
    if not a.offline:
        from .releases import GithubReleases

        print(f"fetched {fetch(remote or GithubReleases(a.repo), a.folder)} files into {a.folder}", file=sys.stderr)
    joined = join_early_prices(a.folder)
    print(f"joined {sum(joined.rows.values())} rows for {len(joined.rows)} years before {JOIN_BEFORE}; unmapped by year: {json.dumps(joined.unmapped)}", file=sys.stderr)
    try:
        print(RealHistory(a.folder).coverage().render())
    except HistoryMissing as e:
        print(f"STOP {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
