"""HTTP validators (ETag / Last-Modified) remembered per url, so a refetch asks 'changed?' and reuses the raw file on 304."""
from __future__ import annotations


class HttpCache:
    def __init__(self, entries: dict | None = None):
        self.entries: dict[str, dict] = dict(entries or {})
        self.dirty = False

    def validators(self, url: str) -> dict | None:
        return self.entries.get(url)

    def remember(self, url: str, headers: dict) -> None:
        h = {k.lower(): v for k, v in headers.items()}
        v = {k: h[src] for k, src in (("etag", "etag"), ("last_modified", "last-modified")) if h.get(src)}
        if v and self.entries.get(url) != v:
            self.entries[url] = v
            self.dirty = True
