"""The model store port (ADR 0024): `assets`, `get`, `put`, `ensure` over (tag, name) files. Adapters: `GithubReleases` (the
real store), `DirReleases` (a local folder, the test fixture) and `SharedFolder` below, which wraps either one.
Raw files and model files share the port; only model files (every tag but `raw-*`) are kept in the shared folder."""
from __future__ import annotations

import threading
from pathlib import Path


class SharedFolder:
    """A run downloads each model file once into one local folder that every Job reads. A write goes to the remote and
    to the folder, so a later read in the run never downloads it again. A file the remote lacks is asked for again."""

    def __init__(self, remote, folder: str | Path):
        self.remote, self.folder = remote, Path(folder)
        self._lock = threading.RLock()

    @property
    def puts(self) -> int:
        return self.remote.puts

    def _kept(self, tag: str) -> bool:
        return not tag.startswith("raw-")

    def _path(self, tag: str, name: str) -> Path:
        return self.folder / tag / name

    def assets(self, tag: str):
        return self.remote.assets(tag)

    def ensure(self, tag: str) -> None:
        self.remote.ensure(tag)

    def ensure_all(self, tags) -> None:
        self.remote.ensure_all(tags)

    def get(self, tag: str, name: str) -> bytes | None:
        if not self._kept(tag):
            return self.remote.get(tag, name)
        p = self._path(tag, name)
        with self._lock:
            if p.exists():
                return p.read_bytes()
            data = self.remote.get(tag, name)
            if data is not None:
                self._write(p, data)
            return data

    def put(self, tag: str, name: str, data: bytes) -> None:
        self.remote.put(tag, name, data)
        if self._kept(tag):
            with self._lock:
                self._write(self._path(tag, name), data)

    @staticmethod
    def _write(p: Path, data: bytes) -> None:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)


class DryStore:
    """A dry run's store: reads come from the real store (a model file is kept in the local copy once read), every write stays in the
    local copy, so nothing reaches a release. `ensure` creates nothing remote."""

    def __init__(self, remote, folder: str | Path):
        from .releases import DirReleases

        self.remote, self.local = remote, DirReleases(folder)
        self._lock = threading.RLock()

    @property
    def puts(self) -> int:
        return self.local.puts

    def assets(self, tag: str):
        return {**self.remote.assets(tag), **self.local.assets(tag)}

    def ensure(self, tag: str) -> None:
        self.local.ensure(tag)

    def ensure_all(self, tags) -> None:
        self.local.ensure_all(tags)

    def get(self, tag: str, name: str) -> bytes | None:
        with self._lock:
            data = self.local.get(tag, name)
            if data is None:
                data = self.remote.get(tag, name)
                if data is not None and not tag.startswith("raw-"):
                    self.local.put(tag, name, data)
                    self.local.puts -= 1  # a read kept for the run, not a write
            return data

    def put(self, tag: str, name: str, data: bytes) -> None:
        self.local.put(tag, name, data)
