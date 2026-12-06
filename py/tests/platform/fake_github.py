"""A fake GitHub REST API for the release stores' tests: release creation races, asset listing, uploads, download URLs and refusals."""
import io
import json
import urllib.error

ASSETS_PER_PAGE = 100  # what GitHub answers in a release or an assets page


class FakeGithub:
    """The slice of the GitHub REST API the stores use. `rival_creates` / `rival_uploads` list what another runner creates
    just before our own create or upload arrives (so ours is the duplicate). `refuse` lists answers to give, in order, instead of
    the real one: an HTTP code with its headers. A release answers with its assets, as GitHub does; a download URL is not an API call."""

    def __init__(self):
        self.releases: dict[str, dict] = {}
        self.assets: dict[int, dict[str, bytes]] = {}
        self.rival_creates: set[str] = set()
        self.rival_uploads: set[str] = set()
        self.refuse: list[tuple[int, dict]] = []
        self.calls: list[tuple[str, str]] = []

    @property
    def api_calls(self) -> list[tuple[str, str]]:
        return [c for c in self.calls if "/download/" not in c[1]]

    def _new_release(self, tag):
        rid = len(self.releases) + 1
        self.releases[tag] = {"id": rid, "tag_name": tag}
        self.assets[rid] = {}

    def _asset(self, rid, tag, name, body):
        return {"name": name, "size": len(body), "url": f"https://api.github.com/assets/{rid}/{name}",
                "browser_download_url": f"https://github.com/o/r/releases/download/{tag}/{name}"}

    def _release_json(self, tag):
        rid = self.releases[tag]["id"]
        return json.dumps({**self.releases[tag], "assets": [self._asset(rid, tag, n, b) for n, b in list(self.assets[rid].items())[:ASSETS_PER_PAGE]]}).encode()

    def __call__(self, method, url, body=None, ctype="application/json", accept="application/vnd.github+json"):
        self.calls.append((method, url))
        err = lambda code, headers=None: urllib.error.HTTPError(url, code, "x", headers or {}, io.BytesIO(b'{"message":"Validation Failed"}'))  # noqa: E731
        if self.refuse and "/download/" not in url:
            code, headers = self.refuse.pop(0)
            raise err(code, headers)
        if method == "GET" and "/download/" in url:
            tag, name = url.split("/download/")[1].split("/", 1)
            data = self.assets[self.releases[tag]["id"]].get(name)
            if data is None:
                raise err(404)
            return data
        if method == "GET" and "/releases/tags/" in url:
            tag = url.rsplit("/", 1)[-1]
            if tag not in self.releases:
                raise err(404)
            return self._release_json(tag)
        if method == "POST" and url.endswith("/releases"):
            tag = json.loads(body)["tag_name"]
            if tag in self.rival_creates:
                self.rival_creates.discard(tag)
                self._new_release(tag)
            if tag in self.releases:
                raise err(422)
            self._new_release(tag)
            return self._release_json(tag)
        if method == "GET" and "/assets?" in url:
            rid = int(url.split("/releases/")[1].split("/")[0])
            tag = next(t for t, r in self.releases.items() if r["id"] == rid)
            page = int(url.rsplit("&page=", 1)[1])
            return json.dumps([self._asset(rid, tag, n, b) for n, b in list(self.assets[rid].items())[(page - 1) * ASSETS_PER_PAGE:page * ASSETS_PER_PAGE]]).encode()
        if method == "POST" and "uploads.github.com" in url:
            rid, name = int(url.split("/releases/")[1].split("/")[0]), url.split("name=")[1]
            tag = next(t for t, r in self.releases.items() if r["id"] == rid)
            if name in self.rival_uploads:
                self.rival_uploads.discard(name)
                self.assets[rid][name] = body
            if name in self.assets[rid]:
                raise err(422)
            self.assets[rid][name] = body
            return json.dumps(self._asset(rid, tag, name, body)).encode()
        if method == "DELETE":
            rid, name = url.rsplit("/", 2)[1:]
            del self.assets[int(rid)][name]
            return b""
        raise AssertionError(f"unexpected call {method} {url}")
