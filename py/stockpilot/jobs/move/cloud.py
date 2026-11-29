"""The move's real outside calls: the front door, Cloudflare (Pages and Workers), GitHub, the target App.

Every call goes through one `Http` function, so tests pass a fake and nothing here needs a network to be checked.
Tokens come from the workflow's environment and are never printed.
"""
from __future__ import annotations

import json
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

from . import MoveError

Http = Callable[[str, str, dict[str, str], bytes | None], tuple[int, dict[str, str], bytes]]
CF = "https://api.cloudflare.com/client/v4"
GH = "https://api.github.com"
ENGINE_REPO = "stockpilot-hq/stockpilot-engine"
# The Job pressed to prove dispatch works: public data, one dataset, safe to run again.
PROBE_KIND = "calendar"


def http(method: str, url: str, headers: dict[str, str], body: bytes | None) -> tuple[int, dict[str, str], bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return res.status, {k.lower(): v for k, v in res.headers.items()}, res.read()
    except urllib.error.HTTPError as err:
        return err.code, {k.lower(): v for k, v in err.headers.items()}, err.read()


def _json(status: int, body: bytes, what: str) -> dict:
    if status >= 300:
        raise MoveError(f"{what} answered {status}.")
    return json.loads(body or b"{}")


class Cloud:
    def __init__(self, send: Http = http, sleep: Callable[[float], None] = time.sleep,
                 now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
        self.send, self.sleep, self.now = send, sleep, now

    def call(self, method: str, url: str, token: str | None = None, body: dict | None = None,
             headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], bytes]:
        h = {"content-type": "application/json", "user-agent": "stockpilot-move", **(headers or {})}
        if token:
            h["authorization"] = f"Bearer {token}"
        return self.send(method, url, h, json.dumps(body).encode() if body is not None else None)

    # ---- the front door ---------------------------------------------------------------------------------------
    def hold(self, door: str, key: str, on: bool, minutes: int) -> None:
        body = {"on": True, "minutes": minutes, "why": "move"} if on else {"on": False}
        status, _, _ = self.call("POST", f"{door}/api/admin/hold", key, body)
        if status != 200:
            raise MoveError(f"The front door refused the hold ({status}). Is HOLD_KEY set on both sides?")

    def report(self, door: str, key: str, doc: dict) -> None:
        self.call("POST", f"{door}/api/admin/move-report", key, doc)

    def health(self, door: str, tries: int = 3) -> None:
        """One health read (a few tries for the front door to pick up the new origin)."""
        last = 0
        for i in range(tries):
            last, _, _ = self.call("GET", f"{door}/api/status")
            if last == 200:
                return
            if i + 1 < tries:
                self.sleep(10)
        raise MoveError(f"The health read through the front door answered {last}.")

    def used_today(self, base: str, secret: str | None) -> int | None:
        if not secret:
            return None
        try:
            status, _, body = self.call("GET", f"{base}/api/health", headers={"x-health-secret": secret})
            return int(json.loads(body)["writes"]["used"]) if status == 200 else None
        except (ValueError, KeyError, TypeError):
            return None

    # ---- Pages: APP_ORIGIN ------------------------------------------------------------------------------------
    def get_origin(self, account: str, token: str, project: str) -> str | None:
        out = _json(*self.call("GET", f"{CF}/accounts/{account}/pages/projects/{project}", token)[::2], "Cloudflare Pages")
        env = ((out.get("result") or {}).get("deployment_configs", {}).get("production", {}) or {}).get("env_vars") or {}
        return (env.get("APP_ORIGIN") or {}).get("value")

    def set_origin(self, account: str, token: str, project: str, value: str | None, deploy: Callable[[], None]) -> None:
        var = {"type": "plain_text", "value": value} if value else None
        status, _, body = self.call("PATCH", f"{CF}/accounts/{account}/pages/projects/{project}", token,
                                    {"deployment_configs": {"production": {"env_vars": {"APP_ORIGIN": var}}}})
        _json(status, body, "Cloudflare Pages")
        deploy()   # a Pages variable reaches the front door only with a new deployment

    # ---- Workers: secrets and the live flag -------------------------------------------------------------------
    def put_secret(self, account: str, token: str, worker: str, name: str, value: str) -> None:
        status, _, body = self.call("PUT", f"{CF}/accounts/{account}/workers/scripts/{worker}/secrets", token,
                                    {"name": name, "text": value, "type": "secret_text"})
        if status >= 300:
            raise MoveError(f"Cloudflare refused to set {name} on the Worker ({status}); set it by hand.")

    # ---- GitHub: variables and the dispatch check ------------------------------------------------------------
    def set_variable(self, repo: str, token: str, name: str, value: str) -> None:
        status, _, _ = self.call("PATCH", f"{GH}/repos/{repo}/actions/variables/{name}", token, {"name": name, "value": value})
        if status == 404:
            status, _, _ = self.call("POST", f"{GH}/repos/{repo}/actions/variables", token, {"name": name, "value": value})
        if status >= 300:
            raise MoveError(f"GitHub refused the variable {name} on {repo} ({status}).")

    def get_variable(self, repo: str, token: str, name: str) -> str | None:
        status, _, body = self.call("GET", f"{GH}/repos/{repo}/actions/variables/{name}", token)
        return json.loads(body)["value"] if status == 200 else None

    def prove_dispatch(self, base: str, bot_key: str, gh_token: str, wait: int = 180) -> None:
        """Press one Job on the target as the bot, then see GitHub start its workflow. Fails if none starts."""
        since = self.now() - timedelta(seconds=5)
        status, headers, _ = self.call("POST", f"{base}/login/bot", bot_key)
        cookie = (headers.get("set-cookie") or "").split(";")[0]
        if status != 200 or not cookie:
            raise MoveError(f"The bot could not sign in on the target ({status}). Is SP_BOT_KEY set there?")
        status, _, body = self.call("POST", f"{base}/api/job/press", None,
                                    {"kind": PROBE_KIND, "subject": PROBE_KIND, "rerun": True}, {"cookie": cookie})
        if status != 200:
            raise MoveError(f"The target would not press the {PROBE_KIND} Job ({status}: {body[:120].decode(errors='replace')}). "
                            "Check GITHUB_APP_ID, GITHUB_INSTALLATION_ID and GITHUB_APP_KEY (PKCS#8) there.")
        stamp = since.strftime("%Y-%m-%dT%H:%M:%SZ")
        url = f"{GH}/repos/{ENGINE_REPO}/actions/workflows/{PROBE_KIND}.yml/runs?event=workflow_dispatch&created=%3E%3D{stamp}"
        for _ in range(max(1, wait // 15)):
            status, _, body = self.call("GET", url, gh_token)
            if status == 200 and json.loads(body).get("total_count", 0) > 0:
                return
            self.sleep(15)
        raise MoveError(f"The target accepted the press but no {PROBE_KIND} run was dispatched within {wait} seconds. "
                        "Its GitHub App secrets are probably wrong.")


def deploy_frontdoor(env: dict[str, str]) -> None:
    """Redeploy the front door (a Pages variable only reaches it with a new deployment): the same command as frontdoor.yml."""
    out = subprocess.run(["pnpm", "wrangler", "pages", "deploy", "frontdoor", "--project-name", "stockpilotgn", "--branch", "main"],
                         env=env, capture_output=True, text=True, timeout=600)
    if out.returncode:
        raise MoveError("The front door deploy failed: " + (out.stderr or out.stdout)[-200:].strip())


def pkcs8(pem: str) -> str:
    """The bot's App key must be PKCS#8 (`BEGIN PRIVATE KEY`); the Worker cannot read an RSA (PKCS#1) key."""
    text = pem.strip()
    if not text.startswith("-----BEGIN PRIVATE KEY-----") or "-----END PRIVATE KEY-----" not in text:
        raise MoveError("BOT_APP_KEY is not a PKCS#8 key (it must start with -----BEGIN PRIVATE KEY-----). "
                        "Convert it with: openssl pkcs8 -topk8 -nocrypt -in key.pem")
    return text
