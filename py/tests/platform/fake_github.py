"""A fake GitHub REST API for the release stores' tests, as a transport under the outbound call: release creation races, asset listing, uploads, download URLs and refusals."""
import json

from stockpilot.platform.client import Request, Response

ASSETS_PER_PAGE = 100  # what GitHub answers in a release or an assets page


class FakeGithub:
    """The slice of the GitHub REST API the stores use. `rival_creates` / `rival_uploads` list what another runner creates
    just before our own create or upload arrives (so ours is the duplicate). `refuse` lists answers to give, in order, instead of
    the real one: an HTTP code with its headers (a code of 599 is a transport failure, such as a body cut off). A release answers with its assets, as GitHub does; a download URL is not an API call."""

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

    def __call__(self, req: Request) -> Response:
        method, url, body = req.method, req.url, req.body
        self.calls.append((method, url))
        err = lambda code, headers=None: Response(code, b'{"message":"Validation Failed"}', {k.lower(): v for k, v in (headers or {}).items()})  # noqa: E731
        ok = lambda data, code=200: Response(code, data)  # noqa: E731
        if self.refuse and "/download/" not in url:
            code, headers = self.refuse.pop(0)
            return err(code, headers)
        if method == "GET" and "/download/" in url:
            tag, name = url.split("/download/")[1].split("/", 1)
            data = self.assets[self.releases[tag]["id"]].get(name)
            return ok(data) if data is not None else err(404)
        if method == "GET" and "/releases/tags/" in url:
            tag = url.rsplit("/", 1)[-1]
            return ok(self._release_json(tag)) if tag in self.releases else err(404)
        if method == "POST" and url.endswith("/releases"):
            tag = json.loads(body)["tag_name"]
            if tag in self.rival_creates:
                self.rival_creates.discard(tag)
                self._new_release(tag)
            if tag in self.releases:
                return err(422)
            self._new_release(tag)
            return ok(self._release_json(tag), 201)
        if method == "GET" and "/assets?" in url:
            rid = int(url.split("/releases/")[1].split("/")[0])
            tag = next(t for t, r in self.releases.items() if r["id"] == rid)
            page = int(url.rsplit("&page=", 1)[1])
            return ok(json.dumps([self._asset(rid, tag, n, b) for n, b in list(self.assets[rid].items())[(page - 1) * ASSETS_PER_PAGE:page * ASSETS_PER_PAGE]]).encode())
        if method == "POST" and "uploads.github.com" in url:
            rid, name = int(url.split("/releases/")[1].split("/")[0]), url.split("name=")[1]
            tag = next(t for t, r in self.releases.items() if r["id"] == rid)
            if name in self.rival_uploads:
                self.rival_uploads.discard(name)
                self.assets[rid][name] = body
            if name in self.assets[rid]:
                return err(422)
            self.assets[rid][name] = body
            return ok(json.dumps(self._asset(rid, tag, name, body)).encode(), 201)
        if method == "DELETE":
            rid, name = url.rsplit("/", 2)[1:]
            if name not in self.assets[int(rid)]:
                return err(404)  # GitHub's answer to deleting an asset that is already gone
            del self.assets[int(rid)][name]
            return ok(b"", 204)
        raise AssertionError(f"unexpected call {method} {url}")
