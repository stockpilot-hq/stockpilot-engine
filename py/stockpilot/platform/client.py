"""Rate-limited source clients: retry, backoff, a circuit breaker; and the transports (live, replay, record)."""
from __future__ import annotations

import base64
import hashlib
import http.client
import json
import random
import threading
import time
import urllib.error
import urllib.request
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from .job import Policy, Session


BROWSER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"  # the one browser identity every source presents
MAX_WAIT = 120.0  # the longest a server's Retry-After or rate-limit reset can make a call wait
JITTER = 0.25  # backoff waits land within this fraction either side of the doubling schedule


@dataclass(frozen=True)
class Request:
    url: str
    headers: dict = field(default_factory=dict)
    runner: str = "r0"  # which runner (matrix leg) asks
    method: str = "GET"
    body: bytes | None = None
    source: str = ""  # the source's name, for the record


@dataclass(frozen=True)
class Swept:
    """What a sweep over many addresses got: the answers that arrived, the files the source lacks, and why it stopped early (None: it did not)."""

    arrived: dict = field(default_factory=dict)
    missing: list = field(default_factory=list)
    stopped: str | None = None
    refused: str | None = None  # the last refusal a skipped address got, so a sweep that got nothing can say why


@dataclass(frozen=True)
class Response:
    status: int
    body: bytes
    headers: dict = field(default_factory=dict)


Transport = Callable[[Request], Response]


class ReplayMiss(Exception):
    """Replay mode met a request with no recording. The whole run fails: nothing may reach the network."""


class Missing(Exception):
    """The source has no such file (404). A gap, not a failure. `response` is the answer that said so (None for a 200 read as absent)."""

    def __init__(self, reason: str, response: "Response | None" = None):
        super().__init__(reason)
        self.response = response


class Refused(Exception):
    """The source refused after every retry; another runner may still get it. `response` is the last answer (None if none came)."""

    def __init__(self, reason: str, response: "Response | None" = None):
        super().__init__(reason)
        self.response = response


def _headers(h) -> dict:
    """Lower-cased headers; every Set-Cookie is kept, one per line."""
    out = {k.lower(): v for k, v in h.items()}
    if cookies := h.get_all("set-cookie"):
        out["set-cookie"] = "\n".join(cookies)
    return out


BROWSER_HOSTS = ("yahoo.com",)  # answer 429 to a script's TLS from a runner (#535) and 200 to a browser's: these hosts go through curl_cffi


def _browser_transport(req: Request) -> Response:
    """One GET that presents Chrome's TLS fingerprint (what `yfinance` does); the same Response as `urllib_transport`."""
    from curl_cffi import requests as browser

    try:
        send = browser.get(req.url, headers=dict(req.headers), impersonate="chrome", timeout=60, allow_redirects=True) if req.method == "GET" and req.body is None else None
        res = send or browser.request(req.method, req.url, headers=dict(req.headers), data=req.body, impersonate="chrome", timeout=60, allow_redirects=True)
    except Exception as e:  # timeout, reset: treated as a refusal that retries
        return Response(599, str(e).encode())
    out = {k.lower(): v for k, v in res.headers.items()}
    if cookies := res.headers.get_list("set-cookie"):
        out["set-cookie"] = "\n".join(cookies)
    return Response(res.status_code, res.content, out)


def urllib_transport(req: Request) -> Response:
    host = urlsplit(req.url).hostname or ""
    if any(host == h or host.endswith("." + h) for h in BROWSER_HOSTS):
        return _browser_transport(req)
    r = urllib.request.Request(req.url, data=req.body, method=req.method, headers={"user-agent": "stockpilot-job", **req.headers})
    try:
        with urllib.request.urlopen(r, timeout=60) as res:
            body, headers = res.read(), _headers(res.headers)
            declared = headers.get("content-length", "")
            if declared.isdigit() and "content-encoding" not in headers and len(body) != int(declared):
                return Response(599, f"body cut off: {len(body)} of {declared} bytes".encode())
            return Response(res.status, body, headers)
    except urllib.error.HTTPError as e:
        return Response(e.code, e.read() or b"", _headers(e.headers))
    except (OSError, http.client.HTTPException) as e:  # timeout, reset, a body cut off midway: treated as a refusal that retries
        return Response(599, str(e).encode())


