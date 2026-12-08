"""Workflow-triggers gate: every workflow except ci.yml starts only by workflow_dispatch (measure.yml, #415, is held tighter: see _measure_problems; v3.2, #297: Jobs start by hand only until launch, so
no workflow carries a `schedule`, except morning.yml, v3.3 #384: the 07:40 IST run of Today's Jobs, one schedule plus workflow_dispatch, `contents: write` only, main only,
and, since #549, news.yml (v4.1 #446, the 15-minute news refresh) and quotes.yml (v4.1 #449, the live prices) carry no schedule at all: the Worker's cron dispatches them in market hours; each is workflow_dispatch only, `contents: write` only, holds the shared `model-writes` lock, writes overlays through the signed door and never calls run.yml; quotes needs no model token). No other push, pull_request or other event may start one.

A workflow that ever runs on a `schedule` (or a reusable workflow it calls) never reads production: no `curl`/`wget`, no call to
the smoke, status or check tools, and no `/api/status` or `/api/checks` route (the Cloudflare read budget).
Jobs that write through the ingest door are not reads and pass.

Every workflow is classified (a Job or tool is named in MANUAL, none has a cron), and a reusable workflow never asks for more
permission than its caller grants (GitHub then refuses the whole run).

Every workflow that publishes to the `model` release (runs the Job platform other than as a fetch leg, the plan or the release setup) holds
the one concurrency group `model-writes` with `cancel-in-progress: false`; a caller of such a workflow (deploy.yml) never holds it itself (deadlock).

A step that pipes `stockpilot.platform` into another command runs under `shell: bash` (or `set -o pipefail`), so a failed Job fails the run.

A job that uses the `models` environment (the Claude token) must be guarded to main, and ci.yml may not use it at all.
"""
from pathlib import Path

import re

import yaml

EXEMPT = {"ci.yml"}
MORNING = {"morning.yml"}  # v3.3 #384: the one timer, 07:40 IST: runs the Jobs Today needs and sends their payloads through the ingest door; owner-approved
MORNING_CRON = "10 2 * * *"  # 07:40 IST
REUSABLE = {"_job.yml"}  # a reusable workflow starts nothing by itself (none exists now)
NEWS = {"news.yml"}  # v4.1 #446: the news refresh, every 15 minutes in market hours; dispatched by the Worker cron since #549 (api/src/cron.ts), no GitHub schedule
QUOTES = {"quotes.yml"}  # v4.1 #449: the live prices, every 15 minutes in market hours, five minutes after the news refresh; dispatched by the Worker cron since #549
MAIN_GUARD = "refs/heads/main"
MODEL_LOCK = {"group": "model-writes", "cancel-in-progress": False}  # ADR 0021: the one lock for every workflow that writes the `model` release
NOT_WRITING = ("--leg", "--plan", "--ensure-releases")  # a platform command with one of these never writes the model release
CLOUDFLARE = re.compile(r"secrets\.(CF_|D1_|INGEST_HMAC_KEY|SP_)|vars\.APP_URL|workers\.dev|CLOUDFLARE|wrangler")
PRODUCTION_READ = re.compile(
    r"\b(curl|wget)\b|/api/(status|checks|health|admin)\b|tools/check-status"
)


# Started by hand or by a button, never by a timer: run.yml starts every Job (ADR 0026 B2); deploy.yml is a tool.
MANUAL = {"run.yml", "deploy.yml", "measure.yml", "weekly.yml", "results.yml"}  # weekly and results (#518) are dispatched by the Worker cron, never by a GitHub schedule
MEASURE = {"measure.yml"}  # #415: the one production measurement; by hand, reads production once, holds only the two account2 secrets
MEASURE_SECRETS = {"SP_BOT_KEY", "CLOUDFLARE_API_TOKEN"}
DEPLOY = {"deploy.yml"}  # #400: also starts when ci finishes on main (workflow_run), the only event besides dispatch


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
    if name in MANUAL or name in EXEMPT or name in REUSABLE or name in MORNING or name in NEWS or name in QUOTES:
        return [f"{name}: a manual workflow has a schedule; Jobs start by hand only (#297), delete its `schedule`"] if _crons(doc) and (name in MANUAL or name in NEWS or name in QUOTES) else []
    return [f"{name}: not classified; add it to MANUAL in tools/gates/workflow_triggers.py"]


