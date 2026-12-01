"""The production rebuild (v3.2 #312): `.github/workflows/rebuild.yml` runs every Job once against production.

`python -m stockpilot.rebuild summary`  reads the workflow's `needs` (JSON in NEEDS) and prints one row per Job: result and rows written.
`python -m stockpilot.rebuild timing`   signs in as the bot (SP_BOT_KEY) and prints the median of 5 opens per screen.
`python -m stockpilot.rebuild fund-id`  prints one fund id for the fundcall Job.
Output goes to a public log: Job names, statuses, counts and milliseconds only, never a response body or an item name."""
import http.cookiejar
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass

from stockpilot.fullstack import SAMPLE

OPENS = 5
SLOW_MS = 1500
BUDGET = 100_000  # D1 rows written per day
# The five screens, by the API route each one opens on (the same routes the before figures were taken on).
SCREENS = [("today", "/api/today"), ("watchlist", "/api/watchlist"), ("holdings", "/api/portfolio/holdings"),
           ("stock", f"/api/stocks/{SAMPLE[0]}"), ("market", "/api/market/indices")]
# The workflow's job ids in dependency order (the same order as `fullstack.plan`); `fund` and `timing` only help, they run no Job.
ORDER = ["universe", "calendar", "history", "facts", "mechanical", "screen", "forecast", "lists", "market", "record", "funds",
         "fundholdings", "usprices", "dividends", "models"]
HELPERS = {"fund", "timing"}
_STATUS ={"success": "ok", "failure": "FAILED", "cancelled": "cancelled", "skipped": "skipped"}


@dataclass(frozen=True)
class JobRow:
    job: str
    status: str
    rows: int | None


@dataclass(frozen=True)
class Timing:
    screen: str
    median_ms: int
    status: int
    over: bool


def job_rows(needs: dict) -> list[JobRow]:
    """One row per Job from the workflow's `needs` context. A reusable call carries `rows`; an inline job carries `results`."""
    out = []
    wanted = [n for n in needs if n not in HELPERS]
    for name in sorted(wanted, key=lambda n: ORDER.index(n) if n in ORDER else len(ORDER)):
        need = needs[name]
        outputs = need.get("outputs") or {}
        if outputs.get("results"):
            for r in json.loads(outputs["results"]):
                label = r["kind"] if r["subject"] in ("all", r["kind"]) else f"{r['kind']} {r['subject']}"
                out.append(JobRow(label, "ok" if r["ok"] else "FAILED", r["rows"]))
            continue
        rows = outputs.get("rows")
        out.append(JobRow(name, _STATUS.get(need.get("result", ""), need.get("result", "?")), int(rows) if rows else None))
    return out


def render_summary(rows: list[JobRow], budget: int = BUDGET) -> str:
    total = sum(r.rows or 0 for r in rows)
    ran = [r for r in rows if r.status != "skipped"]
    out = ["## Production rebuild", "", "| Job | Result | Rows written |", "| --- | --- | --- |"]
    out += [f"| {r.job} | {r.status} | {r.rows if r.rows is not None else '-'} |" for r in rows]
    out += ["", f"{sum(r.status == 'ok' for r in ran)} of {len(ran)} Jobs ok, {total} rows written in all (budget {budget} a day, "
            "production had used some before this run)."]
    return "\n".join(out) + "\n"


def time_screens(screens: list[tuple[str, str]], get: Callable[[str], int], clock: Callable[[], float] = time.monotonic) -> list[Timing]:
    """Open each screen's route OPENS times; `get` returns the status and the body is never kept."""
    out = []
    for name, path in screens:
        ms, status = [], 0
        for _ in range(OPENS):
            t0 = clock()
            status = get(path)
            ms.append((clock() - t0) * 1000)
        median = round(statistics.median(ms))
        out.append(Timing(name, median, status, median > SLOW_MS))
    return out


def render_timings(timings: list[Timing]) -> str:
    out = [f"## Production screen opens (median of {OPENS}, ms)", "", "| Screen | Median ms | Status | Verdict |", "| --- | --- | --- | --- |"]
    out += [f"| {t.screen} | {t.median_ms} | {t.status} | {f'OVER {SLOW_MS}' if t.over else 'ok'} |" for t in timings]
    return "\n".join(out) + "\n"


def _signed_in_opener(base: str, key: str):
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    req = urllib.request.Request(f"{base}/login/bot", method="POST", headers={"Authorization": f"Bearer {key}"})
    with opener.open(req, timeout=30) as res:
        if res.status != 200:
            raise RuntimeError(f"bot sign-in answered {res.status}")
    return opener


def _getter(opener, base: str) -> Callable[[str], int]:
    def get(path: str) -> int:
        try:
            with opener.open(f"{base}{path}", timeout=180) as res:
                res.read()
                return res.status
        except urllib.error.HTTPError as err:
            return err.code
        except OSError:
            return 0
    return get


def main(argv: list[str] | None = None) -> int:
    cmd = (argv if argv is not None else sys.argv[1:])[:1]
    base = os.environ.get("STOCKPILOT_API_URL", "").rstrip("/")
    if cmd == ["summary"]:
        print(render_summary(job_rows(json.loads(os.environ["NEEDS"]))))
        return 0
    if cmd not in (["timing"], ["fund-id"]):
        print("usage: python -m stockpilot.rebuild summary|timing|fund-id", file=sys.stderr)
        return 2
    key = os.environ.get("SP_BOT_KEY", "")
    if not key:
        if cmd == ["timing"]:
            print("SP_BOT_KEY is not set in the ops environment: production timing skipped (the owner's morning check covers it).")
        return 0
    try:
        opener = _signed_in_opener(base, key)
    except (OSError, RuntimeError) as err:
        print(f"bot sign-in failed ({type(err).__name__}); {cmd[0]} skipped", file=sys.stderr if cmd == ["fund-id"] else sys.stdout)
        return 0
    if cmd == ["timing"]:
        print(render_timings(time_screens(SCREENS, _getter(opener, base))))
        return 0
    try:
        with opener.open(f"{base}/api/funds?limit=1", timeout=60) as res:
            funds = json.load(res).get("funds") or []
    except (OSError, ValueError):
        funds = []
    print(funds[0]["id"] if funds else "")
    return 0


if __name__ == "__main__":
    sys.exit(main())
