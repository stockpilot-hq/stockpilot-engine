import pytest

from stockpilot.platform.client import Response
from stockpilot.sources import yahoo


def fake(pages):
    calls = []

    def get(url, headers=None):
        calls.append(url)
        for prefix, res in pages.items():
            if url.startswith(prefix):
                return res
        raise AssertionError(url)

    return get, calls


def test_the_cookie_comes_from_the_host_that_answers_404_and_still_sets_one():
    get, calls = fake({yahoo.COOKIE_HOST: Response(404, b"", {"set-cookie": "A3=abc; Path=/"}), yahoo.CRUMB: Response(200, b"crumb1", {})})
    session = yahoo.signin(get)
    assert session.headers == {"cookie": "A3=abc"} and session.params == {"crumb": "crumb1"}
    assert calls[0] == yahoo.COOKIE_HOST


def test_the_finance_page_is_the_fallback_when_the_host_sets_no_cookie():
    get, _ = fake({yahoo.COOKIE_HOST: Response(200, b"", {}), "https://finance.yahoo.com/": Response(200, b"", {"set-cookie": "A1=x; Path=/"}), yahoo.CRUMB: Response(200, b"c", {})})
    assert yahoo.signin(get).headers == {"cookie": "A1=x"}


def test_no_cookie_anywhere_says_what_each_page_answered():
    get, _ = fake({yahoo.COOKIE_HOST: Response(429, b"", {}), "https://finance.yahoo.com/": Response(302, b"", {})})
    with pytest.raises(RuntimeError, match=r"no cookie \(HTTP 429, HTTP 302\)"):
        yahoo.signin(get)
