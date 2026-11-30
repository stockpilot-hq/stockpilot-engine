"""One backoff for every Job that reads Yahoo's chart feed (usprices, dividends).

Yahoo answers shared runner IPs with 429. A URL is tried on both hosts, then again after a growing wait. When
several symbols in a row are refused even after that, Yahoo is refusing this runner: the feed raises `Refused` and the
Job stops, naming what it did not read, instead of spending its whole timeout learning nothing (#277)."""
import math
import time
import urllib.error
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from urllib.parse import parse_qs, urlparse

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


def report_missed(ctx, out: str, missed: list[str], held: list[str] = ()) -> str:
    """The Jobs' shared ending. The symbols come from the owners' holdings and the log is public, so the log and the result
    line carry counts only; the names go to Admin's Job health (`ctx.admin_detail`, sent through the signed door).
    Returns `out` unchanged when nothing was missed."""
    if held:
        ctx.admin_detail = f"held back {', '.join(held)}"
    if not missed:
        return out
    ctx.admin_detail = "; ".join(filter(None, [f"missed {', '.join(missed)}", ctx.admin_detail]))
    ctx.progress.line(f"{len(missed)} missed", "fail")
    return f"{out}; {len(missed)} missed"


def no_data_error(why: str, missed: list[str], held: list[str] = ()):
    """The failure of a private-list Job that read nothing: `why` (counts only) for the log, the names for Admin."""
    from stockpilot.runtime.itemclass import PrivateItemsError
    names = "; ".join(filter(None, [f"missed {', '.join(missed)}" if missed else "", f"held back {', '.join(held)}" if held else ""]))
    return PrivateItemsError(why, f"{why} ({names})" if names else why)


def via_yfinance(url: str) -> dict:
    """The chart feed's answer for one chart URL, read through yfinance (cookie, crumb, browser-like TLS). Yahoo answers a
    bare request from a runner with 429 where it answers this path (#277). The shape is the feed's own, so the Jobs'
    parsers do not change: `timestamp`, `indicators.quote[0].close` and `events.dividends`. A rate limit is raised as the
    429 the backoff and the breaker already know. Any other failure is raised as an OSError so the backoff retries it:
    yfinance would otherwise log it and hand back an empty frame, which reads as a clean "no data". Only a symbol Yahoo
    says it does not have is an empty answer. Imported lazily: yfinance pulls in pandas."""
    import yfinance as yf
    from yfinance.exceptions import YFRateLimitError, YFTickerMissingError

    yf.config.debug.hide_exceptions = False

    parts = urlparse(url)
    q = parse_qs(parts.query)
    start = datetime.fromtimestamp(int(q["period1"][0]), UTC).date()
    end = datetime.fromtimestamp(int(q["period2"][0]), UTC).date() + timedelta(days=1)  # history's end is exclusive
    try:
        frame = yf.Ticker(parts.path.rsplit("/", 1)[-1]).history(
            start=start, end=end, interval="1d", auto_adjust=False, actions=True)
    except YFRateLimitError as e:
        raise urllib.error.HTTPError(url, 429, "Too Many Requests", {}, None) from e  # type: ignore[arg-type]
    except YFTickerMissingError:
        return {"chart": {"result": []}}
    except OSError:
        raise
    except Exception as e:  # timeouts, resets, bad JSON, "Yahoo is down": all transient, all worth the backoff
        raise OSError(f"yfinance: {e}") from e
    if frame is None or frame.empty:
        return {"chart": {"result": []}}
    stamps, closes, divs = [], [], {}
    for idx, row in frame.iterrows():
        day: date = idx.date()  # the exchange's own calendar day, not the UTC one
        ts = int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp())
        close = row.get("Close")
        stamps.append(ts)
        closes.append(None if close is None or math.isnan(close) else float(close))
        amount = row.get("Dividends")
        if amount is not None and not math.isnan(amount) and amount > 0:
            divs[str(ts)] = {"date": ts, "amount": float(amount)}
    return {"chart": {"result": [{"timestamp": stamps, "indicators": {"quote": [{"close": closes}]},
                                  "events": {"dividends": divs}}]}}
