"""One-time recorder of real source answers for tests (spec #372). Stdlib only; run on GitHub Actions (fixtures.yml).

It reads `py/tests/fixtures/real/PLAN.json` and fetches every URL the plan names, writing each answer in the replay layout
that `stockpilot.platform.client.replay_transport` reads: `<root>/<host>/<sha1(path + "?" + query)[:20]>` plus a `.status`
sidecar. The URLs are the Jobs' own URL strings, so a Job replays these recordings without a miss. 200 and 404 answers are
written (a 404 is a real answer: a holiday); an answer refused after every retry (403, 429, 5xx, a cookie wall) is only
listed in MANIFEST.json, so a replay of it fails loudly instead of pretending.

Two sets: `recent` (about 400 trading days, 30 symbols) and `long` (every older day reachable, 5 symbols). Daily files are
trimmed to the set's symbols (header kept): the rows kept are the source's real rows.

    record_fixtures.py record PLAN.json OUT --shard I --shards N   one runner's share, into OUT with MANIFEST.part-I.json
    record_fixtures.py merge PLAN.json PARTS_DIR                    clean the plan's folder, move the parts in, fit the
                                                                    size budget, write MANIFEST.json
"""

from __future__ import annotations

import csv
import hashlib
import http.cookiejar
import io
import json
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "real"
BROWSER = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
}
NSE_HOME = "https://www.nseindia.in/"
LANE_HEADERS = {
    "nse": {**BROWSER, "Referer": "https://www.nseindia.in/all-reports"},
    "nse_api": {**BROWSER, "Accept": "application/json, text/plain, */*", "Referer": NSE_HOME},
    "bse": {**BROWSER, "Referer": "https://www.bseindia.com/", "Origin": "https://www.bseindia.com"},
    "other": BROWSER,
}
RETRIES = 3


def replay_path(root: Path, url: str) -> Path:
    """The same path as `stockpilot.platform.client._path` (copied: that package imports non-stdlib modules)."""
    u = urlsplit(url)
    return root / u.netloc / hashlib.sha1((u.path + "?" + u.query).encode()).hexdigest()[:20]


# ---- dates and URL expansion -------------------------------------------------------------------------------------------

def weekdays(end: date, n: int) -> list[date]:
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= timedelta(days=1)
    return sorted(out)


def weekdays_between(a: date, b: date) -> list[date]:
    return [a + timedelta(days=i) for i in range((b - a).days + 1) if (a + timedelta(days=i)).weekday() < 5]


def calendar_days(end: date, n: int) -> list[date]:
    return [end - timedelta(days=i) for i in range(n - 1, -1, -1)]


def symbols_of(group: dict, plan: dict) -> list[str]:
    return plan["long_symbols"] if group.get("set") == "long" else plan["symbols"]


def _days(dates: dict, plan: dict) -> list[date]:
    through = date.fromisoformat(dates.get("through", plan["end"]))
    if "weekdays" in dates:
        return weekdays(through, dates["weekdays"])
    if "weekdays_between" in dates:
        a, b = (date.fromisoformat(x) for x in dates["weekdays_between"])
        return weekdays_between(a, b)
    if "days" in dates:
        return calendar_days(through, dates["days"])
    return [date.fromisoformat(x) for x in dates["list"]]


def _template(group: dict, d: date) -> str:
    """`url`, or the first `url_by_date` rule whose `from` is on or before the day (a source that changed format)."""
    for rule in group.get("url_by_date", []):
        if "from" not in rule or d >= date.fromisoformat(rule["from"]):
            return rule["url"]
    return group["url"]


