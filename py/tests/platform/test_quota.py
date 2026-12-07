"""The quota guard (#515, spec #510 story 22): before a publish writes, it reads today's KV writes and holds itself when those plus the
planned writes would pass 90% of the free 1,000 a day. A held run is not a failure: nothing is written, nothing is remembered as sent
(the next run tries again), and the summary says when the quota resets."""
import json
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from helpers import REAL_END, REAL_ENV, REAL_START
from stockpilot.platform import __main__ as entry
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.quota import CloudflareKvUsage, FakeKvUsage, QuotaGuard
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import publish, publish_overlays, publish_screens

OUT = Output("t", ("k",), {"k": "string"})
MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}
SEVEN_PM_UTC = datetime(2026, 12, 7, 19, 0, tzinfo=UTC)  # the quota resets at 00:00 UTC: 5 hours on


class Sink:
    def __init__(self):
        self.puts: list[str] = []

    def put(self, key: str, body: str) -> None:
        self.puts.append(key)


def movers_job() -> Job:
    return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("market", "movers", lambda rows, model: MOVERS),)))


def guard(writes: int) -> QuotaGuard:
    return QuotaGuard(FakeKvUsage(writes), now=lambda: SEVEN_PM_UTC)


def kept(tmp_path) -> DirReleases:
    rel = DirReleases(tmp_path)
    publish(rel, movers_job(), [], lambda: "t1")
    return rel


def test_a_publish_that_stays_within_90_percent_writes(tmp_path):
    rel, sink, g = kept(tmp_path), Sink(), guard(897)  # 897 used + 2 planned (the screen and the run pointer) = 899
    assert publish_screens(rel, sink, "r1", quota=g) is True
    assert sink.puts == ["screen:r1:market", "pointer:run"] and g.hold is None


def test_a_publish_that_would_pass_90_percent_is_held_and_writes_nothing(tmp_path):
    rel, sink, g = kept(tmp_path), Sink(), guard(899)  # 899 + 2 planned = 901
    assert publish_screens(rel, sink, "r1", quota=g) is False
    assert sink.puts == []
    assert g.hold.text() == "held: quota, resets in 5 h"


def test_exactly_90_percent_is_not_past_it(tmp_path):
    rel, sink = kept(tmp_path), Sink()
    assert publish_screens(rel, sink, "r1", quota=guard(898)) is True  # 898 + 2 = 900


def test_a_held_publish_is_tried_again_in_full_next_time(tmp_path):
    rel, sink = kept(tmp_path), Sink()
    publish_screens(rel, sink, "r1", quota=guard(950))
    assert publish_screens(rel, sink, "r2", quota=guard(10)) is True
    assert sink.puts == ["screen:r2:market", "pointer:run"]  # nothing was marked as sent by the held run


def test_an_overlays_only_publish_is_held_too_and_keeps_its_bundles_for_next_time(tmp_path):
    rel, sink = kept(tmp_path), Sink()
    builder = lambda model: {"news-latest": {"n": 1}}
    assert publish_overlays(rel, sink, [builder], quota=guard(900)) == 0 and sink.puts == []
    assert publish_overlays(rel, sink, [builder], quota=guard(0)) == 1 and sink.puts == ["pointer:overlay:news-latest"]


def test_a_publish_with_nothing_to_write_asks_nothing_of_the_quota(tmp_path):
    rel, sink = kept(tmp_path), Sink()
    publish_screens(rel, sink, "r1")
    broken = QuotaGuard(SimpleNamespace(writes_today=lambda: pytest.fail("the quota was read for no write")), now=lambda: SEVEN_PM_UTC)
    assert publish_screens(rel, sink, "r2", quota=broken) is False and broken.hold is None


def test_an_unreadable_usage_does_not_stop_the_publish_and_says_so(tmp_path):
    def down():
        raise OSError("analytics answered 500")

    rel, sink = kept(tmp_path), Sink()
    g = QuotaGuard(SimpleNamespace(writes_today=down), now=lambda: SEVEN_PM_UTC)
    assert publish_screens(rel, sink, "r1", quota=g) is True
    assert g.hold is None and g.unknown == "analytics answered 500"


def test_hours_to_reset_round_up_to_the_next_00_00_utc():
    assert QuotaGuard(FakeKvUsage(999), now=lambda: datetime(2026, 12, 7, 18, 30, tzinfo=UTC)).check(5).text() == "held: quota, resets in 6 h"
    assert QuotaGuard(FakeKvUsage(999), now=lambda: datetime(2026, 12, 7, 23, 59, tzinfo=UTC)).check(5).text() == "held: quota, resets in 1 h"


def test_the_cloudflare_adapter_sums_todays_kv_writes_since_00_00_utc():
    asked = []

    def post(url, headers, body):
        asked.append((url, headers, json.loads(body)))
        return {"data": {"viewer": {"accounts": [{"kv": [{"dimensions": {"actionType": "read"}, "sum": {"requests": 700}}, {"dimensions": {"actionType": "write"}, "sum": {"requests": 412}}]}]}}}

    usage = CloudflareKvUsage("tok", "acct", now=lambda: SEVEN_PM_UTC, post=post)
    assert usage.writes_today() == 412
    url, headers, body = asked[0]
    assert url == "https://api.cloudflare.com/client/v4/graphql" and headers["authorization"] == "Bearer tok"
    assert body["variables"] == {"acc": "acct", "from": "2026-12-07T00:00:00Z", "to": "2026-12-07T19:00:00Z"}


def test_the_cloudflare_adapter_raises_when_analytics_returns_no_account():
    usage = CloudflareKvUsage("tok", "acct", now=lambda: SEVEN_PM_UTC, post=lambda *a: {"data": {"viewer": {"accounts": []}}})
    with pytest.raises(RuntimeError, match="no account"):
        usage.writes_today()


def test_the_guard_comes_from_the_analytics_token_and_account_and_is_absent_without_them(monkeypatch):
    monkeypatch.delenv("CF_ANALYTICS_TOKEN", raising=False)
    monkeypatch.delenv("CF_ACCOUNT_ID", raising=False)
    assert entry._env_quota() is None
    monkeypatch.setenv("CF_ANALYTICS_TOKEN", "tok")
    assert entry._env_quota() is None
    monkeypatch.setenv("CF_ACCOUNT_ID", "acct")
    assert isinstance(entry._env_quota().usage, CloudflareKvUsage)


def test_a_held_run_is_green_and_its_summary_says_held_and_when_the_quota_resets(real_run, tmp_path, monkeypatch, capsys):
    import shutil

    shutil.copytree(real_run[0].root, tmp_path / "remote")
    for k, v in REAL_ENV.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("STOCKPILOT_MODEL_DIR", str(tmp_path / "copy"))
    held = QuotaGuard(FakeKvUsage(990), now=lambda: SEVEN_PM_UTC)
    code = entry.main(["--jobs", "movers", "--merge", "--dry", "--from", REAL_START, "--to", REAL_END], remote=DirReleases(tmp_path / "remote"), quota=held)
    out = capsys.readouterr().out
    assert code == 0
    assert "publish: held: quota, resets in 5 h" in out
    assert "KV writes 0" in out
