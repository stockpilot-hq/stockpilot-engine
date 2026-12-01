"""The full-stack run (v3.2 #298): every Job, in dependency order, against the local app on its own database.

`python -m stockpilot.fullstack jobs`    runs the Jobs and writes `results.json` (one entry per Job: ok, rows written, seconds).
`python -m stockpilot.fullstack report`  turns results, test counts and screen timings into the text that goes to the job
                                         summary and the PR comment.
A failing Job never stops the run: the next Job runs and the summary names the failure. Output is public (an Action log and a
PR comment), so it holds counts and one short log line per failure, never item names. The fake model is chosen by the caller
through STOCKPILOT_FAKE_MODEL (model/fake.py); the real one runs only on `main`."""
import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path

# About ten liquid stocks for the model Jobs' sample.
SAMPLE = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "ITC", "SBIN", "LT", "BHARTIARTL", "HINDUNILVR"]
DETAIL_MAX = 200


@dataclass(frozen=True)
class Step:
    kind: str
    subject: str = "all"
    timeout_minutes: int = 15
    env: dict = field(default_factory=dict)


@dataclass(frozen=True)
class Result:
    kind: str
    subject: str
    ok: bool
    rows: int | None
    seconds: float
    detail: str


def plan(fund_id: str | None, symbols: list[str] | None = None, only: list[str] | None = None) -> list[Step]:
    """Dependency order: the lists first, prices, then what reads them (facts, the forecast file, the screen), then the
    datasets built on those, news, and the model Jobs last. `bench` is left out: it is a 90-minute benchmark, not a data Job.
    `only` keeps just those kinds, in plan order (the production rebuild runs the Jobs `_job.yml` cannot in jobs of its own)."""
    steps = [
        Step("universe", "universe"),
        Step("calendar", "calendar"),
        Step("history", "history", 45),
        Step("facts", "facts", 30, {"FACTS_BUDGET_MINUTES": "15"}),
        Step("mechanical", "all", 60),
        Step("screen", "all", 30),
        Step("forecast", "all", 20),
        Step("lists", "all", 10),
        Step("market", "all", 15),
        Step("record", "all"),
        Step("funds", "all", 60),
        Step("fundholdings", "all", 60),
        Step("usprices", "all"),
        Step("dividends", "all"),
        Step("news", "all", 14),
    ]
    steps += [Step("analyse", s, 10) for s in (SAMPLE if symbols is None else symbols)]
    if fund_id:
        steps.append(Step("fundcall", fund_id, 10))
    steps.append(Step("postmortem", "all", 10))
    return [s for s in steps if only is None or s.kind in only]


def _lines(log: str):
    for raw in log.splitlines():
        try:
            row = json.loads(raw)
        except ValueError:
            continue
        if isinstance(row, dict):
            yield row


def rows_written(log: str) -> int | None:
    """The count in the Job's last `rows written: N` progress line, or None when it never got that far."""
    found = None
    for row in _lines(log):
        text = str(row.get("text", ""))
        if text.startswith("rows written: "):
            found = int(text.split(": ", 1)[1])
    return found


def last_detail(log: str) -> str:
    """One short line saying how the run ended: its last failing line, else its last line."""
    fail = last = ""
    for row in _lines(log):
        last = str(row.get("text", ""))
        if row.get("state") == "fail":
            fail = last
    return " ".join((fail or last).split())[:DETAIL_MAX]


def run_steps(steps: list[Step], run: Callable[[Step], tuple[bool, str, float]]) -> list[Result]:
    results = []
    for step in steps:
        ok, log, seconds = run(step)
        results.append(Result(step.kind, step.subject, ok, rows_written(log) if ok else None, seconds,
                              "" if ok else last_detail(log)))
    return results


def count_tests(report: dict) -> dict:
    """Passed, failed and the names of the failures from a vitest `--reporter=json` file."""
    out = {"passed": 0, "failed": 0, "failures": []}
    for file in report.get("testResults", []):
        for t in file.get("assertionResults", []):
            if t.get("status") == "passed":
                out["passed"] += 1
            elif t.get("status") == "failed":
                out["failed"] += 1
                out["failures"].append(t.get("fullName") or t.get("title", "?"))
    return out


