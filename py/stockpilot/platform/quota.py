"""The KV quota guard (#515, spec #510 story 22). Workers KV's free tier allows 1,000 writes a day, reset at 00:00 UTC. Before a publish
writes, it asks the guard whether today's writes plus the planned ones would pass 90% of that; if so the publish holds itself. A held
run is not a failure: nothing is written or remembered as sent, so the next run tries again in full.

`KvUsage` is the port: `writes_today()`. Adapters: `CloudflareKvUsage` (the GraphQL analytics, the same `kvOperationsAdaptiveGroups` look
`tools/measure/measure.mjs` takes, for a runner that holds the analytics token), `DoorKvUsage` (the Worker's signed `/api/ingest/kv-usage`, which
reads the same analytics: what a workflow has, since it holds the door key and no analytics token) and `FakeKvUsage` (the test fixture)."""
from __future__ import annotations

import json
import math
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Protocol

KV_WRITES_PER_DAY = 1000
HOLD_SHARE = 0.9  # a publish that would take the day past this share of the limit is held
GRAPHQL = "https://api.cloudflare.com/client/v4/graphql"
_QUERY = """query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){
 kv:kvOperationsAdaptiveGroups(limit:100,filter:{datetime_geq:$from,datetime_lt:$to}){dimensions{actionType} sum{requests}}}}}"""


class KvUsage(Protocol):
    def writes_today(self) -> int: ...


class FakeKvUsage:
    """The usage reader as a fixture: it reports the writes it was given."""

    def __init__(self, writes: int):
        self.writes = writes

    def writes_today(self) -> int:
        return self.writes


def _urllib_post(url: str, headers: dict[str, str], body: bytes) -> dict:
    req = urllib.request.Request(url, data=body, headers={"user-agent": "stockpilot-job", **headers}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read())


class CloudflareKvUsage:
    """Today's KV writes (UTC day so far) from Cloudflare's GraphQL analytics. `post(url, headers, body) -> json` is the HTTP call, a fake in tests."""

    def __init__(self, token: str, account: str, *, now: Callable[[], datetime] = lambda: datetime.now(UTC), post=_urllib_post):
        self.token, self.account, self.now, self.post = token, account, now, post

    def writes_today(self) -> int:
        now = self.now().astimezone(UTC)
        stamp = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
        variables = {"acc": self.account, "from": stamp(now.replace(hour=0, minute=0, second=0, microsecond=0)), "to": stamp(now)}
        answer = self.post(GRAPHQL, {"authorization": f"Bearer {self.token}", "content-type": "application/json"}, json.dumps({"query": _QUERY, "variables": variables}).encode())
        accounts = ((answer.get("data") or {}).get("viewer") or {}).get("accounts") or []
        if not accounts:
            raise RuntimeError("analytics returned no account")
        return sum(g["sum"]["requests"] for g in accounts[0].get("kv") or [] if g["dimensions"]["actionType"] == "write")


class DoorKvUsage:
    """Today's KV writes as the Worker reports them over the signed door (`GET /api/ingest/kv-usage` -> {"writes": n})."""

    PATH = "/api/ingest/kv-usage"

    def __init__(self, door):
        self.door = door

    def writes_today(self) -> int:
        from stockpilot.runtime.client import JobClient

        status, body = JobClient(self.door).post(self.PATH, method="GET")
        if status >= 300 or not isinstance(body.get("writes"), int):
            raise RuntimeError(f"the Worker's KV usage read answered {status}: {body.get('error') or 'no count'}")
        return body["writes"]


@dataclass(frozen=True)
class Hold:
    used: int
    planned: int
    resets_in_hours: int

    def text(self) -> str:
        return f"held: quota, resets in {self.resets_in_hours} h"


class QuotaGuard:
    """Asks the usage reader before a publish. `hold` is the last refusal (None while the publish went ahead); `unknown` holds the reason when
    the usage could not be read: the publish then goes ahead (an analytics outage must not stop the data) and the summary says so."""

    def __init__(self, usage: KvUsage, *, now: Callable[[], datetime] = lambda: datetime.now(UTC)):
        self.usage, self.now = usage, now
        self.hold: Hold | None = None
        self.unknown: str | None = None

    def check(self, planned: int) -> Hold | None:
        """None when `planned` more writes keep today within 90% of the day's limit, else the Hold."""
        try:
            used = self.usage.writes_today()
        except Exception as err:  # noqa: BLE001 - any failure to read usage is "unknown", never a failed run
            self.unknown, self.hold = str(err), None
            return None
        self.unknown = None
        if used + planned <= KV_WRITES_PER_DAY * HOLD_SHARE:
            self.hold = None
            return None
        now = self.now().astimezone(UTC)
        reset = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
        self.hold = Hold(used, planned, max(1, math.ceil((reset - now).total_seconds() / 3600)))
        return self.hold

    def summary(self) -> str | None:
        """The line for the run summary: the hold, or that the usage could not be read; None when the publish went ahead (or never asked)."""
        if self.hold:
            return f"publish: {self.hold.text()} (KV writes today {self.hold.used} + planned {self.hold.planned} would pass {int(HOLD_SHARE * 100)}% of {KV_WRITES_PER_DAY})"
        if self.unknown:
            return f"publish: quota not checked, usage unreadable: {self.unknown}"
        return None
