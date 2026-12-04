"""Workflow-triggers gate: every workflow except ci.yml starts only by workflow_dispatch (v3.2, #297: Jobs start by hand only until launch, so
no workflow carries a `schedule`, except feeds.yml, v3.3 #327: one daily schedule plus workflow_dispatch, `contents: write` only, no Cloudflare, and morning.yml, v3.3 #384: the 07:40 IST run of Today's Jobs, one schedule plus workflow_dispatch, `contents: write` only, main only). The one exception to "dispatch only" is fullstack.yml (v3.2 #298): a push to a named
integration branch plus workflow_dispatch, with explicit `permissions` and no Cloudflare secret or address. The other is rebuild.yml
(v3.2 #312): a push to `main` limited to the paths `ops/rebuild/**`, plus workflow_dispatch, with explicit `permissions`. No other push, pull_request or other event may start one.

A workflow that ever runs on a `schedule` (or a reusable workflow it calls) never reads production: no `curl`/`wget`, no call to
the smoke, status or check tools, and no `/api/status` or `/api/checks` route (the Cloudflare read budget).
Jobs that write through the ingest door are not reads and pass.

Every workflow is classified (a Job or tool is named in MANUAL, none has a cron), and a reusable workflow never asks for more
permission than its caller grants (GitHub then refuses the whole run).

A job that uses the `models` environment (the Claude token) must be guarded to main, and ci.yml may not use it at all.
"""
from pathlib import Path

import re

import yaml

EXEMPT = {"ci.yml"}
FULLSTACK = {"fullstack.yml"}  # v3.2 #298: a push to the named integration branch, or by hand; no Cloudflare, explicit permissions
REBUILD = {"rebuild.yml"}  # v3.2 #312: runs every Job once in production; started by merging a change under ops/rebuild/, or by hand
SCHEDULED = {"feeds.yml"}  # v3.3 #327: the one timer, a daily save of the NSE FII/DII flows to a release asset; no Cloudflare, no production read
MORNING = {"morning.yml"}  # v3.3 #384: the second timer, 07:40 IST: runs the Jobs Today needs and sends their payloads through the ingest door; owner-approved
MORNING_CRON = "10 2 * * *"  # 07:40 IST
MEASURE = {"measure.yml"} # v3.3 #330: calls the preview Worker (vars.PREVIEW_URL) by hand to measure the payload cache; never production, never a secret
REUSABLE = {"_job.yml"}  # called by the dispatch-only workflows; starts nothing by itself
MAIN_GUARD = "refs/heads/main"
CLOUDFLARE = re.compile(r"secrets\.(CF_|D1_|INGEST_HMAC_KEY|SP_)|vars\.APP_URL|workers\.dev|CLOUDFLARE|wrangler")
PRODUCTION_READ = re.compile(
    r"\b(curl|wget)\b|/api/(status|checks|health|admin)\b|tools/check-status"
)


# Started by hand or by another workflow, never by a timer. Every Job (calendar ... usprices) is started by hand until launch
# (v3.2, #297); analyse, bench, fundcall and postmortem need a model (v3.2, #251); the rest are tools.
MANUAL = {
    "calendar.yml", "dividends.yml", "facts.yml", "forecast.yml", "fundholdings.yml", "funds.yml", "history.yml", "lists.yml",
    "market.yml", "mechanical.yml", "news.yml", "record.yml", "screen.yml", "usprices.yml",
    "analyse.yml", "bench.yml", "fundcall.yml", "postmortem.yml", "fundhouseprobe.yml", "run.yml", "deploy.yml", "documents.yml",
    "fixtures.yml",
}


def _crons(doc):
    on = doc.get("on", doc.get(True))
    sched = on.get("schedule") if isinstance(on, dict) else None
    return [str(e.get("cron", "")) for e in sched or [] if isinstance(e, dict)]


_LEVELS = {"none": 0, "read": 1, "write": 2}


def _permission_problems(name, doc, docs):
    """A job in a called workflow may not ask for more than the caller's top-level `permissions` give."""
    out = []
    granted = doc.get("permissions")
    for job in (doc.get("jobs") or {}).values():
        target = job.get("uses", "").rsplit("/", 1)[-1] if isinstance(job, dict) else ""
        if target not in docs:
            continue
        for job_id, inner in (docs[target].get("jobs") or {}).items():
            wanted = inner.get("permissions") if isinstance(inner, dict) else None
            if not isinstance(wanted, dict):
                continue
            have = granted if isinstance(granted, dict) else {}
            for scope, level in wanted.items():
                if _LEVELS.get(str(level), 0) > _LEVELS.get(str(have.get(scope, "none")), 0):
                    out.append(f"{name}: calls {target} whose job {job_id} asks `{scope}: {level}` but the caller grants less; GitHub refuses the run (add it to the caller's `permissions`)")
    return out


