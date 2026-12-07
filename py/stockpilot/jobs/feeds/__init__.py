"""The feeds Job: saves, once a day, the FII and DII cash flows (source X8), the one feed NSE serves for the latest day only.

The raw response goes, zstd-compressed, to the release asset `flows/<YYYY-MM-DD>.json.zst` on the GitHub release tagged
`raw-flows`. No database, no Cloudflare. A feed that errors or answers empty is reported in the summary; it never fails the run."""
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime

import zstandard

from stockpilot.sources.nse_api import HOST, Session

PATH = "/api/fiidiiTradeReact"
REPO = "stockpilot-hq/stockpilot-engine"
TAG = "raw-flows"


def _day(reply) -> str | None:
    """The trading day the reply is for (its rows' `date`, like 27-Nov-2026), or None if the reply holds no flows."""
    if not isinstance(reply, list) or not reply:
        return None
    try:
        return datetime.strptime(reply[0]["date"], "%d-%b-%Y").strftime("%Y-%m-%d")
    except (KeyError, TypeError, ValueError):
        return None


def save(fetch_json, store) -> str:
    """Fetch the feed and save it through `store` (`get(name)` -> bytes or None, `put(name, bytes)`). Returns the run summary."""
    try:
        reply = fetch_json(PATH)
    except (OSError, ValueError) as err:
        return f"no flows saved: the feed failed ({type(err).__name__})"
    day = _day(reply)
    if day is None:
        return "no flows saved: the feed answered an error or an empty list"
    name = f"flows/{day}.json.zst"
    raw = json.dumps(reply, separators=(",", ":"), sort_keys=True).encode()
    old = store.get(name)
    if old is not None and zstandard.ZstdDecompressor().decompress(old) == raw:
        return f"{name} unchanged"
    store.put(name, zstandard.ZstdCompressor(level=19).compress(raw))
    return f"saved {name}"


class _DropAuthOffHost(urllib.request.HTTPRedirectHandler):
    """urllib re-sends every header on a redirect. The asset API redirects to pre-signed storage on another host: the token must not follow."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urllib.parse.urlsplit(newurl).netloc != urllib.parse.urlsplit(req.full_url).netloc:
            new.remove_header("Authorization")
        return new


def _open(request, timeout=60):
    return urllib.request.build_opener(_DropAuthOffHost).open(request, timeout=timeout)


class ReleaseStore:
    """Release assets on the `raw-flows` GitHub release, through the REST API with the workflow's GITHUB_TOKEN."""

    def __init__(self, token: str, repo: str = REPO, tag: str = TAG):
        self._token, self._repo, self._tag = token, repo, tag
        self._release = None

    def _call(self, url, method="GET", data=None, content_type="application/json", accept="application/vnd.github+json"):
        headers = {"Authorization": f"Bearer {self._token}", "Accept": accept, "Content-Type": content_type}
        with _open(urllib.request.Request(url, data=data, method=method, headers=headers)) as r:
            return r.read()

    def _find(self):
        if self._release is None:
            api = f"https://api.github.com/repos/{self._repo}/releases"
            try:
                self._release = json.loads(self._call(f"{api}/tags/{self._tag}"))
            except urllib.error.HTTPError as err:
                if err.code != 404:
                    raise
                body = json.dumps({"tag_name": self._tag, "name": self._tag, "body": "Raw daily feeds saved by feeds.yml"}).encode()
                self._release = json.loads(self._call(api, "POST", body))
        return self._release

    def _asset(self, name):
        flat = name.replace("/", "-")      # release asset names hold no slash
        return flat, next((a for a in self._find()["assets"] if a["name"] == flat), None)

    def get(self, name):
        _, asset = self._asset(name)
        return self._call(asset["url"], accept="application/octet-stream") if asset else None  # the JSON Accept returns the asset's description, not the file

    def put(self, name, data):
        flat, asset = self._asset(name)
        if asset:
            self._call(asset["url"], "DELETE")
        upload = self._find()["upload_url"].split("{")[0]
        self._call(f"{upload}?name={flat}", "POST", data, "application/zstd")


class MemoryStore:
    """The same two calls on a dict: a replayed run keeps nothing."""

    def __init__(self):
        self.assets: dict[str, bytes] = {}

    def get(self, name):
        return self.assets.get(name)

    def put(self, name, data):
        self.assets[name] = data


def replayed(folder: str):
    """`fetch_json` answered from the recordings under `folder` (the feed's own URL), so a replayed run reaches no network."""
    from stockpilot.platform.client import Request, replay_transport

    transport = replay_transport(folder)

    def fetch_json(path: str):
        res = transport(Request(HOST + path))
        if res.status != 200:
            raise OSError(f"HTTP {res.status}")
        return json.loads(res.body)

    return fetch_json


def run(ctx) -> str:
    """The Job: part of the morning group (config/jobs.json), run as a runtime Job. The summary is the run's result.
    With STOCKPILOT_REPLAY it reads the recorded feed and saves to memory: the whole morning group then runs with no network."""
    if os.environ.get("STOCKPILOT_REPLAY"):
        return save(replayed(os.environ["STOCKPILOT_REPLAY"]), MemoryStore())
    return save(Session().fetch_json, ReleaseStore(os.environ["GITHUB_TOKEN"]))
