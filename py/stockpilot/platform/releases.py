"""GitHub releases as storage: the raw layer (one release per source per year, written as bundles by `raw_store`) and model tables
(release tag `model`). `DirReleases` is the same interface on a local folder, for tests and full local runs."""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

ASSETS_PER_PAGE = 100  # GitHub lists at most this many assets in a release answer or a page; a release with that many may have more
RETRY_CODES = (403, 429, 502, 503, 504)  # refused for rate, or GitHub briefly unable to answer
RETRIES = 6  # a call refused with 403 or 429 is retried this many times, waiting longer each time
MAX_WAIT = 900.0  # seconds; the longest single wait (GitHub's hourly limit is waited out by the next run, not by one call)


class GithubError(urllib.error.HTTPError):
    """An HTTPError that says which call failed: a Job report carries only `str(error)`, and a bare `HTTP Error 404: Not Found` named no URL."""

    def __init__(self, method: str, e: urllib.error.HTTPError):
        super().__init__(e.url or e.filename, e.code, e.msg, e.headers, e.fp)
        self.method = method

    def __str__(self) -> str:
        return f"GitHub {self.method} {self.url}: HTTP {self.code} {self.msg}"


@dataclass(frozen=True)
class Asset:
    name: str
    sha256: str
    size: int


def raw_tag(source: str, day: str) -> str:
    return f"raw-{source}-{day[:4]}"


def raw_name(url: str, day: str) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]", "_", url.rsplit("/", 1)[-1].split("?")[0])[:60]
    return f"{day}-{hashlib.sha1(url.encode()).hexdigest()[:8]}-{base}"


class DirReleases:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.puts = 0
        self._hashes: dict[Path, tuple[int, int, str]] = {}  # path -> (mtime_ns, size, sha256): a full local copy is listed again and again, and hashing a gigabyte each time is no listing
        self.reads: Counter[tuple[str, str]] = Counter()  # downloads by (tag, name), of files that exist: the fake store counts them, so a test fails when reads grow

    def _dir(self, tag: str) -> Path:
        return self.root / tag

    def assets(self, tag: str) -> dict[str, Asset]:
        d = self._dir(tag)
        if not d.is_dir():
            return {}
        out = {}
        for p in sorted(d.iterdir()):
            st = p.stat()
            kept = self._hashes.get(p)
            if kept is None or kept[:2] != (st.st_mtime_ns, st.st_size):
                kept = (st.st_mtime_ns, st.st_size, hashlib.sha256(p.read_bytes()).hexdigest())
                self._hashes[p] = kept
            out[p.name] = Asset(p.name, kept[2], kept[1])
        return out

    def get(self, tag: str, name: str) -> bytes | None:
        p = self._dir(tag) / name
        if not p.exists():
            return None  # GithubReleases answers a file its listing lacks without a download, so a miss is no read
        self.reads[(tag, name)] += 1
        return p.read_bytes()

    def ensure(self, tag: str) -> None:
        self._dir(tag).mkdir(parents=True, exist_ok=True)

    def ensure_all(self, tags) -> None:
        for t in tags:
            self.ensure(t)

    def put(self, tag: str, name: str, data: bytes) -> None:
        d = self._dir(tag)
        d.mkdir(parents=True, exist_ok=True)
        (d / name).write_bytes(data)
        self.puts += 1