def _schedule_problems(name, doc):
    if name in MANUAL or name in EXEMPT or name in REUSABLE or name in FULLSTACK or name in REBUILD or name in SCHEDULED or name in MORNING or name in MEASURE:
        return [f"{name}: a manual workflow has a schedule; Jobs start by hand only (#297), delete its `schedule`"] if _crons(doc) and name in MANUAL else []
    return [f"{name}: not classified; add it to MANUAL in tools/gates/workflow_triggers.py"]


def _triggers(doc):
    on = doc.get("on", doc.get(True))  # PyYAML reads the key `on` as True
    if isinstance(on, str):
        return {on}
    if isinstance(on, list):
        return set(on)
    return set(on or {})


def _fullstack_problems(name, doc, text):
    out = []
    on = doc.get("on", doc.get(True)) or {}
    push = on.get("push") if isinstance(on, dict) else None
    branches = (push or {}).get("branches") if isinstance(push, dict) else None
    if not branches or any("*" in str(b) for b in branches):
        out.append(f"{name}: `push` must name the integration branch(es) without a wildcard")
    if not isinstance(doc.get("permissions"), dict):
        out.append(f"{name}: declare top-level `permissions:` (the default workflow token is read-only)")
    hit = CLOUDFLARE.search(text)
    if hit:
        out.append(f"{name}: uses Cloudflare or the production app ({hit.group(0)!r}); the full-stack run makes no Cloudflare call")
    return out


def _rebuild_problems(name, doc):
    out = []
    on = doc.get("on", doc.get(True)) or {}
    push = on.get("push") if isinstance(on, dict) else None
    push = push if isinstance(push, dict) else {}
    if push.get("branches") != ["main"] or push.get("paths") != ["ops/rebuild/**"]:
        out.append(f"{name}: `push` must be limited to `branches: [main]` and `paths: [ops/rebuild/**]`")
    if not isinstance(doc.get("permissions"), dict):
        out.append(f"{name}: declare top-level `permissions:` (the default workflow token is read-only)")
    return out


def _scheduled_problems(name, doc, text):
    out = []
    if doc.get("permissions") != {"contents": "write"}:
        out.append(f"{name}: top-level `permissions:` must be exactly `contents: write`")
    hit = CLOUDFLARE.search(text)
    if hit:
        out.append(f"{name}: uses Cloudflare or the production app ({hit.group(0)!r}); the feeds Job makes no Cloudflare call")
    return out


MORNING_FORBIDDEN = re.compile(r"secrets\.(CF_|D1_|SP_)|workers\.dev|CLOUDFLARE|wrangler")


def _morning_problems(name, doc, text):
    out = []
    if _crons(doc) != [MORNING_CRON]:
        out.append(f"{name}: the one schedule must be exactly `{MORNING_CRON}` (07:40 IST)")
    if doc.get("permissions") != {"contents": "write"}:
        out.append(f"{name}: top-level `permissions:` must be exactly `contents: write`")
    hit = MORNING_FORBIDDEN.search(text)
    if hit:
        out.append(f"{name}: names a Cloudflare secret or address ({hit.group(0)!r}); the morning run writes only through the signed ingest door")
    return out


MEASURE_FORBIDDEN = re.compile(r"APP_URL|INGEST_HMAC_KEY|secrets\.(CF_|D1_|SP_)|CLOUDFLARE|wrangler")


def _measure_problems(name, text):
    hit = MEASURE_FORBIDDEN.search(text)
    return [f"{name}: names {hit.group(0)!r}; a measure workflow may name PREVIEW_URL only, never the production address, the ingest key or a Cloudflare secret"] if hit else []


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
        elif name in FULLSTACK:
            ok = got == {"push", "workflow_dispatch"}
            allowed = "push (named branches) and workflow_dispatch"
            problems.extend(_fullstack_problems(name, doc, text))
        elif name in SCHEDULED:
            ok = got == {"schedule", "workflow_dispatch"}
            allowed = "schedule and workflow_dispatch"
            problems.extend(_scheduled_problems(name, doc, text))
        elif name in MORNING:
            ok = got == {"schedule", "workflow_dispatch"}
            allowed = "schedule and workflow_dispatch"
            problems.extend(_morning_problems(name, doc, text))
        elif name in REBUILD:
            ok = got == {"push", "workflow_dispatch"}
            allowed = "push (main, ops/rebuild/** only) and workflow_dispatch"
            problems.extend(_rebuild_problems(name, doc))
        else:
            ok = got == {"workflow_dispatch"}
            allowed = "workflow_dispatch"
            if name in MEASURE:
                problems.extend(_measure_problems(name, text))
        problems.extend(_schedule_problems(name, doc))
        problems.extend(_permission_problems(name, doc, docs))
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