def render_summary(results: list[Result], tests: dict, timings: list[dict], fake_model: bool, sha: str) -> str:
    rows_total = sum(r.rows or 0 for r in results)
    out = [f"## Full-stack run at {sha[:7]}", "",
           f"Model Jobs used the {'fake model (fixed answers, no Claude)' if fake_model else 'real model on a sample of about 10 stocks'}. "
           "Owner tables are made-up seed data. No Cloudflare call was made.", "",
           "### Jobs, in order", "", "| Job | Subject | Result | Rows written | Seconds | Note |", "| --- | --- | --- | --- | --- | --- |"]
    for r in results:
        out.append(f"| {r.kind} | {r.subject} | {'ok' if r.ok else 'FAILED'} | {r.rows if r.rows is not None else '-'} "
                   f"| {r.seconds:.1f} | {r.detail} |")
    out += ["", f"{sum(r.ok for r in results)} of {len(results)} Jobs ok, {rows_total} rows written in all.", "",
            "### Row-budget and round-trip tests", "", f"{tests['passed']} passed, {tests['failed']} failed."]
    out += [f"- failed: {name}" for name in tests["failures"]]
    out += ["", "### Screen open times (ms, networkidle)", "", "| Screen | 1440 px | 400 px |", "| --- | --- | --- |"]
    screens = list(dict.fromkeys(t["screen"] for t in timings))
    by = {(t["screen"], t["width"]): t["ms"] for t in timings}
    for s in screens:
        out.append(f"| {s} | {by.get((s, 1440), '-')} | {by.get((s, 400), '-')} |")
    return "\n".join(out) + "\n"


def _run_job(step: Step, base_url: str, key: str, upload_releases: bool = False) -> tuple[bool, str, float]:
    env = {**os.environ, "STOCKPILOT_API_URL": base_url, "STOCKPILOT_INGEST_KEY": key,
           **({} if upload_releases else {"STOCKPILOT_NO_RELEASE_UPLOAD": "1"}), **step.env}
    started = time.monotonic()
    try:
        done = subprocess.run(["uv", "run", "--frozen", "--project", "py", "python", "-m", "stockpilot.runtime", step.kind,
                               "--subject", step.subject], env=env, capture_output=True, text=True, timeout=step.timeout_minutes * 60)
        ok, log = done.returncode == 0, done.stdout + "\n" + done.stderr
    except subprocess.TimeoutExpired as err:
        ok, log = False, json.dumps({"state": "fail", "text": f"timed out after {step.timeout_minutes} minutes"}) + "\n" + str(err.stdout or "")
    seconds = time.monotonic() - started
    print(f"{step.kind} {step.subject}: {'ok' if ok else 'FAILED'}, rows {rows_written(log)}, {seconds:.0f}s", flush=True)
    return ok, log, seconds


def _first_fund_id(base_url: str) -> str | None:
    try:
        with urllib.request.urlopen(f"{base_url}/api/funds?limit=1", timeout=30) as res:
            funds = json.load(res).get("funds") or []
        return funds[0]["id"] if funds else None
    except Exception:  # noqa: BLE001 - no fund yet only drops the fundcall step
        return None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m stockpilot.fullstack")
    sub = ap.add_subparsers(dest="cmd", required=True)
    j = sub.add_parser("jobs")
    j.add_argument("--url", default="http://127.0.0.1:8787")
    j.add_argument("--key", default=os.environ.get("LOCAL_INGEST_KEY", "k" * 40))
    j.add_argument("--out", default="results.json")
    j.add_argument("--only", help="comma-separated Job kinds to run (default: all)")
    j.add_argument("--fund", help="fund id for fundcall; empty skips it (default: the first fund the app lists)")
    j.add_argument("--upload-releases", action="store_true", help="let mechanical upload its release (production)")
    r = sub.add_parser("report")
    r.add_argument("--results", default="results.json")
    r.add_argument("--tests", help="vitest --reporter=json file")
    r.add_argument("--timings", help="timings.json from shots")
    r.add_argument("--sha", default=os.environ.get("GITHUB_SHA", "local"))
    a = ap.parse_args(argv)
    if a.cmd == "jobs":
        fund = _first_fund_id(a.url) if a.fund is None else a.fund or None
        only = a.only.split(",") if a.only else None
        results = run_steps(plan(fund, only=only), lambda s: _run_job(s, a.url, a.key, a.upload_releases))
        Path(a.out).write_text(json.dumps([asdict(x) for x in results], indent=1))
        return 0 if all(x.ok for x in results) else 1
    results = [Result(**x) for x in json.loads(Path(a.results).read_text())]
    tests = count_tests(json.loads(Path(a.tests).read_text())) if a.tests and Path(a.tests).exists() else {"passed": 0, "failed": 0, "failures": ["no test report"]}
    timings = json.loads(Path(a.timings).read_text()) if a.timings and Path(a.timings).exists() else []
    print(render_summary(results, tests, timings, fake_model=bool(os.environ.get("STOCKPILOT_FAKE_MODEL")), sha=a.sha))
    return 0


if __name__ == "__main__":
    sys.exit(main())
