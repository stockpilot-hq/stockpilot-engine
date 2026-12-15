"""The write side of the contract: ingest door, Job start and finish, the day's market status.

Every body is checked against the contract's JSON Schema before it leaves and after it returns. The
transport is injectable so tests talk to a mock of the contract, never the network. Broker code is
elsewhere; nothing here can place an order.
"""

import contextlib
import gzip
import hashlib
import hmac
import json
import os
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from .clock import ist_now, ist_text
from .schemas import check, validate_row

# (method, url, headers, body) -> (status, parsed json)
Transport = Callable[[str, str, dict[str, str], bytes | None], tuple[int, object]]


class DoorError(RuntimeError):
    pass


def outbound(sleep: Callable[[float], None] = time.sleep, wire: Callable | None = None) -> Transport:
    """The door's transport: each request leaves through the outbound call. Cloudflare refuses Python's default User-Agent on workers.dev
    (403, error code 1010); the wire sends its own. An answer is (status, parsed JSON); a refusal keeps the server's reason."""

    def send(method: str, url: str, headers: dict[str, str], body: bytes | None) -> tuple[int, object]:
        from stockpilot.platform.client import (  # the platform imports `io`, so `io` reaches it only when a request is sent
            Client,
            Missing,
            Refused,
            urllib_transport,
        )
        from stockpilot.platform.job import Policy

        # A reset, a cut-off body, a 429 or a 5xx waits and asks again; any other 4xx is the Worker's answer, asked once.
        policy = Policy(retries=3, backoff=1.0, breaker=10**9, final=tuple(c for c in range(400, 500) if c not in (404, 429)))
        try:
            res = Client(wire or urllib_transport, policy, "door", sleep=sleep, source="worker").call(url, method, body, headers)
        except (Refused, Missing) as e:
            if e.response is None:
                return 599, {"error": str(e)}
            return e.response.status, _refusal_body(e.response.body, e.response.status)
        return res.status, json.loads(_plain(res.body) or b"null")

    return send


def _plain(raw: bytes) -> bytes:
    return gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw  # published files are served gzipped, and urllib does not undo that


def _refusal_body(raw: bytes, status: int) -> object:
    """The server's reason for a non-2xx answer: its JSON body, else its text, else the status line. Never blank."""
    with contextlib.suppress(Exception):
        raw = _plain(raw)
    text = raw.decode("utf-8", "replace").strip()
    with contextlib.suppress(ValueError):
        parsed = json.loads(text)
        if isinstance(parsed, dict) and (parsed.get("error") or parsed.get("reason") or parsed.get("message")):
            return parsed
    return {"error": text[:300] or f"HTTP {status}"}


def new_run_id(kind: str, now: datetime | None = None) -> str:
    return f"{kind}-{(now or ist_now()).strftime('%Y%m%d')}-{uuid.uuid4().hex[:8]}"


@dataclass
class Door:
    base_url: str
    key: str
    transport: Transport = outbound()

    @classmethod
    def from_env(cls) -> "Door":
        return cls(os.environ["STOCKPILOT_API_URL"].rstrip("/"), os.environ["STOCKPILOT_INGEST_KEY"])

    def sign(self, body: bytes | None) -> str:
        """The signature the Worker checks: HMAC-SHA256 of the request body (empty for none) under the ingest key."""
        return hmac.new(self.key.encode(), body or b"", hashlib.sha256).hexdigest()

    def _call(self, route: str, method: str, path: str, payload: dict | None) -> object:
        if payload is not None:
            check(f"route.{route}.request", payload)
        body = json.dumps(payload).encode() if payload is not None else None
        headers = {"content-type": "application/json", "x-signature": self.sign(body)}
        status, data = self.transport(method, self.base_url + path, headers, body)
        if status >= 300:
            reason = data.get("error") or data.get("reason") if isinstance(data, dict) else None
            raise DoorError(f"{method} {path} answered {status}" + (f": {reason}" if reason else ""))
        check(f"route.{route}.response", data)
        return data

    def write_rows(self, table: str, run_id: str, rows: list[dict]) -> dict:
        """Validate every row first; one bad row stops the batch before anything is sent."""
        for row in rows:
            validate_row(table, row)
        return self._call("ingest_write", "POST", "/api/ingest", {"table": table, "run_id": run_id, "rows": rows})  # type: ignore[return-value]

    def upload_chunk(self, upload_id: str, seq: int) -> dict:
        """One piece of an uploaded file (base64 text) and how many pieces there are; `data` is None for a piece nobody sent."""
        return self._call("upload_chunk", "POST", "/api/ingest/upload-chunk", {"id": upload_id, "seq": seq})  # type: ignore[return-value]

    def upload_finish(self, upload_id: str, state: str, message: str | None, counts: dict | None) -> dict:
        """End an upload: its status is set and its pieces are deleted. `message` is a reason code, `counts` numbers only."""
        body = {"id": upload_id, "state": state, "message": message, "counts": counts}
        return self._call("upload_finish", "POST", "/api/ingest/upload-finish", body)  # type: ignore[return-value]

    def load_outside_india(self, holdings: list[dict], lots: list[dict]) -> dict:
        return self._call("outside_india_load", "POST", "/api/holdings/outside-india", {"holdings": holdings, "lots": lots})  # type: ignore[return-value]

    def heartbeat(self, part: str, version: str, ok: bool, error: str | None, next_expected_by: datetime | None) -> dict:
        body = {
            "part": part,
            "version": version,
            "at": ist_text(ist_now()),
            "ok": ok,
            "error": error,
            "next_expected_by": ist_text(next_expected_by) if next_expected_by else None,
        }
        return self._call("heartbeat_write", "POST", "/api/heartbeat", body)  # type: ignore[return-value]
