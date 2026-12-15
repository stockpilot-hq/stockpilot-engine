"""The feeds Job: saves, once a day, the FII and DII cash flows (source X8), the one feed NSE serves for the latest day only.

The raw response goes, zstd-compressed, to the release asset `flows-<YYYY-MM-DD>.json.zst` on the GitHub release tagged `raw-flows`,
through the raw store's file port; NSE is asked through the outbound call. No database, no Cloudflare. A feed that errors or answers
empty is reported in the summary; it never fails the run."""
import contextlib
import json
import os
import tempfile

import zstandard

from stockpilot.platform.client import urllib_transport
from stockpilot.platform.releases import DirReleases, GithubReleases
from stockpilot.sources.nse_api import NseApi
from stockpilot.sources.outcome import Absent, Changed, Refused

REPO = "stockpilot-hq/stockpilot-engine"
TAG = "raw-flows"


def save(api: NseApi, files, commit=contextlib.nullcontext) -> str:
    """Fetch the feed through the NSE adapter and save it through `files` (the raw store's file port: `get(tag, name)`, `put(tag, name, bytes)`),
    the write inside `commit()` (the run's time box). Returns the run summary."""
    flows = api.flows()
    if isinstance(flows, (Absent, Refused, Changed)):
        return f"no flows saved: the feed {type(flows).__name__.lower()}: {getattr(flows, 'reason', None) or flows.what}"
    name = f"flows-{flows.day}.json.zst"
    raw = json.dumps(list(flows), separators=(",", ":"), sort_keys=True).encode()
    old = files.get(TAG, name)
    if old is not None and zstandard.ZstdDecompressor().decompress(old) == raw:
        return f"{name} unchanged"
    with commit():
        files.put(TAG, name, zstandard.ZstdCompressor(level=19).compress(raw))
    return f"saved {name}"


def run(ctx) -> str:
    """The Job: part of the morning group (config/jobs.json), an on-demand Job on the platform runner. The summary is the run's result.
    With STOCKPILOT_REPLAY it reads the recorded feed and saves to a scratch folder: the whole morning group then runs with no network."""
    if os.environ.get("STOCKPILOT_REPLAY"):
        with tempfile.TemporaryDirectory() as scratch:
            return save(NseApi.replaying(os.environ["STOCKPILOT_REPLAY"]), DirReleases(scratch), ctx.commit)
    return save(NseApi.over(urllib_transport), GithubReleases(REPO, os.environ["GITHUB_TOKEN"]), ctx.commit)
