"""The outbound call (#644): `Client` over a fake transport. Pacing, jittered backoff, Retry-After, the breaker, cut-off bodies, 5xx,
slow-down stopping a sweep, one re-sign-in after a 401, the one browser identity. No network."""
import io
import re
from email.message import Message
from pathlib import Path

import pytest
from fakes_platform import FakeSource, ok

from stockpilot.platform import client as client_module
from stockpilot.platform.client import BROWSER_AGENT, Client, Missing, Refused, Request, Response
from stockpilot.platform.job import Policy, Session

URL = "https://site.test/q"


def make(src, policy=None, sleeps=None, rng=lambda: 0.5, **kw):
    sleeps = [] if sleeps is None else sleeps
    return Client(src, policy or Policy(retries=3, backoff=1.0, breaker=50), "r0", sleep=sleeps.append, rng=rng, **kw), sleeps


def test_requests_to_a_source_are_paced_by_its_policy(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(client_module.time, "monotonic", lambda: now[0])
    c, sleeps = make(FakeSource({URL: [ok(b"x")]}), Policy(min_interval=2.0, retries=1))
    c.get(URL)
    c.get(URL)
    c.get(URL)
    assert sleeps == [2.0, 4.0]


def test_backoff_doubles_and_carries_jitter():
    src = FakeSource({URL: [Response(500, b""), Response(500, b""), ok(b"fine")]})
    c, sleeps = make(src, rng=lambda: 1.0)  # the top of the jitter band
    assert c.get(URL).body == b"fine"
    assert sleeps == [pytest.approx(1.25), pytest.approx(2.5)]
    src = FakeSource({URL: [Response(500, b""), ok(b"fine")]})
    c, sleeps = make(src, rng=lambda: 0.0)  # the bottom
    c.get(URL)
    assert sleeps == [pytest.approx(0.75)]


def test_retry_after_sets_the_wait():
    src = FakeSource({URL: [Response(503, b"", {"retry-after": "7"}), ok(b"fine")]})
    c, sleeps = make(src)
    assert c.get(URL).body == b"fine"
    assert sleeps == [7.0]


def test_a_rate_limit_reset_header_sets_the_wait(monkeypatch):
    monkeypatch.setattr(client_module.time, "time", lambda: 1_000_000_000.0)
    src = FakeSource({URL: [Response(429, b"", {"x-ratelimit-reset": "1000000012"}), ok(b"fine")]})
    c, sleeps = make(src)
    c.get(URL)
    assert sleeps == [12.0]


def test_a_huge_retry_after_is_capped():
    src = FakeSource({URL: [Response(503, b"", {"retry-after": "99999"}), ok(b"fine")]})
    c, sleeps = make(src)
    c.get(URL)
    assert sleeps == [120.0]


def test_a_5xx_is_retried():
    src = FakeSource({URL: [Response(502, b""), Response(500, b""), ok(b"fine")]})
    c, _ = make(src)
    assert c.get(URL).body == b"fine"
    assert len(src.calls) == 3


def test_the_breaker_opens_after_consecutive_failures_and_asks_nothing_more():
    src = FakeSource({URL: [Response(500, b"")]})
    c, _ = make(src, Policy(retries=2, backoff=0, breaker=2))
    with pytest.raises(Refused, match="HTTP 500"):
        c.get(URL)
    with pytest.raises(Refused, match="circuit open"):
        c.get(URL)
    assert len(src.calls) == 2


def test_a_body_cut_off_midway_is_retried(monkeypatch):
    class Cut(io.BytesIO):
        status = 200
        headers = Message()

    cut = Cut(b"12345")
    cut.headers = Message()
    cut.headers["content-length"] = "10"
    monkeypatch.setattr(client_module.urllib.request, "urlopen", lambda req, timeout: cut)
    assert client_module.urllib_transport(Request("https://plain.test/x")).status == 599
    src = FakeSource({URL: [Response(599, b"IncompleteRead"), ok(b"whole")]})
    c, _ = make(src)
    assert c.get(URL).body == b"whole"


def test_a_slow_down_stops_the_sweep_and_keeps_what_arrived():
    urls = [f"https://site.test/{i}" for i in range(5)]
    src = FakeSource({urls[0]: [ok(b"a")], urls[1]: [ok(b"b")], urls[2]: [Response(429, b"slow")], urls[3]: [ok(b"d")], urls[4]: [ok(b"e")]})
    c, _ = make(src, Policy(retries=3, backoff=0, breaker=50, halt=(429,)))
    got = c.sweep(urls)
    assert {u: r.body for u, r in got.arrived.items()} == {urls[0]: b"a", urls[1]: b"b"}
    assert got.stopped and "429" in got.stopped
    assert [u for _, u in src.calls] == urls[:3]


def test_a_sweep_goes_past_a_missing_file():
    src = FakeSource({"https://site.test/a": [ok(b"a")], "https://site.test/c": [ok(b"c")]})
    got = make(src)[0].sweep(["https://site.test/a", "https://site.test/b", "https://site.test/c"])
    assert list(got.arrived) == ["https://site.test/a", "https://site.test/c"] and got.stopped is None and got.missing == ["https://site.test/b"]


def _signin(counter):
    def signin(get):
        counter.append(1)
        return Session(headers={"cookie": f"c{len(counter)}"}, params={"crumb": f"k{len(counter)}"})

    return signin


def test_a_401_renews_the_session_once_and_continues():
    n = []
    src = FakeSource({"https://site.test/q?crumb=k1": [Response(401, b"")], "https://site.test/q?crumb=k2": [ok(b"fine")]})
    c, _ = make(src, signin=_signin(n))
    assert c.get(URL).body == b"fine"
    assert len(n) == 2


def test_a_second_401_is_a_refusal_not_another_sign_in():
    n = []
    src = FakeSource({"https://site.test/q?crumb=k1": [Response(401, b"")], "https://site.test/q?crumb=k2": [Response(401, b"")]})
    c, _ = make(src, signin=_signin(n))
    with pytest.raises(Refused, match="401"):
        c.get(URL)
    assert len(n) == 2


def test_any_source_can_have_a_session_not_only_yahoo():
    n = []
    src = FakeSource({"https://other.test/z?crumb=k1": [ok(b"z")]})
    c, _ = make(src, signin=_signin(n))
    assert c.get("https://other.test/z").body == b"z"


def test_a_post_carries_its_method_body_and_source_name():
    seen = []

    def transport(req):
        seen.append(req)
        return ok(b"done")

    c, _ = make(transport, source="raw-store")
    assert c.call("https://site.test/up", method="POST", body=b"{}", headers={"x": "1"}).body == b"done"
    r = seen[0]
    assert (r.method, r.body, r.source, r.headers["x"]) == ("POST", b"{}", "raw-store", "1")


def test_a_missing_file_is_typed():
    with pytest.raises(Missing):
        make(FakeSource({}))[0].get(URL)


def test_the_browser_identity_exists_once():
    root = Path(client_module.__file__).parents[1]
    hits = [p.name for p in root.rglob("*.py") if re.search(r"Mozilla/5\.0", p.read_text())]
    assert hits == ["client.py"]
    assert BROWSER_AGENT.startswith("Mozilla/5.0")


def test_any_2xx_is_an_answer_and_a_201_or_204_is_not_retried():
    src = FakeSource({URL: [Response(201, b"made")], URL + "2": [Response(204, b"")]})
    c, sleeps = make(src)
    assert c.call(URL, "POST", b"{}").status == 201 and c.call(URL + "2", "DELETE").status == 204
    assert sleeps == [] and len(src.calls) == 2


def test_a_refusal_carries_the_last_answer_so_a_caller_can_read_its_body_and_status():
    src = FakeSource({URL: [Response(503, b"down")]})
    c, _ = make(src, Policy(retries=2, backoff=1.0, breaker=50))
    with pytest.raises(Refused) as e:
        c.get(URL)
    assert e.value.response.status == 503 and e.value.response.body == b"down"
    src = FakeSource({URL: [Response(404, b"nothing here")]})
    c, _ = make(src)
    with pytest.raises(Missing) as m:
        c.get(URL)
    assert m.value.response.body == b"nothing here"


def test_a_final_status_is_an_answer_asked_once_and_leaves_the_breaker_alone():
    src = FakeSource({URL: [Response(422, b"duplicate")]})
    c, sleeps = make(src, Policy(retries=4, backoff=1.0, breaker=2, final=(422,)))
    for _ in range(3):
        with pytest.raises(Refused, match="HTTP 422") as e:
            c.get(URL)
        assert e.value.response.body == b"duplicate"
    assert sleeps == [] and len(src.calls) == 3