def door_transport(door) -> Transport:
    """The door source: `door://upload/<id>` is a file the owner uploaded, held as pieces behind the signed door. The answer is
    the whole file, pieces joined in order; an upload with no pieces is a 404. Nothing is cached, so nothing private is kept."""

    def answer(req: Request) -> Response:
        upload_id = req.url.rsplit("/", 1)[-1]
        first = door.upload_chunk(upload_id, 0)
        if not first["total"] or first["data"] is None:
            return Response(404, b"")
        pieces = [first["data"]] + [door.upload_chunk(upload_id, i)["data"] for i in range(1, first["total"])]
        if any(p is None for p in pieces):
            return Response(404, b"")
        return Response(200, b"".join(base64.b64decode(p) for p in pieces))

    return answer


def _member(url: str) -> tuple[str, str]:
    """(source host, the request's name inside a bundle): a hash of its path and query."""
    u = urlsplit(url)
    return u.netloc, hashlib.sha1((u.path + "?" + u.query).encode()).hexdigest()[:20]


class _Bundles:
    """The recorded answers under `<root>/<host>/<year>.zip`: (host, request name) -> member. A member is named
    `<request name>.<HTTP status>`, so the status lives inside the bundle. Where a request was recorded twice, the later wins.
    One reader per root and set of files, shared by every transport over it, so a test that asks again does not re-index 14,000 answers."""

    _shared: dict = {}
    _shared_lock = threading.Lock()

    @classmethod
    def of(cls, root: Path) -> "_Bundles":
        files = sorted(root.glob("*/*.zip"))
        manifest = root / "MANIFEST.json"
        files_and_manifest = files + ([manifest] if manifest.exists() else [])
        stamp = (str(root.resolve()), tuple((str(f), f.stat().st_mtime_ns, f.stat().st_size) for f in files_and_manifest))
        with cls._shared_lock:
            if stamp not in cls._shared:
                cls._shared = {stamp: cls(files, _refusals(root))}  # one root at a time is live; an older set of files is dropped
            return cls._shared[stamp]

    def __init__(self, files: list[Path], refused: dict[str, Response]):
        self.refused = refused
        self.lock = threading.Lock()
        self.zips = {f: zipfile.ZipFile(f) for f in files}
        self.index = {}
        for f, z in self.zips.items():
            for member in z.namelist():
                self.index[(f.parent.name, member.rpartition(".")[0])] = (f, member)

    def get(self, url: str) -> Response | None:
        found = self.index.get(_member(url))
        if found is None:
            return None
        f, member = found
        with self.lock:
            return Response(int(member.rpartition(".")[2]), self.zips[f].read(member))


def _refusals(root: Path) -> dict[str, Response]:
    """What the recorder saw refused after every retry (the manifest lists them, with no file): an HTML page where a file
    should be, or an HTTP error. Replayed as the same refusal, so the Job names a gap exactly as it did live."""
    manifest = root / "MANIFEST.json"
    if not manifest.exists():
        return {}
    out = {}
    for e in json.loads(manifest.read_text())["entries"]:
        if e.get("refused") and not e.get("path"):
            status = int(e["refused"].removeprefix("HTTP ")) if e["refused"].startswith("HTTP ") else e["status"]
            out[e["url"]] = Response(status, b"<html><body>refused</body></html>" if status == 200 else b"")
    return out


