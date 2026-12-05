"""The feeds Job: saves, once a day, the FII and DII cash flows (source X8), the one feed NSE serves for the latest day only.

The raw response goes, zstd-compressed, to the release asset `flows/<YYYY-MM-DD>.json.zst` on the GitHub release tagged
`raw-flows`. No database, no Cloudflare. A feed that errors or answers empty is reported in the summary; it never fails the run."""
import json
import os
import urllib.error
import urllib.request
from datetime import datetime

import zstandard

from stockpilot.sources.nse_api import Session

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


def run(fetch_json, store) -> str:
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


class ReleaseStore:
    """Release assets on the `raw-flows` GitHub release, through the REST API with the workflow's GITHUB_TOKEN."""

    def __init__(self, token: str, repo: str = REPO, tag: str = TAG):
        self._token, self._repo, self._tag = token, repo, tag
        self._release = None

    def _call(self, url, method="GET", data=None, content_type="application/json"):
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/vnd.github+json", "Content-Type": content_type}
        with urllib.request.urlopen(urllib.request.Request(url, data=data, method=method, headers=headers), timeout=60) as r:
            return r.read()

    def _find(self):
        if self._release is None:
            api = f"https://api.github.com/repos/{self._repo}/releases"
            try:
                self._release = json.loads(self._call(f"{api}/tags/{self._tag}"))
            except urllib.error.HTTPError as err:
                if err.code != 404:
                    raise
                body = json.dumps({"tag_name": self._tag, "name": self._tag, "body": "Raw daily feeds saved by the feeds Job"}).encode()
                self._release = json.loads(self._call(api, "POST", body))
        return self._release

    def _asset(self, name):
        flat = name.replace("/", "-")      # release asset names hold no slash
        return flat, next((a for a in self._find()["assets"] if a["name"] == flat), None)

    def get(self, name):
        _, asset = self._asset(name)
        return self._call(asset["url"], content_type="application/octet-stream") if asset else None

    def put(self, name, data):
        flat, asset = self._asset(name)
        if asset:
            self._call(asset["url"], "DELETE")
        upload = self._find()["upload_url"].split("{")[0]
        self._call(f"{upload}?name={flat}", "POST", data, "application/zstd")


def main(args=None) -> int:
    """The Job entry the platform calls (`args`, the run's subject and range, are not used: the feed is the latest day only)."""
    summary = run(Session().fetch_json, ReleaseStore(os.environ["GITHUB_TOKEN"]))
    print(summary)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as out:
            out.write(f"feeds: {summary}\n")
    return 0

