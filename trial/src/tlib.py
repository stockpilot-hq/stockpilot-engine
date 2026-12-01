"""Shared fetch helper: polite headers, status counting, throttle stop, stats log."""
import datetime as dt
import gzip
import json
import os
import pathlib
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import httpx

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
ARCH = os.environ.get("NSE_ARCH", "https://nsearchives.nseindia.com")
WWW = os.environ.get("NSE_WWW", "https://www.nseindia.in")
THROTTLE = {403, 429, 503}


def ddmmyyyy(d): return d.strftime("%d%m%Y")
def ddmmyy(d): return d.strftime("%d%m%y")
def yyyymmdd(d): return d.strftime("%Y%m%d")
def dmy(d): return d.strftime("%d-%m-%Y")


def weekdays(end: dt.date, days: int):
    out = []
    d = end
    for _ in range(days):
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return sorted(out)


class Fetcher:
    def __init__(self, tag, outdir, threads=4, interval=0.0, stop_after=3, json_api=False, timeout=40, cooldown_s=0, max_cooldowns=0):
        self.tag, self.out = tag, pathlib.Path(outdir)
        self.out.mkdir(parents=True, exist_ok=True)
        self.threads, self.interval, self.stop_after = threads, interval, stop_after
        self.rows, self.lock = [], threading.Lock()
        self.consec, self.stopped, self.stop_info = 0, False, None
        self.cooldown_s, self.max_cooldowns, self.cooldowns, self.paused_until = cooldown_s, max_cooldowns, [], 0.0
        self._next = 0.0
        self.client = httpx.Client(
            headers={"User-Agent": UA, "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9",
                     "Referer": WWW + "/" if json_api else WWW + "/all-reports"},
            timeout=timeout, follow_redirects=False, limits=httpx.Limits(max_connections=threads + 2))
        self.t0 = time.time()
        if json_api:
            try:
                r = self.client.get(WWW + "/", follow_redirects=True)
                self.log("prime", "home", r.status_code, len(r.content), 0, extra={'final': str(r.url)})
            except Exception as e:  # noqa: BLE001
                self.log("prime", "home", 0, 0, 0, err=repr(e)[:120])

    def log(self, source, key, status, nbytes, secs, attempts=1, err=None, extra=None):
        row = dict(tag=self.tag, source=source, key=key, status=status, bytes=nbytes,
                   secs=round(secs, 3), attempts=attempts, t=round(time.time() - self.t0, 2))
        if err: row["err"] = err
        if extra: row.update(extra)
        with self.lock:
            self.rows.append(row)

    def _pace(self):
        if not self.interval: return
        with self.lock:
            now = time.time()
            wait = max(0.0, self._next - now)
            self._next = max(now, self._next) + self.interval
        if wait: time.sleep(wait)

    def get(self, source, key, url, retries=2, headers=None, retry_throttle=True, stub_check=None):
        """Returns (status, bytes|None). status: http code, 0 conn error, -1 skipped, 299 html stub."""
        if self.stopped:
            self.log(source, key, -1, 0, 0)
            return -1, None
        status, body, t, n = 0, None, 0.0, 0
        err, loc = None, None
        for n in range(1, retries + 2):
            w = self.paused_until - time.time()
            if w > 0: time.sleep(w)
            self._pace()
            t = time.time()
            try:
                r = self.client.get(url, headers=headers)
                status, body, err = r.status_code, r.content, None
                loc = r.headers.get('location')
                if status == 200 and stub_check and stub_check(body):
                    status = 299
            except Exception as e:  # noqa: BLE001
                status, body, err = 0, None, repr(e)[:120]
            secs = time.time() - t
            if status in (200, 404, 299):
                break
            if status in (301, 302):
                break
            if status in THROTTLE and not retry_throttle:
                break
            time.sleep(1.5 * n)
        with self.lock:
            if status in THROTTLE:
                self.consec += 1
                if self.consec >= self.stop_after and not self.stopped:
                    info = dict(at_request=len(self.rows) + 1, t=round(time.time() - self.t0, 1), status=status, key=key)
                    if self.stop_info is None: self.stop_info = info
                    if len(self.cooldowns) < self.max_cooldowns:
                        self.cooldowns.append(info); self.consec = 0
                        self.paused_until = time.time() + self.cooldown_s
                    else:
                        self.stopped = True
            elif status in (200, 404, 299):
                self.consec = 0
        self.log(source, key, status, len(body or b""), secs, n, err, extra=({'loc': loc} if loc else None))
        return status, (body if status == 200 else None)

    def save(self, rel, data: bytes, compress=True):
        p = self.out / (rel + (".gz" if compress else ""))
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(gzip.compress(data, 6) if compress else data)
        return p.stat().st_size

    def map(self, fn, items):
        with ThreadPoolExecutor(self.threads) as ex:
            return list(ex.map(fn, items))

    def dump(self, name=None):
        name = name or f"stats-{self.tag}.jsonl"
        with open(self.out / name, "w") as f:
            for r in self.rows:
                f.write(json.dumps(r) + "\n")
        if self.stop_info:
            (self.out / f"stop-{self.tag}.json").write_text(json.dumps(dict(first=self.stop_info, cooldowns=self.cooldowns, gave_up=self.stopped)))


def html_stub(b: bytes) -> bool:
    return b[:200].lstrip().lower().startswith((b"<!doctype", b"<html", b"<"))