def _triggers(doc):
    on = doc.get("on", doc.get(True))  # PyYAML reads the key `on` as True
    if isinstance(on, str):
        return {on}
    if isinstance(on, list):
        return set(on)
    return set(on or {})


MORNING_FORBIDDEN = re.compile(r"secrets\.(CF_|D1_|SP_)|workers\.dev|CLOUDFLARE|wrangler")


def _timer_problems(name, doc, text, cron, when):
    out = []
    if _crons(doc) != [cron]:
        out.append(f"{name}: the one schedule must be exactly `{cron}` ({when})")
    if doc.get("permissions") != {"contents": "write"}:
        out.append(f"{name}: top-level `permissions:` must be exactly `contents: write`")
    hit = MORNING_FORBIDDEN.search(text)
    if hit:
        out.append(f"{name}: names a Cloudflare secret or address ({hit.group(0)!r}); a timed run writes only through the signed ingest door")
    return out


def _morning_problems(name, doc, text):
    return _timer_problems(name, doc, text, MORNING_CRON, "07:40 IST")


def _refresh_problems(name, doc, text, what):
    """A 15-minute refresh in market hours, started by the Worker's cron (#549): no GitHub schedule, `contents: write` only, no Cloudflare name, no other workflow's stages (its lock is checked with every writer's)."""
    out = []
    if _crons(doc):
        out.append(f"{name}: has a `schedule`; the Worker's cron dispatches it (api/src/cron.ts), GitHub's own schedule hardly fires (#549)")
    if doc.get("permissions") != {"contents": "write"}:
        out.append(f"{name}: top-level `permissions:` must be exactly `contents: write`")
    hit = MORNING_FORBIDDEN.search(text)
    if hit:
        out.append(f"{name}: names a Cloudflare secret or address ({hit.group(0)!r}); a refresh writes only through the signed ingest door")
    if _calls(doc):
        out.append(f"{name}: calls {sorted(_calls(doc))}; {what} does not use another workflow's stages (run.yml)")
    return out


def _news_problems(name, doc, text):
    return _refresh_problems(name, doc, text, "the news refresh")


def _quotes_problems(name, doc, text):
    out = _refresh_problems(name, doc, text, "the live prices run")
    if any("models" in str(_env_name(job)) for job in (doc.get("jobs") or {}).values() if isinstance(job, dict)):
        out.append(f"{name}: uses the models environment; the live prices need no model token")
    return out


def _deploy_problems(name, doc):
    on = doc.get("on", doc.get(True))
    run = (on.get("workflow_run") if isinstance(on, dict) else None) or {}
    out = []
    if run.get("workflows") != ["ci"] or run.get("branches") != ["main"]:
        out.append(f"{name}: workflow_run must be exactly `workflows: [ci]` on `branches: [main]`; a pull request never deploys")
    if "workflow_run.conclusion == 'success'" not in str((doc.get("jobs") or {}).get("deploy", {}).get("if", "")):
        out.append(f"{name}: the deploy job must run only when ci concluded `success`")
    if _calls(doc):
        out.append(f"{name}: calls {sorted(_calls(doc))}; a merge deploys the Worker and runs no Job or publish (#512)")
    return out


def _measure_problems(name, doc, text):
    """measure.yml reads production on purpose, so it is held tight: no timer, `contents: read`, account2 only, main only, two secrets."""
    out = []
    if doc.get("permissions") != {"contents": "read"}:
        out.append(f"{name}: top-level `permissions:` must be exactly `contents: read`")
    for secret in sorted(set(re.findall(r"secrets\.(\w+)", text)) - MEASURE_SECRETS):
        out.append(f"{name}: uses secret {secret}; the measurement holds only {', '.join(sorted(MEASURE_SECRETS))}")
    for job_id, job in (doc.get("jobs") or {}).items():
        if _env_name(job) != "account2":
            out.append(f"{name}: job {job_id} must hold the `account2` environment, the one that holds the site's keys")
        if MAIN_GUARD not in str(job.get("if", "")):
            out.append(f"{name}: job {job_id} must be limited to main with an `if`")
        if "uses" in job:
            out.append(f"{name}: job {job_id} calls another workflow; the measurement calls none")
    return out


