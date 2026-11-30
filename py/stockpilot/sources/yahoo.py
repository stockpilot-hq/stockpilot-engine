"""One backoff for every Job that reads Yahoo's chart feed (usprices, dividends).

Yahoo answers shared runner IPs with 429. A URL is tried on both hosts, then again after a growing wait. When
several symbols in a row are refused even after that, Yahoo is refusing this runner: the feed raises `Refused` and the
Job stops, naming what it did not read, instead of spending its whole timeout learning nothing (#277)."""
import time
import urllib.error
from collections.abc import Callable

HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")
ROUNDS = 4  # each round tries every host; between rounds wait 10, 20, 40 s
REFUSED_IN_A_ROW = 3  # symbols refused with 429 after every round, with no read between, before the Job stops


class Refused(OSError):
    """Yahoo has refused this runner for several symbols in a row; reading more only burns runner time."""


def resilient(fetch_json: Callable[[str], object], sleep: Callable[[float], None] = time.sleep) -> Callable[[str], object]:
    """Retries one chart URL across both Yahoo hosts with a growing wait; raises the last error when all rounds fail."""
    refused = 0

    def get(url: str) -> object:
        nonlocal refused
        if refused >= REFUSED_IN_A_ROW:
            raise Refused("Yahoo is refusing this runner (429)")
        last: Exception | None = None
        for rnd in range(ROUNDS):
            for host in HOSTS:
                try:
                    got = fetch_json(url.replace(HOSTS[0], host))
                    refused = 0
                    return got
                except (OSError, urllib.error.URLError) as e:  # HTTPError (429, 5xx) is an OSError
                    last = e
            if rnd < ROUNDS - 1:
                sleep(10 * 2 ** rnd)
        if isinstance(last, urllib.error.HTTPError) and last.code == 429:
            refused += 1
            if refused >= REFUSED_IN_A_ROW:
                raise Refused("Yahoo is refusing this runner (429)") from last
        else:
            refused = 0
        raise last  # type: ignore[misc]
    return get


def report_missed(progress, out: str, missed: list[str]) -> str:
    """The Jobs' shared ending: name the symbols that could not be read in the result line and on the run's log as a
    failure line (the missed-run check and Admin read it). Returns `out` unchanged when nothing was missed."""
    if not missed:
        return out
    names = ", ".join(missed)
    progress.line(f"missed {names}", "fail")
    return f"{out}; missed {names}"
