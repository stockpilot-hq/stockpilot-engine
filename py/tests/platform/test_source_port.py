"""The source port (#436): a Source may sign in once (cookie and crumb), is re-signed on a 401, and stops at the first
status its Policy names (a 429). Seam: `Client` over a fake transport. No network."""
import pytest
from fakes_platform import FakeSource, ok

from stockpilot.platform.client import Client, Refused, Response
from stockpilot.platform.job import Policy, Session

SIGNIN_CALLS: list[str] = []


def signin(get) -> Session:
    res = get("https://site.test/home")
    crumb = get("https://site.test/crumb", {"cookie": res.headers["set-cookie"]}).body.decode()
    SIGNIN_CALLS.append(crumb)
    return Session(headers={"cookie": res.headers["set-cookie"]}, params={"crumb": crumb})


def client(src, policy=None, sign=signin):
    return Client(src, policy or Policy(retries=2, backoff=0), "r0", sleep=lambda s: None, signin=sign)


@pytest.fixture(autouse=True)
def _reset():
    SIGNIN_CALLS.clear()


def script(**more):
    return {"https://site.test/home": [ok(b"", **{"set-cookie": "A3=x"})],
            "https://site.test/crumb": [ok(b"c1")], **more}


def test_the_session_is_made_once_and_rides_on_every_request():
    src = FakeSource(script(**{"https://site.test/q?crumb=c1": [ok(b"one")], "https://site.test/q?a=1&crumb=c1": [ok(b"two")]}))
    c = client(src)
    assert c.get("https://site.test/q").body == b"one"
    assert c.get("https://site.test/q?a=1").body == b"two"
    assert SIGNIN_CALLS == ["c1"]
    assert src.headers[-1]["cookie"] == "A3=x"


def test_a_401_signs_in_again_once_and_retries():
    src = FakeSource(script(**{"https://site.test/q?crumb=c1": [Response(401, b""), ok(b"fine")]}))
    assert client(src).get("https://site.test/q").body == b"fine"
    assert len(SIGNIN_CALLS) == 2


def test_a_status_the_policy_halts_on_opens_the_circuit_at_once():
    src = FakeSource(script(**{"https://site.test/q?crumb=c1": [Response(429, b"slow down")]}))
    c = client(src, Policy(retries=3, backoff=0, breaker=50, halt=(429,)))
    with pytest.raises(Refused, match="429"):
        c.get("https://site.test/q")
    seen = len(src.calls)
    with pytest.raises(Refused, match=r"circuit open.*HTTP 429"):  # the open circuit still names what opened it
        c.get("https://site.test/q")
    assert len(src.calls) == seen  # nothing more is asked of a source that said slow down


def test_a_source_with_no_sign_in_is_untouched():
    src = FakeSource({"https://site.test/q": [ok(b"plain")]})
    assert client(src, sign=None).get("https://site.test/q").body == b"plain"


def test_a_200_the_policy_calls_absent_is_a_missing_file_not_a_refusal():
    # BSE answers a non-trading day with an HTML stub and status 200: the day has no file, and a run must go past it
    from stockpilot.platform.client import Missing

    stub = lambda r: "no file today" if r.body.startswith(b"<html") else None
    src = FakeSource({"https://site.test/q": [ok(b"<html>stub</html>")]})
    with pytest.raises(Missing):
        client(src, Policy(retries=2, backoff=0, absent=stub), sign=None).get("https://site.test/q")
    assert len(src.headers) == 1  # no retry: asking again cannot make the file appear


def test_a_failed_sign_in_is_named_in_the_refusal_and_in_the_open_circuit():
    def broken(get):
        raise RuntimeError("no cookie")

    c = client(FakeSource({}), Policy(retries=2, backoff=0, breaker=2), sign=broken)
    with pytest.raises(Refused, match="^sign-in failed: no cookie$"):
        c.get("https://site.test/q")
    with pytest.raises(Refused, match="circuit open.*sign-in failed: no cookie"):
        c.get("https://site.test/other")
