"""One-time recorder of real source answers for tests (spec #372). Stdlib only; run on GitHub Actions (fixtures.yml).

It reads `py/tests/fixtures/real/PLAN.json`, fetches every URL the plan names, and writes each answer in the replay layout
that `stockpilot.platform.client.replay_transport` reads: `<root>/<host>/<sha1(path + "?" + query)[:20]>` plus a `.status`
sidecar. The URLs are the Jobs' own URL strings, so a Job replays these recordings without a miss. 200 and 404 answers are
written (a 404 is a real answer: a holiday); an answer refused after every retry (403, 429, 5xx, a cookie wall) is only
listed in MANIFEST.json, so a replay of it fails loudly instead of pretending.

Big daily files are trimmed to the plan's symbols (header kept): the rows kept are the source's real rows.

    python py/stockpilot/tools/record_fixtures.py [PLAN.json]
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


def calendar_days(end: date, n: int) -> list[date]:
    return [end - timedelta(days=i) for i in range(n - 1, -1, -1)]


def expand(group: dict, plan: dict) -> list[dict]:
    """Every request a group makes: [{url, key, day}]. Templates use {d} (a date), {s} (a symbol), {start} and {end}."""
    end = date.fromisoformat(plan["end"])
    start = end - timedelta(days=group.get("from_days", 0))
    if "urls" in group:
        return [{"url": u, "key": u, "day": None} for u in group["urls"]]
    dates = group.get("dates")
    if dates:
        through = date.fromisoformat(dates.get("through", plan["end"]))
        if "weekdays" in dates:
            days = weekdays(through, dates["weekdays"])
        elif "days" in dates:
            days = calendar_days(through, dates["days"])
        else:
            days = [date.fromisoformat(x) for x in dates["list"]]
        return [{"url": group["url"].format(d=d, start=start, end=end), "key": d.isoformat(), "day": d.isoformat()} for d in days]
    if group.get("per_symbol"):
        return [{"url": group["url"].format(s=s, start=start, end=end), "key": s, "day": None} for s in plan["symbols"]]
    return [{"url": group["url"].format(start=start, end=end), "key": "one", "day": None}]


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
    if kind in ("csv", "zip") and head.startswith((b"<!doc", b"<html")):
        return "HTML page instead of a file"
    if kind == "zip" and not body.startswith(b"PK"):
        return "not a zip"
    return None


def pick_xbrl(rows: list[dict], type_contains: str, quarters: int) -> list[dict]:
    """Per period end, the one financial filing to keep (consolidated first, then the newest filing), newest `quarters`."""
    def when(r, k):
        for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
            try:
                return datetime.strptime((r.get(k) or "").strip().title(), fmt)  # noqa: DTZ007
            except ValueError:
                continue
        return datetime(1970, 1, 1)  # noqa: DTZ001
    best: dict[str, dict] = {}
    for r in rows:
        if type_contains.lower() not in str(r.get("type", "")).lower() or not r.get("xbrl") or not r.get("qe_Date"):
            continue
        rank = (str(r.get("consolidated", "")).lower().startswith("consolidated"), when(r, "creation_Date"))
        cur = best.get(r["qe_Date"])
        if cur is None or rank > cur[0]:
            best[r["qe_Date"]] = (rank, r)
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


class Recorder:
    def __init__(self, plan: dict, root: Path):
        self.plan, self.root = plan, root
        self.symbols = set(plan["symbols"])
        self.keep = set(self.symbols)  # plus the symbols' ISINs once the NSE list is in
        self.entries: list[dict] = []
        self.lock = threading.Lock()
        self.lanes = {name: Lane(name, iv) for name, iv in plan["lanes"].items()}

    def record(self, group: dict, req: dict, newest: bool, lane: Lane):
        status, body, why, tries = lane.get(req["url"], group.get("kind", "any"))
        entry = {"group": group["name"], "job": group.get("job"), "key": req["key"], "url": req["url"], "status": status, "tries": tries}
        if why:
            entry.update(refused=why, path=None, bytes=0)
            print(f"REFUSED {group['name']} {req['key']}: {why}", flush=True)
        else:
            note = None
            if status == 200 and group.get("trim"):
                try:
                    body, note = apply_trim(group["trim"], body, self.keep, newest)
                except (ValueError, KeyError, zipfile.BadZipFile, json.JSONDecodeError) as e:
                    note = f"untrimmed: {type(e).__name__}"
            p = replay_path(self.root, req["url"])
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(body)
            p.with_name(p.name + ".status").write_text(str(status))
            entry.update(path=str(p.relative_to(self.root)), bytes=len(body), trimmed_to=note)
        with self.lock:
            self.entries.append(entry)
        return entry, body

    def run_group(self, group: dict):
        lane = self.lanes[group["lane"]]
        reqs = expand(group, self.plan)
        full = group.get("trim", {}).get("keep_full_newest", 0)
        newest = {r["key"] for r in sorted(reqs, key=lambda r: r["key"])[-full:]} if full else set()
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
        by_symbol: dict[str, list] = {}
        for e in self.entries:
            if e["group"] == f["from"] and e.get("path") and e["status"] == 200:
                try:
                    doc = json.loads((self.root / e["path"]).read_bytes())
                except json.JSONDecodeError:
                    continue
                rows = doc if isinstance(doc, list) else doc.get("data", [])
                by_symbol.setdefault(e["key"].split("#")[0], []).extend(x for x in rows if isinstance(x, dict))
        n = 0
        for sym in sorted(by_symbol):
            for r in pick_xbrl(by_symbol[sym], f["type_contains"], f["quarters"]):
                self.record(group, {"url": r[f["field"]], "key": f"{sym}:{r['qe_Date']}"}, False, lane)
                n += 1
        print(f"done {group['name']}: {n} requests", flush=True)

    def learn_isins(self):
        """The plan symbols' ISINs, from the NSE list, so BSE files (no NSE symbol) trim to the same stocks."""
        for e in self.entries:
            if e["group"] == "n8" and e.get("path"):
                text = (self.root / e["path"]).read_bytes().decode("utf-8-sig")
                for r in csv.DictReader(io.StringIO(text)):
                    r = {k.strip(): (v or "").strip() for k, v in r.items() if k}
                    if r.get("SYMBOL") in self.symbols and r.get("ISIN NUMBER"):
                        self.keep.add(r["ISIN NUMBER"])

    def run(self):
        groups = self.plan["groups"]
        for g in groups:  # phase 1: the lists, one by one (the BSE trim needs the ISINs)
            if g.get("phase") == 1:
                self.run_group(g)
        self.learn_isins()
        by_lane: dict[str, list] = {}
        for g in groups:  # phase 2: each lane in its own thread, its groups in plan order
            if g.get("phase", 2) == 2:
                by_lane.setdefault(g["lane"], []).append(g)
        threads = [threading.Thread(target=lambda gs=gs: [self.run_group(g) for g in gs]) for gs in by_lane.values()]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        for g in groups:  # phase 3: requests named by earlier answers
            if g.get("phase") == 3:
                self.run_follow(g)
        self.fit_budget()

    def fit_budget(self):
        """Over the plan's byte budget: drop the oldest recordings of the plan's drop groups, in order."""
        limit = self.plan["budget_mb"] * 1_000_000
        for name in self.plan.get("drop_order", []):
            mine = sorted((e for e in self.entries if e["group"] == name and e.get("path")), key=lambda e: e["key"])
            while self.total() > limit and mine:
                e = mine.pop(0)
                p = self.root / e["path"]
                if not any(o is not e and o.get("path") == e["path"] for o in self.entries):
                    p.unlink(missing_ok=True)
                    p.with_name(p.name + ".status").unlink(missing_ok=True)
                e.update(path=None, bytes=0, dropped="over the size budget")

    def total(self) -> int:
        return sum(e.get("bytes", 0) for e in self.entries if e.get("path"))

    def manifest(self) -> dict:
        counts: dict[str, dict] = {}
        for e in self.entries:
            c = counts.setdefault(e["group"], {"job": e.get("job"), "requests": 0, "ok": 0, "404": 0, "refused": 0, "dropped": 0, "bytes": 0})
            c["requests"] += 1
            if e.get("refused"):
                c["refused"] += 1
            elif e.get("dropped"):
                c["dropped"] += 1
            elif e["status"] == 404:
                c["404"] += 1
            else:
                c["ok"] += 1
            c["bytes"] += e.get("bytes", 0)
        return {
            "about": "Real source answers in the replay layout (stockpilot.platform.client.replay_transport(<this folder>)). "
                     "Each entry: url -> path (relative to this folder; a .status sidecar holds the HTTP status). "
                     "trimmed_to says how a file was cut; refused entries have no file.",
            "recorded_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "end": self.plan["end"],
            "symbols": self.plan["symbols"],
            "total_bytes": self.total(),
            "counts": counts,
            "entries": sorted(self.entries, key=lambda e: (e["group"], e["key"])),
        }


def main(argv: list[str]) -> int:
    plan_path = Path(argv[1]) if len(argv) > 1 else ROOT / "PLAN.json"
    plan = json.loads(plan_path.read_text())
    root = plan_path.parent
    for p in root.iterdir():  # a fresh recording replaces the last one
        if p.is_dir():
            for f in sorted(p.rglob("*"), reverse=True):
                f.unlink() if f.is_file() else f.rmdir()
            p.rmdir()
    rec = Recorder(plan, root)
    rec.run()
    m = rec.manifest()
    (root / "MANIFEST.json").write_text(json.dumps(m, indent=1, ensure_ascii=False) + "\n")
    for name, c in m["counts"].items():
        print(f"{name:12} {c}")
    print(f"total {m['total_bytes'] / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
