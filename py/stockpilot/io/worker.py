"""Signed calls to the Worker from a Job (the only module besides `Door` that sends to it): its health report, the screen store and the model gate.

`Door` (stockpilot.io) owns the key and the transport; this client reuses both, so tests talk to a fake
Worker and never the network. Answers come back as (status, body): a 409 (duplicate) or a 429 (cap
reached) is an answer a Job acts on, not an error.
"""
import contextlib
import json
from dataclasses import dataclass

from .door import Door

DETAIL_MAX = 2000  # what the Worker accepts in a Job health detail (jobhealth.ts DETAIL_MAX): many misses are all named


@dataclass
class JobClient:
    door: Door

    def post(self, path: str, payload: dict | None = None, method: str = "POST") -> tuple[int, dict]:
        body = json.dumps(payload).encode() if payload is not None else None
        headers = {"content-type": "application/json", "x-signature": self.door.sign(body)}
        status, data = self.door.transport(method, self.door.base_url + path, headers, body)
        return status, data if isinstance(data, dict) else {}

    def _ok(self, path: str, payload: dict | None = None, method: str = "POST") -> dict:
        status, data = self.post(path, payload, method)
        if status >= 300:
            raise RuntimeError(f"{method} {path} answered {status}: {data.get('error') or data.get('reason') or ''}")
        return data

    def report(self, job: str, outcome: str, rows: int = 0, detail: str | None = None) -> None:
        """Tell the controls store how the Job ended (spec 194 D16): outcome is ok, refused (the write door said budget)
        or error. Best effort: a Worker without the route yet, or a refusing database, must not fail the Job."""
        body: dict = {"job": job, "outcome": outcome, "rows": rows}
        if detail:
            body["detail"] = detail[:DETAIL_MAX]
        with contextlib.suppress(Exception):
            self.post("/api/health/job", body)

    def report_sources(self, rows: list[dict]) -> None:
        """One call a run with every source's outcome counts (ADR 0030): the Worker stores one health row per source, in the database (no KV write).
        Best effort, like `report`."""
        with contextlib.suppress(Exception):
            self.post("/api/health/sources", {"rows": rows})

    def put_screen(self, key: str, body: str) -> bool:
        """One write to the screen store (ADR 0020): a screen, an overlay or the run pointer (keys: contract/src/keys), whose body is JSON text.
        The write door may hold a low-priority key when the day's KV writes run high (ADR 0029): that is an answer, not an error, and
        this returns False for it."""
        return "refused" not in self._ok("/api/screens/put", {"key": key, "body": body})