def expand(group: dict, plan: dict) -> list[dict]:
    """Every request a group makes: [{url, key, day}]. Templates use {d} (a date), {MON} (its month as JAN), {s} (a symbol), {start} and {end}."""
    end = date.fromisoformat(plan["end"])
    start = end - timedelta(days=group.get("from_days", 0))
    if "urls" in group:
        return [{"url": u, "key": u, "day": None} for u in group["urls"]]
    if group.get("dates"):
        return [{"url": _template(group, d).format(d=d, MON=d.strftime("%b").upper(), start=start, end=end), "key": d.isoformat(), "day": d.isoformat()}
                for d in _days(group["dates"], plan)]
    if group.get("per_symbol"):
        return [{"url": group["url"].format(s=s, start=start, end=end), "key": s, "day": None} for s in symbols_of(group, plan)]
    return [{"url": group["url"].format(start=start, end=end), "key": "one", "day": None}]


def shard_of(reqs: list[dict], shard: int, shards: int) -> list[dict]:
    return [r for i, r in enumerate(reqs) if i % shards == shard]


# ---- trimming (pure) ---------------------------------------------------------------------------------------------------

def trim_csv(text: str, columns: list[str], keep: set[str]) -> tuple[str, int, int]:
    """Keep the header and the rows whose value in any of `columns` (names compared stripped) is in `keep`."""
    rows = list(csv.reader(io.StringIO(text)))
    if not rows:
        return text, 0, 0
    header = [h.strip().lstrip("﻿") for h in rows[0]]
    idx = [i for i, h in enumerate(header) if h in columns]
    body = [r for r in rows[1:] if r]
    kept = [r for r in body if any(i < len(r) and r[i].strip() in keep for i in idx)]
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\r\n" if "\r\n" in text[:4096] else "\n")
    w.writerow(rows[0])
    w.writerows(kept)
    return out.getvalue(), len(body), len(kept)


def trim_zip_csv(blob: bytes, columns: list[str], keep: set[str]) -> tuple[bytes, int, int]:
    """The zip's one CSV member trimmed like `trim_csv`, zipped again under the same member name."""
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        name = z.namelist()[0]
        raw = z.read(name)
    bom = raw.startswith(b"\xef\xbb\xbf")
    text, seen, kept = trim_csv(raw.decode("utf-8-sig"), columns, keep)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(name, (b"\xef\xbb\xbf" if bom else b"") + text.encode())
    return out.getvalue(), seen, kept


def trim_json_list(blob: bytes, field: str, keep: set[str]) -> tuple[bytes, int, int]:
    """A JSON list (or {data: [...]}) cut to the items whose `field` is in `keep`."""
    doc = json.loads(blob)
    items = doc if isinstance(doc, list) else doc.get("data", [])
    kept = [x for x in items if isinstance(x, dict) and str(x.get(field, "")).strip() in keep]
    out = kept if isinstance(doc, list) else {**doc, "data": kept}
    return json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode(), len(items), len(kept)


def apply_trim(trim: dict, body: bytes, keep: set[str], newest: bool) -> tuple[bytes, str | None]:
    """The trimmed body and the manifest note (None when untrimmed)."""
    if trim.get("keep_full_newest") and newest:
        return body, None
    if "csv" in trim and body.startswith(b"PK"):  # a source that changed format: older days come zipped
        trim = {"zip_csv": trim["csv"]}
    if "csv" in trim:
        text, seen, kept = trim_csv(body.decode("utf-8-sig"), trim["csv"], keep)
        return (b"\xef\xbb\xbf" if body.startswith(b"\xef\xbb\xbf") else b"") + text.encode(), f"{kept} of {seen} rows: plan symbols by {'/'.join(trim['csv'])}, header kept"
    if "zip_csv" in trim:
        blob, seen, kept = trim_zip_csv(body, trim["zip_csv"], keep)
        return blob, f"{kept} of {seen} rows: plan symbols by {'/'.join(trim['zip_csv'])}, header kept, re-zipped"
    if "json_field" in trim:
        blob, seen, kept = trim_json_list(body, trim["json_field"], keep)
        return blob, f"{kept} of {seen} items: plan symbols by {trim['json_field']}"
    return body, None