def _writes_model_release(doc):
    """True when a step runs the Job platform in a form that publishes to the `model` release (anything but a fetch leg, the plan or the release setup)."""
    for job in (doc.get("jobs") or {}).values():
        for step in (job.get("steps") or []) if isinstance(job, dict) else []:
            for line in str(step.get("run", "")).splitlines():
                if "stockpilot.platform" in line and not any(flag in line for flag in NOT_WRITING):
                    return True
    return False


def _lock_problems(name, doc, docs):
    """Two runs that write the `model` release at once delete each other's assets (HTTP 404, 7 Dec), so every writer waits in one group, never cancelling."""
    out = []
    if _writes_model_release(doc) and doc.get("concurrency") != MODEL_LOCK:
        out.append(f"{name}: writes the model release, so `concurrency:` must be exactly group `model-writes` with `cancel-in-progress: false` (one lock for every writer; a cancel would kill a run mid-publish)")
    return out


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


_PIPE = re.compile(r"(?<![|\\])\|(?!\|)")


def _pipefail_problems(name, doc):
    """A step that pipes the platform runner into another command needs `shell: bash` (adds `-o pipefail`) or `set -o pipefail`.
    GitHub's default `bash -e {0}` has none, so `| tee` hides a failed Job behind exit 0 (a green run over red Jobs, 7 Dec)."""
    out = []
    for job_id, job in (doc.get("jobs") or {}).items():
        for step in (job.get("steps") or []) if isinstance(job, dict) else []:
            run = str(step.get("run", ""))
            piped = any("stockpilot.platform" in ln and _PIPE.search(ln.split("stockpilot.platform", 1)[1]) for ln in run.splitlines())
            if piped and step.get("shell") != "bash" and "pipefail" not in run:
                out.append(f"{name}: job {job_id} pipes stockpilot.platform without pipefail; add `shell: bash` to the step so a failed Job fails the run")
    return out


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
        elif name in MORNING:
            ok = got == {"schedule", "workflow_dispatch"}
            allowed = "schedule and workflow_dispatch"
            problems.extend(_morning_problems(name, doc, text))
        elif name in NEWS:
            ok = got == {"workflow_dispatch"}
            allowed = "workflow_dispatch"
            problems.extend(_news_problems(name, doc, text))
        elif name in QUOTES:
            ok = got == {"workflow_dispatch"}
            allowed = "workflow_dispatch"
            problems.extend(_quotes_problems(name, doc, text))
        elif name in DEPLOY:
            ok = got == {"workflow_run", "workflow_dispatch"}
            allowed = "workflow_run (ci on main) and workflow_dispatch"
            problems.extend(_deploy_problems(name, doc))
        else:
            ok = got == {"workflow_dispatch"}
            allowed = "workflow_dispatch"
            if name in MEASURE:
                problems.extend(_measure_problems(name, doc, text))
        problems.extend(_lock_problems(name, doc, docs))
        problems.extend(_schedule_problems(name, doc))
        problems.extend(_pipefail_problems(name, doc))
        problems.extend(_permission_problems(name, doc, docs))
        if name not in EXEMPT and not ok:
            problems.append(f"{name}: triggers {sorted(got)}; only {allowed} is allowed")
        for job_id, job in (doc.get("jobs") or {}).items():
            if "models" not in str(_env_name(job)):  # a literal, or the registry's choice computed by the plan job
                continue
            if name in EXEMPT:
                problems.append(f"{name}: job {job_id} uses the models environment")
            elif MAIN_GUARD not in str(job.get("if", "")):
                problems.append(f"{name}: job {job_id} uses the models environment without an `if` limiting it to main")
    return problems


def check_dir(directory):
    files = {p.name: p.read_text() for p in sorted(Path(directory).glob("*.y*ml"))}
    return check(files)
