"""Re-dispatch of a failed Job (spec 194, ticket 198, D13 and D16).

A failed Job is run again twice, after 15 minutes and then after 60. After the second retry fails it is shown as failed
and one issue opens (the Worker opens it when a red follows a non-red). A budget skip is not a failure and is never
retried. A retry never takes the day's writes past 60% of the limit.

`decide` is the whole decision and touches nothing. `retry.yml` calls the CLI below: `decide` reads today's writes and
prints the answer, `report-failed` reports the final failure once.

Rows per retry: a retry declares `rows`, the most one run writes (default RETRY_ROWS). The write door skips unchanged
rows, so a retry of a run that got part-way writes less, never more. Reading today's count is one cheap signed GET.
"""
import argparse
import os
import sys
from dataclasses import dataclass
from typing import Literal

DELAYS = (15, 60)          # minutes before the first and the second retry
LIMIT_SHARE = 0.6          # a retry may not take the day past this share of the write limit (D13)
RETRY_ROWS = 5_000         # rows a retry declares by default, per retry


Action = Literal["retry", "give_up", "skip"]


@dataclass(frozen=True)
class Decision:
    action: Action
    delay_minutes: int
    reason: str


def is_budget_skip(detail: str | None) -> bool:
    return "skipped: budget" in (detail or "")


def decide(*, attempt: int, used: int | None, limit: int | None, rows: int, detail: str | None = None) -> Decision:
    """`attempt` is how many runs have failed so far (1 after the first). `used` and `limit` are today's writes and
    the daily write limit; None when they could not be read. `rows` is what the retry declares it may write."""
    if attempt < 1:
        raise ValueError("attempt counts failures from 1")
    if is_budget_skip(detail):
        return Decision("skip", 0, "skipped: budget is not a failure; no retry")
    if attempt > len(DELAYS):
        return Decision("give_up", 0, f"failed after {len(DELAYS)} retries")
    if used is None or not limit:
        return Decision("give_up", 0, "today's writes cannot be read, so no retry spends them")
    if used + rows > LIMIT_SHARE * limit:
        return Decision("give_up", 0, f"a retry of {rows} rows would pass 60% of the write limit ({used} of {limit} used)")
    return Decision("retry", DELAYS[attempt - 1], f"retry {attempt} of {len(DELAYS)} in {DELAYS[attempt - 1]} minutes, declares {rows} rows")


def _client():
    from stockpilot.io import Door
    from stockpilot.runtime.client import JobClient
    return JobClient(Door.from_env())


def todays_writes(client) -> tuple[int | None, int | None]:
    try:
        status, data = client.post("/api/health/writes", None, "GET")
    except Exception:  # noqa: BLE001 - unreadable means no retry
        return None, None
    if status >= 300 or not isinstance(data.get("used"), int) or not isinstance(data.get("limit"), int):
        return None, None
    return data["used"], data["limit"]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m stockpilot.retry")
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("decide")
    d.add_argument("--attempt", type=int, required=True)
    d.add_argument("--rows", type=int, default=RETRY_ROWS)
    d.add_argument("--detail", default="")
    r = sub.add_parser("report-failed")
    r.add_argument("--job", required=True)
    r.add_argument("--detail", default="failed after 2 retries")
    a = ap.parse_args(argv)
    client = _client()
    if a.cmd == "decide":
        used, limit = todays_writes(client)
        out = decide(attempt=a.attempt, used=used, limit=limit, rows=a.rows, detail=a.detail)
        print(out.reason, file=sys.stderr)
        lines = [f"action={out.action}", f"delay={out.delay_minutes}"]
    else:
        client.report(a.job, "error", 0, a.detail)  # the one red: the Worker opens one issue for it
        lines = [f"reported={a.job}"]
    sink = os.environ.get("GITHUB_OUTPUT")
    if sink:
        with open(sink, "a") as f:
            f.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