def is_refusal(kind: str, status: int, body: bytes) -> str | None:
    """Why an answer is not a real answer, or None. 200 and 404 are answers; HTML where a file or JSON belongs is a wall."""
    if status == 404:
        return None
    if status != 200:
        return f"HTTP {status}"
    head = body[:200].lstrip().lower()
    if kind == "json" and head[:1] not in (b"[", b"{"):
        return "not JSON (a cookie wall or error page)"
    if kind in ("csv", "zip", "file") and head.startswith((b"<!doc", b"<html")):
        return "HTML page instead of a file"
    if kind == "zip" and not body.startswith(b"PK"):
        return "not a zip"
    return None


def pick_xbrl(rows: list[dict], type_contains: str = "", quarters: int | None = None, period: str = "qe_Date",
              created: str = "creation_Date") -> list[dict]:
    """Per period end, the one financial filing to keep (consolidated first, then the newest filing), newest `quarters`
    (all when None). The new integrated filing names its fields qe_Date/creation_Date; the old results index toDate/broadCastDate."""
    def when(r, k):
        for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
            try:
                return datetime.strptime((r.get(k) or "").strip().title(), fmt)  # noqa: DTZ007
            except ValueError:
                continue
        return datetime(1970, 1, 1)  # noqa: DTZ001
    best: dict[str, dict] = {}
    for r in rows:
        if type_contains.lower() not in str(r.get("type", "")).lower() or not r.get("xbrl") or not r.get(period):
            continue
        if not str(r["xbrl"]).startswith("http"):
            continue
        rank = (str(r.get("consolidated", "")).lower().startswith("consolidated"), when(r, created))
        cur = best.get(r[period])
        if cur is None or rank > cur[0]:
            best[r[period]] = (rank, r)
    order = sorted(best, key=lambda q: when({"q": q}, "q"), reverse=True)[:quarters]
    return [best[q][1] for q in order]


# ---- fetching ----------------------------------------------------------------------------------------------------------

class Lane:
    """One host family: its own cookie jar, headers and pacing. Used from one thread."""

    def __init__(self, name: str, interval: float):
        self.name, self.interval, self._last = name, interval, 0.0
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.primed = name != "nse_api"

    def _pace(self):
        wait = self.interval - (time.monotonic() - self._last)
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()

    def raw_get(self, url: str) -> tuple[int, bytes]:
        self._pace()
        req = urllib.request.Request(url, headers=LANE_HEADERS[self.name])
        try:
            with self.opener.open(req, timeout=60) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read() or b""
        except OSError as e:
            return 599, str(e).encode()

    def prime(self):
        """The NSE site sets its cookies on a page GET (the page itself may answer 403)."""
        self.raw_get(NSE_HOME)
        self.primed = True

    def get(self, url: str, kind: str) -> tuple[int, bytes, str | None, int]:
        why, status, body = None, 0, b""
        for attempt in range(RETRIES):
            if not self.primed:
                self.prime()
            status, body = self.raw_get(url)
            why = is_refusal(kind, status, body)
            if why is None:
                return status, body, None, attempt + 1
            if self.name == "nse_api":
                self.primed = False
            time.sleep(3 * (attempt + 1))
        return status, body, why, RETRIES


def select_groups(plan: dict, only: str) -> list[dict]:
    """The plan's groups, or just the comma-separated names in `only` (a run that adds one source to the recordings)."""
    if not only.strip():
        return plan["groups"]
    names = [n.strip() for n in only.split(",") if n.strip()]
    unknown = [n for n in names if n not in {g["name"] for g in plan["groups"]}]
    if unknown:
        raise ValueError(f"not in the plan: {', '.join(unknown)}")
    return [g for g in plan["groups"] if g["name"] in names]


