"""The mechanical Job: make the nightly forecast file that `forecast` and `screen` read (v2's nightly workflow made it; v3 had
nothing, so the file froze). Public data only, no database reads.

1. Download the price files of the last ten years from the release `history-prices` (free, public).
2. Add the days since the newest stored day from the exchanges' own daily files (the same top-up the history files always
   used; v3's `history` Job posts to the database and never touched this release).
3. Fit, test walk-forward and write `<day>.json`, `report-<day>.json`, `report-<day>.md` (`stockpilot.mechanical.run`).
4. Refuse a thin or stale file. A refusal fails the Job, so Admin shows it and the 5-minute tick tries again with backoff.
5. Attach the files to the release `mechanical-latest`, keep the topped-up price files on `history-prices`, and publish one
   summary row (the `mechanical` dataset) so Admin shows when the last file was made.

The workflow `mechanical.yml` runs this with a token that may write releases; the tick starts it like every other Job."""
import json
import os
import subprocess
import tempfile
from collections.abc import Callable
from datetime import date, timedelta
from pathlib import Path

from stockpilot.runtime import JobContext

KIND = DATASET = "mechanical"
PRICE_TAG = "history-prices"
FILE_TAG = "mechanical-latest"
YEARS = 9                # years of prices the model reads (v2's setting)
MIN_STOCKS = 1500        # fewer stocks than this is a broken source, not a quiet day
COVERAGE = (0.6, 0.95)   # the observed share of outcomes inside the range; outside it the file is not trusted
MAX_AGE_DAYS = 5         # a long weekend plus a holiday; older than this the exchange files did not arrive
MAX_GAP_DAYS = 60        # most days one run tops up; a longer gap needs the `history` backfill, not this Job


def gh(*args: str) -> None:
    subprocess.run(["gh", *args], check=True)


def check_file(doc: dict, today: date) -> None:
    """Raise unless the results file is complete and recent enough for the other Jobs to rank on."""
    n = int(doc.get("universe_count") or 0)
    if n < MIN_STOCKS:
        raise RuntimeError(f"only {n} stocks forecast (need {MIN_STOCKS}): the price files are incomplete")
    cov = doc.get("observed_coverage")
    if cov is None or not COVERAGE[0] < cov < COVERAGE[1]:
        raise RuntimeError(f"price range held {cov} of outcomes in the test, outside {COVERAGE}: the file is not trusted")
    as_of = date.fromisoformat(doc["as_of"])
    if (today - as_of).days > MAX_AGE_DAYS:
        raise RuntimeError(f"newest price day is {as_of}, more than {MAX_AGE_DAYS} days before {today}: the exchange files did not arrive")
    if any((r.get("signals") or {}).get("liquidity") is None for r in doc["results"]):
        raise RuntimeError("a stock has no liquidity signal: `screen` needs it")


def newest_day(con) -> date | None:
    got = con.execute("select max(date) from prices").fetchone()
    return got[0] if got else None


def restore_prices(directory: Path, today: date, run_gh: Callable[..., None] = gh) -> None:
    for y in range(today.year - YEARS, today.year + 1):
        try:
            run_gh("release", "download", PRICE_TAG, "-D", str(directory), "-p", f"prices-*-{y}.parquet",
                   "-p", f"checked-*-{y}.parquet", "--clobber")
        except subprocess.CalledProcessError:   # a year with no file (the oldest ones) is not an error
            continue


def top_up(directory: Path, today: date, fetch: Callable[[str], bytes | None]) -> dict:
    """Add the exchange files for every day after the newest stored one (at least the last 5 weekdays, which re-asks a late file)."""
    from stockpilot.sources.history import HistoryStore, daily, open_history
    last = newest_day(open_history(directory))
    if last is None:
        raise RuntimeError("the price files release holds no prices")
    gap = (today - last).days + 1
    if gap > MAX_GAP_DAYS:
        raise RuntimeError(f"newest stored price is {last}, {gap} days back: too far to top up here")
    return daily(HistoryStore(directory), today, fetch, lookback=max(5, gap))


def build(directory: Path, out: Path):
    from stockpilot.mechanical import run as mech
    from stockpilot.mechanical.panel import from_history
    from stockpilot.sources.history import open_history
    doc, report = mech.forecast(from_history(open_history(directory), years=YEARS))
    mech.write(out, doc, report)
    return doc, report


def upload(out: Path, directory: Path, doc: dict, today: date, run_gh: Callable[..., None] = gh) -> None:
    try:
        run_gh("release", "view", FILE_TAG)
    except subprocess.CalledProcessError:
        run_gh("release", "create", FILE_TAG, "--title", "Latest mechanical forecast", "--notes",
               "Rolling public forecast files. Nothing private.")
    files = sorted(str(p) for p in (out / "mechanical").glob(f"*{doc['as_of']}.*"))
    run_gh("release", "upload", FILE_TAG, *files, "--clobber")
    # The topped-up price files go back, so the next night starts at yesterday and not at the old gap.
    kept = sorted(str(p) for y in (today.year, today.year - 1) for p in directory.glob(f"*-{y}.parquet"))
    if kept:
        run_gh("release", "upload", PRICE_TAG, *kept, "--clobber")


def run(ctx: JobContext, fetch: Callable[[str], bytes | None] | None = None, run_gh: Callable[..., None] = gh,
        work: Path | None = None, make: Callable[[Path, Path], tuple[dict, dict]] = build) -> str:
    if fetch is None:
        from stockpilot.sources.http import fetch
    today = ctx.range.end
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(work or tmp)
        prices, out = base / "history", base / "site"
        prices.mkdir(parents=True, exist_ok=True)
        restore_prices(prices, today, run_gh)
        added = top_up(prices, today, fetch)
        ctx.progress.line("price files topped up: " + json.dumps(added, default=str), "ok")
        doc, _ = make(prices, out)
        check_file(doc, today)
        if os.environ.get("STOCKPILOT_NO_RELEASE_UPLOAD"):  # the full-stack run reads the releases and never rewrites them
            ctx.progress.line("release upload skipped (STOCKPILOT_NO_RELEASE_UPLOAD)")
        else:
            upload(out, prices, doc, today, run_gh)
    ctx.publish(DATASET, [{"id": doc["as_of"], "day": doc["as_of"], "stocks": doc["universe_count"],
                           "coverage": doc["observed_coverage"]}], source="exchange files", as_of=doc["as_of"])
    return f"forecast file {doc['as_of']}: {doc['universe_count']} stocks"
