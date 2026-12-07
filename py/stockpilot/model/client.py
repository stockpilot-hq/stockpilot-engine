"""The one model client: the Claude Code CLI with the setup token, no tools, asked through the Worker's gate.

Every ask goes to `/api/model/claim` first. The Worker answers from its cache (same brief, model and
day: free), or hands out one slot. Only then does the CLI run, and its answer is stored so a repeat costs nothing. Public model Jobs see public data
only; nothing here reads holdings, tax or feedback.
"""
import hashlib
import os
import subprocess
import threading
from collections.abc import Callable
from dataclasses import dataclass

from stockpilot.runtime.client import JobClient

from . import fake
from .kinds import model_for

TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN"


_calls = 0
_calls_lock = threading.Lock()


def calls_made() -> int:
    """The model calls this process has made (a cached answer is no call): the run summary prints it."""
    return _calls


def _count_call() -> None:
    global _calls
    with _calls_lock:
        _calls += 1


class NoModelToken(RuntimeError):
    """No setup token in the environment (the protected `models` environment holds it)."""


@dataclass(frozen=True)
class Answer:
    text: str
    cached: bool
    model: str


Runner = Callable[[str, str], str]


def brief_hash(brief: str) -> str:
    return hashlib.sha256(brief.encode()).hexdigest()


def claude_command(model: str) -> list[str]:
    """No tools, one turn, plain text out: the model only judges what is in the brief."""
    return ["claude", "-p", "--model", model, "--output-format", "text", "--tools", "", "--max-turns", "1"]


def run_claude(brief: str, model: str, *, timeout: int = 300, run=subprocess.run, env: dict | None = None) -> str:
    env = dict(os.environ if env is None else env)
    _count_call()
    if env.get(fake.ENV):
        return fake.answer(brief)
    if not env.get(TOKEN_ENV):
        raise NoModelToken(f"{TOKEN_ENV} is not set")
    done = run(claude_command(model), input=brief, capture_output=True, text=True, timeout=timeout, env=env, check=False)
    if done.returncode != 0:
        raise RuntimeError(f"the model call failed ({done.returncode}): {done.stderr.strip()[:300]}")
    text = done.stdout.strip()
    if not text:
        raise RuntimeError("the model answered with nothing")
    return text


def gated_asker(kind: str) -> Callable[[str], str]:
    """`ask(brief) -> text` for a Job of this kind: the model through the Worker's gate (answer cache by brief and day). Where there is no
    Worker to ask (a local run with no address) it raises NoModelToken, and the Job asks nothing."""
    from stockpilot.io import Door

    if not (os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY")):
        raise NoModelToken("no Worker to ask through")
    client = JobClient(Door.from_env())
    return lambda brief: ask(kind, brief, client=client).text


def ask(kind: str, brief: str, *, client: JobClient, model: str | None = None, runner: Runner | None = None) -> Answer:
    model = model or model_for(kind)
    digest = brief_hash(brief)
    status, claim = client.post("/api/model/claim", {"kind": kind, "model": model, "brief_hash": digest})
    if status >= 300:
        raise RuntimeError(f"the model gate answered {status}: {claim.get('error', '')}")
    if claim.get("cached"):
        return Answer(claim["answer"], True, model)
    text = (runner or run_claude)(brief, model)
    client.post("/api/model/answer", {"kind": kind, "model": model, "brief_hash": digest, "answer": text})
    return Answer(text, False, model)
