"""Which morning Jobs a merge touches (spec #426, #452). deploy.yml reruns only these, not the whole morning group.

A Job is touched when a file under its folder (`py/stockpilot/jobs/<name>/`, or `<name>.py`) changed, or its line in config/jobs.json
is new or different. Python outside the Jobs (the platform, the contract, the lockfile) is shared, so it touches every morning Job.
Tests, docs and the site touch none. Only the standard library is used: the deploy job has no Python environment.

Usage: git diff --name-only HEAD^ HEAD | python3 tools/touched_jobs.py --before <old jobs.json> [--after config/jobs.json]
Prints the Jobs as a comma list in registry order (empty when none)."""
import argparse
import json
import sys

JOBS = "py/stockpilot/jobs/"
GROUP = "morning"


def _job_of(path: str) -> str | None:
    if not path.startswith(JOBS):
        return None
    head = path[len(JOBS):].split("/")[0]
    return head[:-3] if head.endswith(".py") else head


def touched(changed: list[str], before: dict, after: dict) -> list[str]:
    morning = [n for n, e in after.items() if e["group"] == GROUP]
    hit: set[str] = set()
    for path in changed:
        if path.startswith("py/tests/"):
            continue
        if (job := _job_of(path)) is not None and path != JOBS + "__init__.py":
            hit.add(job)
        elif path.startswith("py/"):
            hit.update(morning)
    if "config/jobs.json" in changed:
        hit.update(n for n in after if after[n] != before.get(n))
    return [n for n in morning if n in hit]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--before", required=True, help="config/jobs.json as it was before the merge")
    ap.add_argument("--after", default="config/jobs.json")
    a = ap.parse_args(argv)
    with open(a.before) as f:
        before = json.load(f)
    with open(a.after) as f:
        after = json.load(f)
    changed = [line.strip() for line in sys.stdin if line.strip()]
    print(",".join(touched(changed, before, after)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
