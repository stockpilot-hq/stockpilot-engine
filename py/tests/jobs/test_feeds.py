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


class FakeGitHub:
    """The release API as GitHub answers it: an asset's URL gives the file only when asked for `application/octet-stream`, and its JSON description otherwise."""

    def __init__(self, files):
        self.files, self.calls = files, []

    def __call__(self, request, timeout=None):
        import io
        accept = request.get_header("Accept")
        self.calls.append((request.get_method(), request.full_url, accept))
        url = request.full_url
        if url.endswith("/releases/tags/raw-flows"):
            body = json.dumps({"upload_url": "https://uploads.example/assets{?name,label}",
                               "assets": [{"name": n, "url": f"https://api.example/assets/{n}"} for n in self.files]}).encode()
        elif url.startswith("https://api.example/assets/") and request.get_method() == "GET":
            name = url.rsplit("/", 1)[1]
            body = self.files[name] if accept == "application/octet-stream" else json.dumps({"name": name, "size": len(self.files[name])}).encode()
        else:
            body = b"{}"
        return io.BytesIO(body)


def test_the_saved_asset_is_read_back_as_the_file_not_as_its_json_description(monkeypatch):
    """Regression (7 Dec deploy rerun): the day's asset was fetched with the JSON Accept header, so the asset's description reached the
    decompressor and the Job died with 'error determining content size from frame header'."""
    raw = json.dumps(RECORDED, separators=(",", ":"), sort_keys=True).encode()
    github = FakeGitHub({"flows-2026-11-27.json.zst": zstandard.ZstdCompressor(level=19).compress(raw)})
    monkeypatch.setattr(feeds, "_open", github)
    summary = feeds.save(answer(RECORDED), feeds.ReleaseStore("token"))
    assert "unchanged" in summary
    assert not [c for c in github.calls if c[0] != "GET"], "identical bytes upload nothing"


def test_the_token_does_not_follow_a_redirect_to_another_host():
    """The asset API redirects to pre-signed storage: sending the GitHub token there leaks it and makes the storage host refuse the request."""
    import urllib.request

    handler = feeds._DropAuthOffHost()
    req = urllib.request.Request("https://api.github.com/assets/1", headers={"Authorization": "Bearer t", "Accept": "application/octet-stream"})
    off = handler.redirect_request(req, None, 302, "Found", {}, "https://objects.example.net/signed?x=1")
    same = handler.redirect_request(req, None, 302, "Found", {}, "https://api.github.com/assets/2")
    assert not off.has_header("Authorization") and off.get_header("Accept") == "application/octet-stream"
    assert same.has_header("Authorization")