class Recorder:
    """One runner's share of the plan. Shard 0 also records every group that is not split (`shard` false) and phase 3."""

    def __init__(self, plan: dict, out: Path, shard: int = 0, shards: int = 1, only: str = ""):
        self.plan, self.out, self.shard, self.shards, self.only = plan, out, shard, shards, only
        self.isin_of: dict[str, str] = {}  # symbol -> ISIN, from the NSE list (BSE files carry no NSE symbol)
        self.entries: list[dict] = []
        self.lock = threading.Lock()
        self.lanes = {name: Lane(name, iv) for name, iv in plan["lanes"].items()}

    def keep_for(self, group: dict) -> set[str]:
        syms = symbols_of(group, self.plan)
        codes = self.plan.get("bse_codes", {})
        return set(syms) | {self.isin_of[s] for s in syms if s in self.isin_of} | {codes[s] for s in syms if s in codes}

    def record(self, group: dict, req: dict, newest: bool, lane: Lane):
        status, body, why, tries = lane.get(req["url"], group.get("kind", "any"))
        entry = {"set": group.get("set", "recent"), "group": group["name"], "job": group.get("job"), "key": req["key"],
                 "url": req["url"], "status": status, "tries": tries}
        if why:
            entry.update(refused=why, path=None, bytes=0)
            print(f"REFUSED {group['name']} {req['key']}: {why}", flush=True)
        else:
            note = None
            if status == 200 and group.get("trim"):
                try:
                    body, note = apply_trim(group["trim"], body, self.keep_for(group), newest)
                except (ValueError, KeyError, IndexError, zipfile.BadZipFile, json.JSONDecodeError, UnicodeDecodeError) as e:
                    note = f"untrimmed: {type(e).__name__}"
            p = replay_path(self.out, req["url"])
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(body)
            p.with_name(p.name + ".status").write_text(str(status))
            entry.update(path=str(p.relative_to(self.out)), bytes=len(body), trimmed_to=note)
        with self.lock:
            self.entries.append(entry)
        return entry, body

    def mine(self, group: dict) -> bool:
        return group.get("shard", False) or self.shard == 0

    def run_group(self, group: dict):
        lane = self.lanes[group["lane"]]
        reqs = expand(group, self.plan)
        full = group.get("trim", {}).get("keep_full_newest", 0)
        newest = {r["key"] for r in sorted(reqs, key=lambda r: r["key"])[-full:]} if full else set()
        if group.get("shard"):
            reqs = shard_of(reqs, self.shard, self.shards)
        for r in reqs:
            entry, body = self.record(group, r, r["key"] in newest, lane)
            if group.get("paged") and entry["status"] == 200 and not entry.get("refused"):
                self._more_pages(group, r, body, lane)
        print(f"done {group['name']}: {len(reqs)} requests", flush=True)

    def _more_pages(self, group, req, body, lane):
        try:
            doc = json.loads(body)
        except json.JSONDecodeError:
            return
        if not isinstance(doc, dict) or not isinstance(doc.get("data"), list):
            return
        total, size = int(doc.get("totalCount") or 0), len(doc["data"])
        page = 1
        while size and total > page * size and page < 10:
            page += 1
            self.record(group, {"url": f"{req['url']}&page={page}", "key": f"{req['key']}#p{page}"}, False, lane)

    def run_follow(self, group: dict):
        """Requests named inside answers already recorded (the XBRL file of each kept filing)."""
        f = group["follow"]
        lane = self.lanes[group["lane"]]
        wanted = set(symbols_of(group, self.plan))
        by_symbol: dict[str, list] = {}
        for e in self.entries:
            sym = e["key"].split("#")[0]
            if e["group"] == f["from"] and e.get("path") and e["status"] == 200 and sym in wanted:
                try:
                    doc = json.loads((self.out / e["path"]).read_bytes())
                except json.JSONDecodeError:
                    continue
                rows = doc if isinstance(doc, list) else doc.get("data", [])
                by_symbol.setdefault(sym, []).extend(x for x in rows if isinstance(x, dict))
        n = 0
        for sym in sorted(by_symbol):
            picked = pick_xbrl(by_symbol[sym], f.get("type_contains", ""), f.get("quarters"), f.get("period", "qe_Date"), f.get("created", "creation_Date"))
            for r in picked:
                self.record(group, {"url": r[f["field"]], "key": f"{sym}:{r[f.get('period', 'qe_Date')]}"}, False, lane)
                n += 1
        print(f"done {group['name']}: {n} requests", flush=True)

    def learn_isins(self):
        for e in self.entries:
            if e["group"] == "n8" and e.get("path"):
                text = (self.out / e["path"]).read_bytes().decode("utf-8-sig")
                for r in csv.DictReader(io.StringIO(text)):
                    r = {k.strip(): (v or "").strip() for k, v in r.items() if k}
                    if r.get("SYMBOL") and r.get("ISIN NUMBER"):
                        self.isin_of[r["SYMBOL"]] = r["ISIN NUMBER"]

    def run(self):
        groups = select_groups(self.plan, self.only)
        for g in groups:  # phase 1, on every runner: the lists (the BSE trim needs the ISINs)
            if g.get("phase") == 1:
                self.run_group(g)
        self.learn_isins()
        by_lane: dict[str, list] = {}
        for g in groups:  # phase 2: each lane in its own thread, its groups in plan order
            if g.get("phase", 2) == 2 and self.mine(g):
                by_lane.setdefault(g["lane"], []).append(g)
        threads = [threading.Thread(target=lambda gs=gs: [self.run_group(g) for g in gs]) for gs in by_lane.values()]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        if self.shard == 0:
            for g in groups:  # phase 3: requests named by earlier answers
                if g.get("phase") == 3:
                    self.run_follow(g)


