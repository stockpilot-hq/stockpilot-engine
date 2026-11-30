"""Workflow-triggers gate: every workflow except ci.yml and promote.yml starts only by workflow_dispatch, or by `schedule`
(GitHub Actions is the one scheduler, brief D15). No push, pull_request or other event may start one.

A workflow that runs on a `schedule` (or a reusable workflow it calls) never reads production: no `curl`/`wget`, no call to the
smoke, status, check or deploy-decision tools, and no `/api/status` or `/api/checks` route (the Cloudflare read budget).
Jobs that write through the ingest door are not reads and pass.

Every workflow is classified: a scheduled Job has at least one valid cron (and the news cadence is pinned), a manual one is
named, and a reusable workflow never asks for more permission than its caller grants (GitHub then refuses the whole run).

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


# Jobs that run on a schedule: each needs at least one valid cron.
SCHEDULED = {
    "calendar.yml", "dividends.yml", "facts.yml", "forecast.yml", "fundholdings.yml", "funds.yml", "history.yml", "lists.yml",
    "market.yml", "mechanical.yml", "news.yml", "record.yml", "screen.yml", "universe.yml", "usprices.yml",
}
# Started by hand or by another workflow, never by a timer. analyse, bench, fundcall and postmortem need a model (v3.2, #251);
# archive goes with `dataset_rows` (v3.1c); backup is started by the private repo's nightly step; the rest are tools.
MANUAL = {
    "analyse.yml", "bench.yml", "fundcall.yml", "postmortem.yml", "archive.yml", "backup.yml", "deploy-account2.yml",
    "frontdoor.yml", "fundhouseprobe.yml", "move.yml", "release-pause.yml", "retry.yml",
}
# News: every 15 minutes 03:30 to 10:00 UTC on weekdays, hourly at every other time. The gate also replays a week of minutes
# against these, so a changed expression cannot drift from the spec unseen.
NEWS_CRONS = (
    "30,45 3 * * 1-5",
    "*/15 4-9 * * 1-5",
    "0 10 * * 1-5",
    "0 0-3 * * 1-5",
    "0 11-23 * * 1-5",
    "0 * * * 0,6",
)
_RANGES = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))


def _field_values(field, lo, hi):
    """The set a cron field names, or None when it is not valid."""
    out = set()
    for part in field.split(","):
        base, _, step = part.partition("/")
        if step and not (step.isdigit() and int(step) > 0):
            return None
        if base == "*":
            a, b = lo, hi
        elif re.fullmatch(r"\d+", base):
            a = b = int(base)
            if step:
                b = hi
        elif re.fullmatch(r"\d+-\d+", base):
            a, b = map(int, base.split("-"))
        else:
            return None
        if not (lo <= a <= b <= hi):
            return None
        out.update(range(a, b + 1, int(step) if step else 1))
    return out


def parse_cron(expr):
    """Five fields -> list of value sets (minute, hour, day, month, weekday), or None when invalid."""
    fields = str(expr).split()
    if len(fields) != 5:
        return None
    sets = [_field_values(f, lo, hi) for f, (lo, hi) in zip(fields, _RANGES)]
    return None if any(s is None for s in sets) else sets


def cron_fires(expr, moment):
    """Does `expr` (UTC) fire at this minute? Weekday 0 or 7 is Sunday, as in GitHub's cron."""
    sets = parse_cron(expr)
    if sets is None:
        return False
    minute, hour, day, month, weekday = sets
    dow = (moment.weekday() + 1) % 7  # Monday 0 -> 1 ... Sunday 6 -> 0
    dow_ok = dow in weekday or (dow == 0 and 7 in weekday)
    return moment.minute in minute and moment.hour in hour and moment.month in month and moment.day in day and dow_ok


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
    crons = _crons(doc)
    if name in SCHEDULED:
        if not crons:
            return [f"{name}: a scheduled Job with no schedule"]
        bad = [c for c in crons if parse_cron(c) is None]
        out = [f"{name}: invalid cron {c!r}" for c in bad]
        if name == "news.yml" and not bad and sorted(crons) != sorted(NEWS_CRONS):
            out.append(f"{name}: news cadence drifted; it must be exactly {list(NEWS_CRONS)} (every 15 minutes 03:30-10:00 UTC on weekdays, hourly otherwise)")
        return out
    if name in MANUAL or name in EXEMPT or name in REUSABLE:
        return [f"{name}: a manual workflow has a schedule; move it to SCHEDULED in tools/gates/workflow_triggers.py"] if crons and name in MANUAL else []
    return [f"{name}: not classified; add it to SCHEDULED or MANUAL in tools/gates/workflow_triggers.py"]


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
