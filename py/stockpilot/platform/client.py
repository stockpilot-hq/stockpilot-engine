"""Rate-limited source clients: retry, backoff, a circuit breaker; and the transports (live, replay, record)."""
from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from .job import Policy


@dataclass(frozen=True)
class Request:
    url: str
    headers: dict = field(default_factory=dict)
    runner: str = "r0"  # which runner (matrix leg) asks


@dataclass(frozen=True)
class Response:
    status: int
    body: bytes
    headers: dict = field(default_factory=dict)


Transport = Callable[[Request], Response]


class ReplayMiss(Exception):
    """Replay mode met a request with no recording. The whole run fails: nothing may reach the network."""


class Missing(Exception):
    """The source has no such file (404). A gap, not a failure."""


class Refused(Exception):
    """The source refused after every retry; another runner may still get it."""


def urllib_transport(req: Request) -> Response:
    r = urllib.request.Request(req.url, headers={"user-agent": "stockpilot-job", **req.headers})
    try:
        with urllib.request.urlopen(r, timeout=60) as res:
            return Response(res.status, res.read(), {k.lower(): v for k, v in res.headers.items()})
    except urllib.error.HTTPError as e:
        return Response(e.code, e.read() or b"", {k.lower(): v for k, v in e.headers.items()})
    except OSError as e:  # timeout, reset: treated as a refusal that retries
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


def _path(root: Path, url: str) -> Path:
    u = urlsplit(url)
    return root / u.netloc / hashlib.sha1((u.path + "?" + u.query).encode()).hexdigest()[:20]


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
    """Every request answers from recorded bytes under `<root>/<host>/<path-hash>`; no recording fails the run."""
    root = Path(root)
    refused = _refusals(root)

    def answer(req: Request) -> Response:
        p = _path(root, req.url)
        if not p.exists():
            if req.url in refused:
                return refused[req.url]
            raise ReplayMiss(f"no recording for {req.url}")
        status = int(p.with_name(p.name + ".status").read_text()) if p.with_name(p.name + ".status").exists() else 200
        return Response(status, p.read_bytes())

    return answer


def record_into(root: str | Path, inner: Transport) -> Transport:
    """Wrap a transport so each answer is saved in the replay layout."""
    root = Path(root)

    def answer(req: Request) -> Response:
        res = inner(req)
        p = _path(root, req.url)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(res.body)
        p.with_name(p.name + ".status").write_text(str(res.status))
        return res

    return answer


class Client:
    """One runner's view of one source. Thread-safe: the fan-out pool shares it."""

    def __init__(self, transport: Transport, policy: Policy, runner: str, sleep: Callable[[float], None] = time.sleep):
        self.transport, self.policy, self.runner, self.sleep = transport, policy, runner, sleep
        self._lock = threading.Lock()
        self._next = 0.0
        self._failures = 0

    def _pace(self) -> None:
        if self.policy.min_interval <= 0:
            return
        with self._lock:
            now = time.monotonic()
            wait = max(0.0, self._next - now)
            self._next = max(now, self._next) + self.policy.min_interval
        if wait > 0:
            self.sleep(wait)

    def get(self, url: str, validators: dict | None = None) -> Response:
        """The 200 or 304 answer. Raises Missing (404) or Refused; ReplayMiss passes straight through."""
        headers = dict(self.policy.headers)
        if validators:
            if validators.get("etag"):
                headers["If-None-Match"] = validators["etag"]
            if validators.get("last_modified"):
                headers["If-Modified-Since"] = validators["last_modified"]
        reason = "no attempt"
        for attempt in range(max(1, self.policy.retries)):
            if self._failures >= self.policy.breaker:
                raise Refused(f"circuit open after {self._failures} failures ({reason})")
            self._pace()
            res = self.transport(Request(url, headers, self.runner))
            if res.status == 404:
                raise Missing("404 no file")
            bad = None
            if res.status in (200, 304):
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
            if attempt + 1 < self.policy.retries:
                self.sleep(self.policy.backoff * (2**attempt))
        raise Refused(reason)