# ---- merging the runners' parts ----------------------------------------------------------------------------------------

def merge_entries(parts: list[list[dict]]) -> list[dict]:
    """One entry per URL (the lists are fetched by every runner): an answer beats a refusal."""
    best: dict[str, dict] = {}
    for entries in parts:
        for e in entries:
            cur = best.get(e["url"])
            if cur is None or (cur.get("refused") and not e.get("refused")):
                best[e["url"]] = e
    return sorted(best.values(), key=lambda e: (e["set"], e["group"], e["key"]))


def total_bytes(entries: list[dict]) -> int:
    return sum(e.get("bytes", 0) for e in entries if e.get("path"))


def fit_budget(entries: list[dict], limit: int, drop_order: list[str]) -> list[dict]:
    """Over `limit` bytes: drop whole groups' recordings, oldest first, in `drop_order`. Returns the dropped entries."""
    dropped = []
    for name in drop_order:
        mine = sorted((e for e in entries if e["group"] == name and e.get("path")), key=lambda e: e["key"])
        while total_bytes(entries) > limit and mine:
            e = mine.pop(0)
            dropped.append(dict(e))
            e.update(path=None, bytes=0, dropped="over the size budget")
    return dropped


def summary(entries: list[dict]) -> dict:
    counts: dict[str, dict] = {}
    for e in entries:
        c = counts.setdefault(e["group"], {"set": e["set"], "job": e.get("job"), "requests": 0, "ok": 0, "404": 0, "refused": 0,
                                           "dropped": 0, "bytes": 0, "earliest_ok": None})
        c["requests"] += 1
        if e.get("refused"):
            c["refused"] += 1
        elif e.get("dropped"):
            c["dropped"] += 1
        elif e["status"] == 404:
            c["404"] += 1
        else:
            c["ok"] += 1
            if len(e["key"]) == 10 and e["key"][4] == "-" and (c["earliest_ok"] is None or e["key"] < c["earliest_ok"]):
                c["earliest_ok"] = e["key"]
        c["bytes"] += e.get("bytes", 0)
    return counts


class IncompleteParts(Exception):
    """A runner's part is missing, cut off or empty (a cancelled or timed-out shard). Nothing is merged or committed."""


