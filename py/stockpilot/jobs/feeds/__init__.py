"""The feeds Job: saves, once a day, the FII and DII cash flows (source X8), the one feed NSE serves for the latest day only.

The raw response goes, zstd-compressed, to the release asset `flows-<YYYY-MM-DD>.json.zst` on the GitHub release tagged `raw-flows`,
through the raw store's file port; NSE is asked through the outbound call. No database, no Cloudflare. A feed that errors or answers
empty is reported in the summary; it never fails the run."""
import json
import os
import tempfile
import time
from datetime import datetime

import zstandard

from stockpilot.platform.client import Client, Missing, Refused, Transport, urllib_transport
from stockpilot.platform.releases import DirReleases, GithubReleases
from stockpilot.sources.nse_policy import HOST, NSE_POLICY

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


def fetch_json_over(transport: Transport, sleep=time.sleep):
    """`fetch_json(path)` for NSE's website API: the answer's parsed JSON, through the outbound call under the NSE policy."""
    client = Client(transport, NSE_POLICY, "r0", sleep=sleep, source="nse")
    return lambda path: json.loads(client.get(HOST + path).body)


def save(fetch_json, files) -> str:
    """Fetch the feed and save it through `files` (the raw store's file port: `get(tag, name)`, `put(tag, name, bytes)`). Returns the run summary."""
    try:
        reply = fetch_json(PATH)
    except (Refused, Missing, OSError, ValueError) as err:
        return f"no flows saved: the feed failed ({type(err).__name__})"
    day = _day(reply)
    if day is None:
        return "no flows saved: the feed answered an error or an empty list"
    name = f"flows-{day}.json.zst"
    raw = json.dumps(reply, separators=(",", ":"), sort_keys=True).encode()
    old = files.get(TAG, name)
    if old is not None and zstandard.ZstdDecompressor().decompress(old) == raw:
        return f"{name} unchanged"
    files.put(TAG, name, zstandard.ZstdCompressor(level=19).compress(raw))
    return f"saved {name}"


def replayed(folder: str):
    """`fetch_json` answered from the recordings under `folder` (the feed's own URL), so a replayed run reaches no network."""
    from stockpilot.platform.client import replay_transport

    return fetch_json_over(replay_transport(folder), sleep=lambda _s: None)


def run(ctx) -> str:
    """The Job: part of the morning group (config/jobs.json), run as a runtime Job. The summary is the run's result.
    With STOCKPILOT_REPLAY it reads the recorded feed and saves to a scratch folder: the whole morning group then runs with no network."""
    if os.environ.get("STOCKPILOT_REPLAY"):
        with tempfile.TemporaryDirectory() as scratch:
            return save(replayed(os.environ["STOCKPILOT_REPLAY"]), DirReleases(scratch))
    return save(fetch_json_over(urllib_transport), GithubReleases(REPO, os.environ["GITHUB_TOKEN"]))
