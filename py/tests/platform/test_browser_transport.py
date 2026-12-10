"""Yahoo answers 429 to a script's TLS from a runner (#535) and 200 to a browser's, so only its hosts go through curl_cffi; every other
source keeps the plain urllib transport."""
import io
from email.message import Message

from stockpilot.platform import client
from stockpilot.platform.client import Request, Response


def test_a_yahoo_host_goes_through_the_browser_transport(monkeypatch):
    seen = []
    monkeypatch.setattr(client, "_browser_transport", lambda req: seen.append(req.url) or Response(200, b"ok"))
    monkeypatch.setattr(client.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(AssertionError("urllib used")))
    for url in ("https://query1.finance.yahoo.com/v1/test/getcrumb", "https://fc.yahoo.com", "https://finance.yahoo.com/quote/X"):
        assert client.urllib_transport(Request(url)).status == 200
    assert len(seen) == 3


def test_any_other_host_keeps_urllib(monkeypatch):
    class Answer(io.BytesIO):
        status = 200
        headers = Message()

    monkeypatch.setattr(client, "_browser_transport", lambda req: (_ for _ in ()).throw(AssertionError("browser used")))
    monkeypatch.setattr(client.urllib.request, "urlopen", lambda req, timeout: Answer(b"plain"))
    for url in ("https://nsearchives.nseindia.com/x", "https://notyahoo.com/x", "https://example.invalid/yahoo.com"):
        assert client.urllib_transport(Request(url)).body == b"plain"


def test_a_browser_transport_failure_is_a_retryable_refusal(monkeypatch):
    import curl_cffi.requests as browser

    def boom(*a, **k):
        raise OSError("reset")

    monkeypatch.setattr(browser, "get", boom)
    assert client._browser_transport(Request("https://query1.finance.yahoo.com/x")).status == 599


def test_a_body_cut_off_midway_is_a_refusal_that_retries_not_a_crash(monkeypatch):
    import http.client

    class Cut:
        status = 200
        headers = Message()

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            raise http.client.IncompleteRead(b"x" * 10, 1)

    monkeypatch.setattr(client.urllib.request, "urlopen", lambda *a, **k: Cut())
    assert client.urllib_transport(Request("https://example.org/f")).status == 599
