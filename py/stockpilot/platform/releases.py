"""GitHub releases as storage: raw files (one release per source per year) and model tables (release tag `model`).
`DirReleases` is the same interface on a local folder, for tests and full local runs; `CachedStore` puts a local folder in front of either (ADR 0024)."""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import urllib.request
from dataclasses import dataclass
from pathlib import Path

RAW_LIMIT = 900  # assets per raw release (GitHub allows 1000); a source with more files a year than this splits them by Item.part


@dataclass(frozen=True)
class Asset:
    name: str
    sha256: str
    size: int


def raw_tag(source: str, day: str, part: str = "") -> str:
    return f"raw-{source}-{day[:4]}" + (f"-{part}" if part else "")


def raw_name(url: str, day: str) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]", "_", url.rsplit("/", 1)[-1].split("?")[0])[:60]
    return f"{day}-{hashlib.sha1(url.encode()).hexdigest()[:8]}-{base}.gz"


def compress(body: bytes) -> bytes:
    return gzip.compress(body, mtime=0)


class RawLimit(Exception):
    pass


class DirReleases:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.puts = 0

    def _dir(self, tag: str) -> Path:
        return self.root / tag

    def assets(self, tag: str) -> dict[str, Asset]:
        d = self._dir(tag)
        if not d.is_dir():
            return {}
        out = {}
        for p in sorted(d.iterdir()):
            b = p.read_bytes()
            out[p.name] = Asset(p.name, hashlib.sha256(b).hexdigest(), len(b))
        return out

    def get(self, tag: str, name: str) -> bytes | None:
        p = self._dir(tag) / name
        return p.read_bytes() if p.exists() else None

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
    Many runners write one release at once, so an existing release or asset is done: GitHub's 422 for a duplicate is never a failure."""

    def __init__(self, repo: str, token: str | None = None, call=None):
        self.repo, self.token = repo, token or os.environ.get("GITHUB_TOKEN", "")
        self._ids: dict[str, int] = {}
        self._cache: dict[str, dict[str, dict]] = {}
        self.puts = 0
        self._send = call or self._http

    def _http(self, method: str, url: str, body: bytes | None = None, ctype: str = "application/json", accept: str = "application/vnd.github+json"):
        req = urllib.request.Request(url, data=body, method=method, headers={"Authorization": f"Bearer {self.token}", "Accept": accept, "Content-Type": ctype, "User-Agent": "stockpilot-job"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.read()

    def _call(self, method: str, url: str, body: bytes | None = None, ctype: str = "application/json", accept: str = "application/vnd.github+json"):
        return self._send(method, url, body, ctype, accept)

    def _find(self, tag: str) -> int | None:
        try:
            return json.loads(self._call("GET", f"https://api.github.com/repos/{self.repo}/releases/tags/{tag}"))["id"]
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise

    def _release(self, tag: str, create: bool = False) -> int | None:
        if tag in self._ids:
            return self._ids[tag]
        rid = self._find(tag)
        if rid is None and create:
            try:
                rid = json.loads(self._call("POST", f"https://api.github.com/repos/{self.repo}/releases", json.dumps({"tag_name": tag, "name": tag, "body": "Public data written by Jobs."}).encode()))["id"]
            except urllib.error.HTTPError as e:
                if e.code != 422:
                    raise
                rid = self._find(tag)  # another runner created it a moment ago
                if rid is None:
                    raise
        if rid is not None:
            self._ids[tag] = rid
        return rid

    def ensure(self, tag: str) -> None:
        """The release exists afterwards (created now, or by someone else)."""
        self._release(tag, create=True)

    def ensure_all(self, tags) -> None:
        for t in tags:
            self.ensure(t)

    def _assets(self, tag: str) -> dict[str, dict]:
        if tag not in self._cache:
            rid = self._release(tag)
            found: dict[str, dict] = {}
            page = 1
            while rid is not None:
                batch = json.loads(self._call("GET", f"https://api.github.com/repos/{self.repo}/releases/{rid}/assets?per_page=100&page={page}"))
                found.update({a["name"]: a for a in batch})
                if len(batch) < 100:
                    break
                page += 1
            self._cache[tag] = found
        return self._cache[tag]

    def assets(self, tag: str) -> dict[str, Asset]:
        return {n: Asset(n, str(a.get("digest", "")).removeprefix("sha256:"), a["size"]) for n, a in self._assets(tag).items()}

    def get(self, tag: str, name: str) -> bytes | None:
        a = self._assets(tag).get(name)
        return self._call("GET", a["url"], accept="application/octet-stream") if a else None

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


class CachedStore:
    """The model store of a run (ADR 0024): `remote` (GitHub Releases, or a local folder) behind a shared local folder.
    A model file is downloaded once; every Job of the run then reads the local copy, and a file the run writes is kept there too.
    Raw files pass straight through: each is read about once, and a year of them would fill the runner's disk."""

    def __init__(self, remote, folder: str | Path):
        self.remote, self.folder = remote, Path(folder)

    @property
    def puts(self) -> int:
        return self.remote.puts

    def _kept(self, tag: str, name: str) -> Path | None:
        return None if tag.startswith("raw-") else self.folder / tag / name

    def assets(self, tag):
        return self.remote.assets(tag)

    def ensure(self, tag):
        self.remote.ensure(tag)

    def ensure_all(self, tags):
        self.remote.ensure_all(tags)

    def get(self, tag: str, name: str) -> bytes | None:
        path = self._kept(tag, name)
        if path is None:
            return self.remote.get(tag, name)
        if path.exists():
            return path.read_bytes()
        data = self.remote.get(tag, name)
        if data is not None:
            self._keep(path, data)
        return data

    def put(self, tag: str, name: str, data: bytes) -> None:
        self.remote.put(tag, name, data)
        path = self._kept(tag, name)
        if path is not None:
            self._keep(path, data)

    @staticmethod
    def _keep(path: Path, data: bytes) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
