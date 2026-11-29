"""Workflow-triggers gate: every workflow except ci.yml and promote.yml starts only by workflow_dispatch, or by `schedule`
(GitHub Actions is the one scheduler, brief D15). No push, pull_request or other event may start one.

A workflow that runs on a `schedule` (or a reusable workflow it calls) never reads production: no `curl`/`wget`, no call to the
smoke, status, check or deploy-decision tools, and no `/api/status` or `/api/checks` route (the Cloudflare read budget).
Jobs that write through the ingest door are not reads and pass.

A job that uses the `models` environment (the Claude token) must be guarded to main, and ci.yml may not use it at all.
"""
from pathlib import Path

import re

import yaml

EXEMPT = {"ci.yml", "promote.yml", "verify.yml"}  # verify.yml follows promote (workflow_run, main only)
REUSABLE = {"_job.yml"}  # called by the dispatch-only workflows; starts nothing by itself
MAIN_GUARD = "refs/heads/main"
PRODUCTION_READ = re.compile(
    r"\b(curl|wget)\b|migrate/(promote|deploy-decision)\.ts|/api/(status|checks|health|admin)\b|tools/check-status"
)


def _triggers(doc):
    on = doc.get("on", doc.get(True))  # PyYAML reads the key `on` as True
    if isinstance(on, str):
        return {on}
    if isinstance(on, list):
        return set(on)
    return set(on or {})


def _env_name(job):
    env = job.get("environment")
    return env.get("name") if isinstance(env, dict) else env


def _calls(doc):
    return {j["uses"].rsplit("/", 1)[-1] for j in (doc.get("jobs") or {}).values() if isinstance(j, dict) and "uses" in j}


def _production_reads(doc):
    """Text of the steps and env of a workflow's jobs that reads production, or None."""
    for job in (doc.get("jobs") or {}).values():
        if not isinstance(job, dict):
            continue
        for step in job.get("steps") or []:
            m = PRODUCTION_READ.search(str(step.get("run", "")))
            if m:
                return m.group(0)
    return None


def check(files):
    """`files` maps a workflow file name to its YAML text. Returns a list of problems."""
    problems = []
    docs = {name: yaml.safe_load(text) or {} for name, text in files.items()}
    for name, doc in sorted(docs.items()):
        if "schedule" not in _triggers(doc):
            continue
        for target in [name, *sorted(_calls(doc))]:
            hit = _production_reads(docs[target]) if target in docs else None
            if hit:
                problems.append(f"{name}: runs on a schedule and reads production ({hit!r} in {target})")
    for name, text in sorted(files.items()):
        doc = docs[name]
        got = _triggers(doc)
        if name in REUSABLE:
            ok = got == {"workflow_call"}
            allowed = "workflow_call"
        else:
            ok = "workflow_dispatch" in got and got <= {"workflow_dispatch", "schedule"}
            allowed = "workflow_dispatch, optionally with schedule"
        if name not in EXEMPT and not ok:
            problems.append(f"{name}: triggers {sorted(got)}; only {allowed} is allowed")
        for job_id, job in (doc.get("jobs") or {}).items():
            if _env_name(job) != "models":
                continue
            if name in EXEMPT:
                problems.append(f"{name}: job {job_id} uses the models environment")
            elif MAIN_GUARD not in str(job.get("if", "")):
                problems.append(f"{name}: job {job_id} uses the models environment without an `if` limiting it to main")
    return problems


def check_dir(directory):
    files = {p.name: p.read_text() for p in sorted(Path(directory).glob("*.y*ml"))}
    return check(files)