def read_parts(parts_dir: Path, shards: int) -> list[tuple[Path, list[dict]]]:
    found: dict[int, tuple[Path, list[dict]]] = {}
    for f in parts_dir.rglob("MANIFEST.part-*.json"):
        try:
            n = int(f.name.removeprefix("MANIFEST.part-").removesuffix(".json"))
        except ValueError as e:
            raise IncompleteParts(f"{f.name}: not a shard's part") from e
        try:
            entries = json.loads(f.read_text())
        except json.JSONDecodeError as e:
            raise IncompleteParts(f"shard {n}: its part is unreadable ({e.msg})") from e
        if not entries:
            raise IncompleteParts(f"shard {n}: its part holds no recordings")
        found[n] = (f.parent, entries)
    missing = [n for n in range(shards) if n not in found]
    if missing:
        raise IncompleteParts(f"missing parts for shards {missing} (cancelled or timed out): refusing to merge")
    return [found[n] for n in range(shards)]


def merge(plan: dict, root: Path, parts_dir: Path, shards: int) -> dict:
    """Add the runners' parts to the recordings already in `root`. Never deletes: a fresh answer replaces the same URL's
    old one, a refusal never replaces an answer, and a part that is missing or empty stops everything before a file moves."""
    parts = read_parts(parts_dir, shards)
    old = root / "MANIFEST.json"
    before = json.loads(old.read_text())["entries"] if old.exists() else []
    for base, _ in parts:
        for f in base.rglob("*"):
            if f.is_file() and not f.name.startswith("MANIFEST."):
                dest = root / f.relative_to(base)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(f.read_bytes())
    entries = merge_entries([e for _, e in parts] + [before])
    for e in fit_budget(entries, plan["budget_mb"] * 1_000_000, plan.get("drop_order", [])):
        if any(o.get("path") == e["path"] for o in entries):  # another kept entry reads the same file
            continue
        (root / e["path"]).unlink(missing_ok=True)
        (root / (e["path"] + ".status")).unlink(missing_ok=True)
    return {
        "about": "Real source answers in the replay layout: stockpilot.platform.client.replay_transport(<this folder>). "
                 "Each entry: url -> path (relative to this folder; a .status sidecar holds the HTTP status). set is recent "
                 "(about 400 trading days, `symbols`) or long (older days, `long_symbols`); trimmed_to says how a file was cut; "
                 "refused and dropped entries have no file. counts[*].earliest_ok is the earliest day answered.",
        "recorded_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "end": plan["end"],
        "symbols": plan["symbols"],
        "long_symbols": plan["long_symbols"],
        "total_bytes": total_bytes(entries),
        "counts": summary(entries),
        "entries": entries,
    }


def main(argv: list[str]) -> int:
    cmd, plan_path, where = argv[1], Path(argv[2]), Path(argv[3])
    plan = json.loads(plan_path.read_text())
    if cmd == "record":
        shard = int(argv[argv.index("--shard") + 1]) if "--shard" in argv else 0
        shards = int(argv[argv.index("--shards") + 1]) if "--shards" in argv else 1
        where.mkdir(parents=True, exist_ok=True)
        only = argv[argv.index("--groups") + 1] if "--groups" in argv else ""
        rec = Recorder(plan, where, shard, shards, only)
        rec.run()
        (where / f"MANIFEST.part-{shard}.json").write_text(json.dumps(rec.entries, ensure_ascii=False))
        print(json.dumps(summary(rec.entries), indent=1))
        return 0
    if "--shards" not in argv:
        print("NOT MERGED: --shards is required (the number of runners whose parts must all be there)", file=sys.stderr)
        return 1
    shards = int(argv[argv.index("--shards") + 1])
    try:
        m = merge(plan, plan_path.parent, where, shards)
    except IncompleteParts as e:
        print(f"NOT MERGED: {e}", file=sys.stderr)
        return 1
    (plan_path.parent / "MANIFEST.json").write_text(json.dumps(m, indent=1, ensure_ascii=False) + "\n")
    for name, c in m["counts"].items():
        print(f"{name:14} {c}")
    print(f"total {m['total_bytes'] / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