def replay_transport(root: str | Path) -> Transport:
    """Every request answers from the recorded bundles under `<root>/<host>/<year>.zip`; no recording fails the run."""
    root = Path(root)
    bundles: list[_Bundles] = []

    def answer(req: Request) -> Response:
        for attempt in (0, 1):  # a miss looks again once, in case something was recorded since the files were first read
            if attempt == 0 and bundles:
                found = bundles[0]
            else:
                bundles[:] = [_Bundles.of(root)]
                found = bundles[0]
            res = found.get(req.url)
            if res is not None:
                return res
            if req.url in found.refused:
                return found.refused[req.url]
        raise ReplayMiss(f"no recording for {req.url}")

    return answer


def store_answer(root: str | Path, url: str, res: Response) -> str:
    """Save one answer in the replay layout (this year's bundle for its source) and answer the source's host. An earlier answer to the same
    request is replaced, so a bundle holds one answer a request."""
    host, name = _member(url)
    bundle = Path(root) / host / f"{datetime.now(timezone.utc).year}.zip"
    bundle.parent.mkdir(parents=True, exist_ok=True)
    stale = []
    if bundle.exists():
        with zipfile.ZipFile(bundle) as z:
            stale = [m for m in z.namelist() if m.rpartition(".")[0] == name]
    if stale:  # rewrite the bundle without the old answer: a zip cannot drop a member in place
        with zipfile.ZipFile(bundle) as z:
            kept = [(m, z.read(m)) for m in z.namelist() if m not in stale]
        with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as z:
            for m, body in kept:
                z.writestr(m, body)
    with zipfile.ZipFile(bundle, "a", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{name}.{res.status}", res.body)
    return host


def record_into(root: str | Path, inner: Transport) -> Transport:
    """Wrap a transport so each answer is saved in the replay layout: appended to this year's bundle for its source."""
    lock = threading.Lock()

    def answer(req: Request) -> Response:
        res = inner(req)
        with lock:
            store_answer(root, req.url, res)
        return res

    return answer


def _wait_from(headers: dict, now: float) -> float | None:
    """The wait a server asked for: Retry-After (seconds or a date), else a rate-limit reset (seconds from now, or an epoch second)."""
    asked = headers.get("retry-after")
    if asked:
        if asked.strip().isdigit():
            return min(float(asked), MAX_WAIT)
        try:
            return min(max(0.0, parsedate_to_datetime(asked).timestamp() - now), MAX_WAIT)
        except (TypeError, ValueError):
            pass
    reset = headers.get("x-ratelimit-reset") or headers.get("ratelimit-reset")
    if reset and reset.strip().isdigit():
        value = float(reset)
        return min(max(0.0, value - now) if value > 1e9 else value, MAX_WAIT)
    return None


class Client:
    """One runner's view of one source, and the one way an outside request leaves the program: pacing, jittered backoff, Retry-After,
    the breaker, retries of 5xx, resets and cut-off bodies, a sign-in session renewed once after a 401, and a slow-down status that
    stops the source. Thread-safe: the fan-out pool shares it."""

    def __init__(self, transport: Transport, policy: Policy, runner: str, sleep: Callable[[float], None] = time.sleep, signin=None,
                 source: str = "", rng: Callable[[], float] = random.random, clock: Callable[[], float] | None = None):
        self.transport, self.policy, self.runner, self.sleep, self.signin = transport, policy, runner, sleep, signin
        self.clock = clock or time.monotonic  # the pacing's own time: a test hands a fake one that `sleep` moves, so a run's paced time is counted, not waited for
        self.source, self.rng = source, rng
        self._lock = threading.Lock()
        self._session_lock = threading.Lock()
        self._session: Session | None = None
        self._next = 0.0
        self._failures = 0
        self._last = "no attempt"  # the latest refusal reason: an open circuit names what opened it, not "no attempt"

    def _pace(self) -> None:
        if self.policy.min_interval <= 0:
            return
        with self._lock:
            now = self.clock()
            wait = max(0.0, self._next - now)
            self._next = max(now, self._next) + self.policy.min_interval
        if wait > 0:
            self.sleep(wait)

    def _plain(self, url: str, headers: dict | None = None) -> Response:
        self._pace()
        return self.transport(Request(url, {**self.policy.headers, **(headers or {})}, self.runner, source=self.source))

    def _signed_in(self) -> Session | None:
        if not self.signin:
            return None
        with self._session_lock:
            if self._session is None:
                self._session = self.signin(self._plain)
            return self._session

    def _backoff(self, attempt: int, res: Response | None) -> float:
        asked = _wait_from(res.headers, time.time()) if res is not None else None
        if asked is not None:
            return asked
        return self.policy.backoff * (2**attempt) * (1 + JITTER * (2 * self.rng() - 1))

    def sweep(self, urls) -> Swept:
        """Ask for each address in turn. A file the source lacks is noted and passed; a refusal is skipped; a slow-down (or an open circuit)
        stops the sweep, and what arrived stays."""
        arrived, missing, refused = {}, [], None
        for url in urls:
            try:
                arrived[url] = self.get(url)
            except Missing:
                missing.append(url)
            except Refused as e:
                refused = str(e)
                if self._failures >= self.policy.breaker:
                    return Swept(arrived, missing, str(e), refused)
        return Swept(arrived, missing, None, refused)

    def get(self, url: str, validators: dict | None = None) -> Response:
        """The 200 or 304 answer. Raises Missing (404) or Refused; ReplayMiss passes straight through."""
        headers = {}
        if validators:
            if validators.get("etag"):
                headers["If-None-Match"] = validators["etag"]
            if validators.get("last_modified"):
                headers["If-Modified-Since"] = validators["last_modified"]
        return self.call(url, headers=headers)

    def call(self, url: str, method: str = "GET", body: bytes | None = None, headers: dict | None = None) -> Response:
        """The 2xx or 304 answer to any request. Raises Missing (404) or Refused; ReplayMiss passes straight through."""
        headers = {**self.policy.headers, **(headers or {})}
        reason = self._last
        renewed = False
        res: Response | None = None
        for attempt in range(max(1, self.policy.retries)):
            if self._failures >= self.policy.breaker:
                raise Refused(f"circuit open after {self._failures} failures ({reason})")
            try:
                session = self._signed_in()
            except Exception as e:  # no cookie or crumb: a refusal like any other
                reason = f"sign-in failed: {e}"
                with self._lock:
                    self._failures += 1
                    self._last = reason
                continue
            asked, sent = url, headers
            if session:
                asked = url + ("&" if "?" in url else "?") + urlencode(session.params) if session.params else url
                sent = {**headers, **session.headers}
            self._pace()
            res = self.transport(Request(asked, sent, self.runner, method, body, self.source))
            if res.status in self.policy.halt:
                reason = f"HTTP {res.status}: the source said slow down; stopped"
                with self._lock:
                    self._failures, self._last = self.policy.breaker, reason
                raise Refused(reason, res)
            if res.status in self.policy.final:  # an answer, not a failure: asked once, and the breaker is left alone
                raise Refused(f"HTTP {res.status}", res)
            if res.status == 401 and self.signin:
                if renewed:
                    raise Refused("HTTP 401 after signing in again", res)
                renewed = True
                self._session = None  # the crumb went stale: sign in again, once, and go on at once
                continue
            if res.status == 404:
                raise Missing("404 no file", res)
            if res.status == 200 and self.policy.absent:
                gone = self.policy.absent(res)
                if gone:
                    raise Missing(gone)
            bad = None
            if 200 <= res.status < 300 or res.status == 304:
                bad = self.policy.reject(res) if (self.policy.reject and res.status == 200) else None
            else:
                bad = f"HTTP {res.status}"
            if bad is None:
                with self._lock:
                    self._failures = 0
                return res
            reason = bad
            with self._lock:
                self._failures += 1
                self._last = reason
            if attempt + 1 < self.policy.retries:
                self.sleep(self._backoff(attempt, res))
        raise Refused(reason, res)
