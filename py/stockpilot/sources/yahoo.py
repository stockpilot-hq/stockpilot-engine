"""One backoff for every Job that reads Yahoo's chart feed (usprices, dividends).

Yahoo answers shared runner IPs with 429. A URL is tried on both hosts, then again after a growing wait."""
import time
import urllib.error
from collections.abc import Callable

HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")
ROUNDS = 4  # each round tries every host; between rounds wait 10, 20, 40 s


def resilient(fetch_json: Callable[[str], object], sleep: Callable[[float], None] = time.sleep) -> Callable[[str], object]:
    """Retries one chart URL across both Yahoo hosts with a growing wait; raises the last error when all rounds fail."""
    def get(url: str) -> object:
        last: Exception | None = None
        for rnd in range(ROUNDS):
            for host in HOSTS:
                try:
                    return fetch_json(url.replace(HOSTS[0], host))
                except (OSError, urllib.error.URLError) as e:  # HTTPError (429, 5xx) is an OSError
                    last = e
            if rnd < ROUNDS - 1:
                sleep(10 * 2 ** rnd)
        raise last  # type: ignore[misc]
    return get
