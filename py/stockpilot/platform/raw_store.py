"""The raw store (ADR 0022): the files Jobs fetched, kept one bundle per source-year and leg, read through the file port (`assets`, `get`,
`put`, `ensure`) of `GithubReleases` or `DirReleases`.

A bundle is a zip of the files one leg fetched for one release (`raw-<source>-<year>`), named by its content, so a rerun that fetches
the same files makes the same bundle and finds it done. Next to it goes an index (`<bundle>.index.json`: the member names), uploaded
after the bundle: a bundle without its index is not read. A reader lists a release once, reads its indexes, and downloads a bundle only
when one of its members is asked for, once per run."""
from __future__ import annotations

import hashlib
import io
import json
import threading
import zipfile
from datetime import datetime, timezone

from .releases import GithubError

BUNDLE = ".zip"
INDEX = ".index.json"
FLUSH_BYTES = 256_000_000  # pending files are uploaded as a bundle before they grow past this, so a long leg never holds the day in memory
_STAMP = (1980, 1, 1, 0, 0, 0)  # a fixed date inside the zip: the same files always make the same bundle


def _bundle(files: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name in sorted(files):
            z.writestr(zipfile.ZipInfo(name, _STAMP), files[name], zipfile.ZIP_DEFLATED)
    return out.getvalue()


class RawStore:
    def __init__(self, store, flush_bytes: int = FLUSH_BYTES, keep: bool = True):
        """`keep=False` is a store that uploads nothing: what a run puts it serves back to that run from memory, and a flush only moves it there
        (the 15-minute news refresh, #446, which would otherwise add a bundle to a release 24 times a day)."""
        self.store, self.flush_bytes, self.keep = store, flush_bytes, keep
        self._held: dict[str, dict[str, bytes]] = {}
        self._lock = threading.RLock()
        self._pending: dict[str, dict[str, bytes]] = {}
        self._pending_bytes = 0
        self._members: dict[str, dict[str, str]] = {}  # release -> file name -> bundle name
        self._open: dict[tuple[str, str], zipfile.ZipFile] = {}

    def _index(self, tag: str) -> dict[str, str]:
        if tag not in self._members:
            found = self.store.assets(tag)
            members: dict[str, str] = {}
            indexes = []
            for name in sorted(found):
                bundle = name.removesuffix(INDEX) + BUNDLE
                if name.endswith(INDEX) and bundle in found:
                    try:
                        raw = self.store.get(tag, name)
                    except GithubError as e:
                        if e.code != 404:
                            raise
                        raw = None
                    if raw is None:
                        continue  # an index that vanished: its bundle is not read
                    index = json.loads(raw)
                    indexes.append((index.get("written", ""), bundle, index["members"]))
            for written, bundle, listed in sorted(indexes):  # a file kept twice (a day's file fetched again as it grew) is read from the newest bundle
                for member in listed:  # indexes with no `written` (made before it) come first: the first of them keeps a member, as it always did
                    if written or member not in members:
                        members[member] = bundle
            self._members[tag] = members
        return self._members[tag]

    def _forget(self, tag: str, bundle: str) -> None:
        self._members[tag] = {m: b for m, b in self._members.get(tag, {}).items() if b != bundle}

    def names(self, tag: str) -> set[str]:
        """The files kept in a release (not those put and not yet flushed)."""
        with self._lock:
            return set(self._index(tag))

    def has(self, tag: str, name: str) -> bool:
        with self._lock:
            return name in self._pending.get(tag, {}) or name in self._held.get(tag, {}) or name in self._index(tag)

    def get(self, tag: str, name: str) -> bytes | None:
        with self._lock:
            if name in self._pending.get(tag, {}):
                return self._pending[tag][name]
            if name in self._held.get(tag, {}):
                return self._held[tag][name]
            bundle = self._index(tag).get(name)
            if bundle is None:
                return None
            if (tag, bundle) not in self._open:
                try:
                    data = self.store.get(tag, bundle)
                except GithubError as e:
                    if e.code != 404:
                        raise
                    data = None
                if data is None:
                    self._forget(tag, bundle)  # the raw layer is a cache: a bundle that vanished from its release is a file not kept, fetched again from the source
                    return None
                self._open[(tag, bundle)] = zipfile.ZipFile(io.BytesIO(data))
            return self._open[(tag, bundle)].read(name)

    def put(self, tag: str, name: str, body: bytes) -> None:
        with self._lock:
            self._pending.setdefault(tag, {})[name] = body
            self._pending_bytes += len(body)
            if self._pending_bytes >= self.flush_bytes:
                self.flush()

    def flush(self) -> None:
        """Upload what was put since the last flush: one bundle and its index per release."""
        with self._lock:
            for tag in sorted(self._pending):
                files = self._pending[tag]
                if not self.keep:
                    self._held.setdefault(tag, {}).update(files)
                    del self._pending[tag]
                    continue
                data = _bundle(files)
                stem = "bundle-" + hashlib.sha256(data).hexdigest()[:16]
                have = self.store.assets(tag)
                if stem + BUNDLE not in have:
                    self.store.put(tag, stem + BUNDLE, data)
                if stem + INDEX not in have:
                    self.store.put(tag, stem + INDEX, json.dumps({"members": sorted(files), "written": datetime.now(timezone.utc).isoformat()}).encode())
                if tag in self._members:
                    for member in files:
                        self._members[tag][member] = stem + BUNDLE
                self._open[(tag, stem + BUNDLE)] = zipfile.ZipFile(io.BytesIO(data))
                del self._pending[tag]
            self._pending_bytes = 0