class GithubReleases:
    """The same interface over the GitHub REST API (releases and assets). Needs GITHUB_TOKEN with contents:write.
    Many runners write one release at once, so an existing release or asset is done: GitHub's 422 for a duplicate is never a failure.
    A call GitHub refuses with 403 or 429, or answers with 502, 503 or 504, is retried after the wait it names (`Retry-After`, or the rate-limit reset when none is
    left), else after a growing wait. A release is one call and carries its assets; files are read from their download URLs, which
    are not API calls."""

    def __init__(self, repo: str, token: str | None = None, call=None, sleep=time.sleep, now=time.time):
        self.repo, self.token = repo, token or os.environ.get("GITHUB_TOKEN", "")
        self._ids: dict[str, int] = {}
        self._cache: dict[str, dict[str, dict]] = {}
        self.puts = 0
        self._send, self._sleep, self._now = call or self._http, sleep, now

    def _http(self, method: str, url: str, body: bytes | None = None, ctype: str = "application/json", accept: str = "application/vnd.github+json"):
        headers = {"Accept": accept, "Content-Type": ctype, "User-Agent": "stockpilot-job"}
        if self.token and "/releases/download/" not in url:  # the download URL answers anyone, and so does the API for a public repo; the token is for the API's limit and writes
            headers["Authorization"] = f"Bearer {self.token}"
        with urllib.request.urlopen(urllib.request.Request(url, data=body, method=method, headers=headers), timeout=120) as r:
            return r.read()

    def _wait(self, e: urllib.error.HTTPError, attempt: int) -> float:
        h = e.headers or {}
        if h.get("Retry-After"):
            return min(float(h["Retry-After"]), MAX_WAIT)
        if h.get("X-RateLimit-Remaining") == "0" and h.get("X-RateLimit-Reset"):
            return min(max(float(h["X-RateLimit-Reset"]) - self._now(), 0) + 1, MAX_WAIT)
        return min(2.0 ** (attempt + 1), MAX_WAIT)

    def _call(self, method: str, url: str, body: bytes | None = None, ctype: str = "application/json", accept: str = "application/vnd.github+json"):
        for attempt in range(RETRIES + 1):
            try:
                return self._send(method, url, body, ctype, accept)
            except urllib.error.HTTPError as e:
                if e.code not in RETRY_CODES or attempt == RETRIES:
                    raise GithubError(method, e) from e
                self._sleep(self._wait(e, attempt))

    def _find(self, tag: str) -> dict | None:
        try:
            return json.loads(self._call("GET", f"https://api.github.com/repos/{self.repo}/releases/tags/{tag}"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise

    def _release(self, tag: str, create: bool = False) -> int | None:
        if tag in self._ids:
            return self._ids[tag]
        rel = self._find(tag)
        if rel is None and create:
            try:
                rel = json.loads(self._call("POST", f"https://api.github.com/repos/{self.repo}/releases", json.dumps({"tag_name": tag, "name": tag, "body": "Public data written by Jobs."}).encode()))
            except urllib.error.HTTPError as e:
                if e.code != 422:
                    raise
                rel = self._find(tag)  # another runner created it a moment ago
                if rel is None:
                    raise
        if rel is None:
            return None
        self._ids[tag] = rel["id"]
        if tag not in self._cache and len(rel.get("assets", [])) < ASSETS_PER_PAGE:  # the release already named every asset
            self._cache[tag] = {a["name"]: a for a in rel.get("assets", [])}
        return rel["id"]

    def ensure(self, tag: str) -> None:
        """The release exists afterwards (created now, or by someone else)."""
        self._release(tag, create=True)

    def ensure_all(self, tags) -> None:
        for t in tags:
            self.ensure(t)

    def _assets(self, tag: str) -> dict[str, dict]:
        if tag not in self._cache:
            rid = self._release(tag)
            if tag not in self._cache:
                found: dict[str, dict] = {}
                page = 1
                while rid is not None:
                    batch = json.loads(self._call("GET", f"https://api.github.com/repos/{self.repo}/releases/{rid}/assets?per_page={ASSETS_PER_PAGE}&page={page}"))
                    found.update({a["name"]: a for a in batch})
                    if len(batch) < ASSETS_PER_PAGE:
                        break
                    page += 1
                self._cache[tag] = found
        return self._cache[tag]

    def assets(self, tag: str) -> dict[str, Asset]:
        return {n: Asset(n, str(a.get("digest", "")).removeprefix("sha256:"), a["size"]) for n, a in self._assets(tag).items()}

    def get(self, tag: str, name: str) -> bytes | None:
        a = self._assets(tag).get(name)
        if a is None or a.get("state", "uploaded") != "uploaded":  # a "starter" is an upload cut off midway: listed, never downloadable
            return None
        try:
            return self._call("GET", a.get("browser_download_url") or a["url"], accept="application/octet-stream")
        except GithubError as e:
            if e.code != 404:
                raise
        self._cache.pop(tag, None)  # the listing is stale (a long run, or another writer replaced the file): list again once
        a = self._assets(tag).get(name)
        if a is None:
            return None
        return self._call("GET", a.get("browser_download_url") or a["url"], accept="application/octet-stream")

    def put(self, tag: str, name: str, data: bytes) -> None:
        rid = self._release(tag, create=True)
        self._assets(tag)  # loaded after the release exists
        old = self._cache[tag].get(name)
        if old:
            self._call("DELETE", old["url"])
        try:
            up = self._call("POST", f"https://uploads.github.com/repos/{self.repo}/releases/{rid}/assets?name={name}", data, "application/octet-stream")
        except urllib.error.HTTPError as e:
            if e.code != 422:
                raise
            self._cache.pop(tag, None)  # another runner uploaded this name first: it is there, so it is done
            if name not in self._assets(tag):
                raise
            return
        self._cache[tag][name] = json.loads(up)
        self.puts += 1
