"""The feeds Job saves the FII/DII cash flows (source X8, latest day only) as one compressed release asset per day."""
import json
import urllib.error
from pathlib import Path

import pytest
import zstandard

from stockpilot.jobs import feeds

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures/feeds/fiidii.json"
RECORDED = json.loads(FIXTURE.read_text())


class MemoryStore:
    def __init__(self):
        self.assets = {}
        self.puts = 0

    def get(self, name):
        return self.assets.get(name)

    def put(self, name, data):
        self.puts += 1
        self.assets[name] = data


def answer(value):
    def fetch_json(path):
        assert path == "/api/fiidiiTradeReact"
        if isinstance(value, Exception):
            raise value
        return value
    return fetch_json


def test_a_run_writes_one_asset_named_for_the_day_and_lists_it():
    store = MemoryStore()
    summary = feeds.save(answer(RECORDED), store)
    assert list(store.assets) == ["flows/2026-11-27.json.zst"]
    assert json.loads(zstandard.ZstdDecompressor().decompress(store.assets["flows/2026-11-27.json.zst"])) == RECORDED
    assert "flows/2026-11-27.json.zst" in summary


def test_a_second_run_with_identical_bytes_replaces_nothing():
    store = MemoryStore()
    feeds.save(answer(RECORDED), store)
    summary = feeds.save(answer(RECORDED), store)
    assert store.puts == 1
    assert "unchanged" in summary


def test_changed_bytes_for_the_same_day_replace_the_asset():
    store = MemoryStore()
    feeds.save(answer(RECORDED), store)
    changed = [dict(RECORDED[0], netValue="1.00"), RECORDED[1]]
    feeds.save(answer(changed), store)
    assert store.puts == 2


@pytest.mark.parametrize("reply", [[], {"error": "blocked"}, urllib.error.URLError("down"), [{"category": "x"}]])
def test_an_error_or_empty_feed_is_reported_and_does_not_fail(reply):
    store = MemoryStore()
    summary = feeds.save(answer(reply), store)
    assert store.assets == {}
    assert "no flows saved" in summary


def test_a_replayed_run_reads_the_recorded_feed_and_reaches_no_network(monkeypatch):
    """STOCKPILOT_REPLAY: the Job answers from the recordings (the same feed the flows Job replays) and keeps nothing."""
    from helpers import REAL

    monkeypatch.setenv("STOCKPILOT_REPLAY", str(REAL))
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)  # the real store needs it; a replayed run must not ask for it
    assert feeds.run(None).startswith(("saved flows/", "no flows saved: the feed answered"))
