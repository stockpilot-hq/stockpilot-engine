"""The feeds Job saves the FII/DII cash flows (source X8, latest day only) as one compressed release asset per day, through the raw store's
file port (`DirReleases` here, `GithubReleases` over a fake GitHub transport for the wire) and the NSE answer through the outbound call."""
import contextlib
import json
import urllib.error
from pathlib import Path
from types import SimpleNamespace

import pytest
import zstandard
from fake_github import FakeGithub

from stockpilot.jobs import feeds
from stockpilot.platform.client import Request, Response
from stockpilot.platform.releases import DirReleases, GithubReleases
from stockpilot.sources.nse_api import NseApi

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures/feeds/fiidii.json"
RECORDED = json.loads(FIXTURE.read_text())
ASSET = "flows-2026-11-27.json.zst"


def answer(value):
    """The NSE adapter over a wire that answers `value` (an exception is a dead connection)."""
    def wire(req: Request) -> Response:
        assert req.url == "https://www.nseindia.in/api/fiidiiTradeReact"
        if isinstance(value, Exception):  # the real transport answers a dead connection as a 599
            return Response(599, str(value).encode())
        return Response(200, json.dumps(value).encode())
    return NseApi.over(wire, sleep=lambda s: None)


def saved(store):
    return sorted(store.assets(feeds.TAG))


def test_a_run_writes_one_asset_named_for_the_day_and_lists_it(tmp_path):
    store = DirReleases(tmp_path)
    summary = feeds.save(answer(RECORDED), store)
    assert saved(store) == [ASSET]
    assert json.loads(zstandard.ZstdDecompressor().decompress(store.get(feeds.TAG, ASSET))) == RECORDED
    assert ASSET in summary


def test_a_second_run_with_identical_bytes_replaces_nothing(tmp_path):
    store = DirReleases(tmp_path)
    feeds.save(answer(RECORDED), store)
    summary = feeds.save(answer(RECORDED), store)
    assert store.puts == 1
    assert "unchanged" in summary


def test_changed_bytes_for_the_same_day_replace_the_asset(tmp_path):
    store = DirReleases(tmp_path)
    feeds.save(answer(RECORDED), store)
    changed = [dict(RECORDED[0], netValue="1.00"), RECORDED[1]]
    feeds.save(answer(changed), store)
    assert store.puts == 2


@pytest.mark.parametrize("reply", [[], {"error": "blocked"}, urllib.error.URLError("down"), [{"category": "x"}]])
def test_an_error_or_empty_feed_is_reported_and_does_not_fail(tmp_path, reply):
    store = DirReleases(tmp_path)
    summary = feeds.save(answer(reply), store)
    assert saved(store) == []
    assert "no flows saved" in summary


def test_a_feed_the_source_refuses_after_every_retry_is_reported_and_does_not_fail(tmp_path):
    store = DirReleases(tmp_path)
    api = NseApi.over(lambda req: Response(403, b"<html>denied</html>"), sleep=lambda s: None)
    assert "no flows saved" in feeds.save(api, store)
    assert saved(store) == []


def test_the_feed_is_asked_through_the_outbound_call_with_the_browser_identity_and_a_cut_off_body_is_retried(tmp_path):
    from stockpilot.platform.client import BROWSER_AGENT

    seen = []
    replies = [Response(599, b"body cut off: 4 of 900 bytes"), Response(200, json.dumps(RECORDED).encode())]

    def wire(req: Request) -> Response:
        seen.append(req)
        return replies.pop(0)

    store = DirReleases(tmp_path)
    assert ASSET in feeds.save(NseApi.over(wire, sleep=lambda s: None), store)
    assert [r.url for r in seen] == ["https://www.nseindia.in/api/fiidiiTradeReact"] * 2 and seen[0].headers["User-Agent"] == BROWSER_AGENT


def test_a_replayed_run_reads_the_recorded_feed_and_reaches_no_network(monkeypatch):
    """STOCKPILOT_REPLAY: the Job answers from the recordings (the same feed the flows Job replays) and keeps nothing."""
    from helpers import REAL

    monkeypatch.setenv("STOCKPILOT_REPLAY", str(REAL))
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)  # the real store needs it; a replayed run must not ask for it
    assert feeds.run(SimpleNamespace(commit=contextlib.nullcontext)).startswith(("saved flows-", "no flows saved: the feed answered"))


def test_the_saved_asset_is_read_back_as_the_file_through_github_and_identical_bytes_upload_nothing():
    """Regression (7 Dec deploy rerun): a read of the day's asset must give the file, not its JSON description."""
    fake = FakeGithub()
    files = GithubReleases("o/r", "token", transport=fake, sleep=lambda s: None)
    assert ASSET in feeds.save(answer(RECORDED), files)
    fake.calls.clear()
    assert "unchanged" in feeds.save(answer(RECORDED), GithubReleases("o/r", "token", transport=fake, sleep=lambda s: None))
    assert not [c for c in fake.calls if c[0] != "GET"]


def test_a_day_saved_while_the_file_download_is_cut_off_midway_is_read_again_not_overwritten_blind():
    fake = FakeGithub()
    feeds.save(answer(RECORDED), GithubReleases("o/r", "token", transport=fake, sleep=lambda s: None))
    cut = {"left": 1}

    def transport(req):
        if "/download/" in req.url and cut["left"]:
            cut["left"] -= 1
            return Response(599, b"body cut off: 9 of 100 bytes")
        return fake(req)

    fake.calls.clear()
    summary = feeds.save(answer(RECORDED), GithubReleases("o/r", "token", transport=transport, sleep=lambda s: None))
    assert "unchanged" in summary and cut["left"] == 0
    assert not [c for c in fake.calls if c[0] != "GET"]
