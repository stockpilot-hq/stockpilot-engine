"""Jobs start by hand only until launch (#297): no workflow has a schedule, and a Job's reusable workflow
never asks for more permission than its caller grants (#269)."""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import workflow_triggers as wt  # noqa: E402

WORKFLOWS = ROOT / ".github/workflows"


def wf(name, crons=None, extra=None):
    on = {"workflow_dispatch": None}
    if crons is not None:
        on["schedule"] = [{"cron": c} for c in crons]
    return yaml.safe_dump({"name": name, "on": on, "jobs": {"a": {"runs-on": "x", "steps": [{"run": "true"}]}}, **(extra or {})})


def problems(files, kind):
    return [p for p in wt.check(files) if kind in p]


def test_a_job_with_a_schedule_fails():
    assert problems({"run.yml": wf("run", ["0 * * * *"])}, "schedule")


def test_a_workflow_nobody_classified_fails():
    assert problems({"mystery.yml": wf("mystery")}, "not classified")


def test_a_manual_job_needs_no_schedule():
    assert problems({"run.yml": wf("run")}, "schedule") == []


def test_a_nested_job_asking_for_more_permission_than_its_caller_gives_fails():
    job = yaml.safe_dump({"on": "workflow_call", "jobs": {"r": {"runs-on": "x", "permissions": {"actions": "write"}, "steps": [{"run": "true"}]}}})
    caller = yaml.safe_dump({"on": {"workflow_dispatch": None}, "permissions": {"contents": "read"}, "jobs": {"a": {"uses": "./.github/workflows/_job.yml"}}})
    assert problems({"_job.yml": job, "x.yml": caller}, "permission")
    caller_ok = yaml.safe_dump({"on": {"workflow_dispatch": None}, "permissions": {"contents": "read", "actions": "write"}, "jobs": {"a": {"uses": "./.github/workflows/_job.yml"}}})
    assert problems({"_job.yml": job, "x.yml": caller_ok}, "permission") == []


LOCK = {"group": "model-writes", "cancel-in-progress": False}
MORNING = {"on": {"schedule": [{"cron": "10 2 * * *"}], "workflow_dispatch": None, "workflow_call": None}, "permissions": {"contents": "write"}, "concurrency": LOCK}


def morning(step="uv run python -m stockpilot.platform --jobs rank", **over):
    job = {"runs-on": "x", "if": "github.ref == 'refs/heads/main'", "environment": "models", "steps": [{"run": step, "env": {"K": "${{ secrets.INGEST_HMAC_KEY }}", "U": "${{ vars.APP_URL }}"}}]}
    return {"morning.yml": yaml.safe_dump({"name": "morning", **{**MORNING, **over}, "jobs": {"a": job}})}


def test_morning_may_have_the_07_40_schedule_and_writes_through_the_door():
    assert wt.check(morning()) == []


def test_morning_fails_on_another_time_wider_permissions_cloudflare_or_a_production_read():
    assert any("07:40" in p for p in wt.check(morning(on={"schedule": [{"cron": "0 3 * * *"}], "workflow_dispatch": None})))
    assert wt.check(morning(permissions={"contents": "write", "actions": "write"}))
    assert any("Cloudflare" in p for p in wt.check(morning(step="echo ${{ secrets.CF_API_TOKEN }}")))
    assert any("reads production" in p for p in wt.check(morning(step="curl $U/api/status")))


def test_morning_needs_dispatch_and_nothing_else():
    assert wt.check(morning(on={"schedule": [{"cron": "10 2 * * *"}]}))
    assert wt.check(morning(on={"schedule": [{"cron": "10 2 * * *"}], "workflow_dispatch": None, "push": {"branches": ["main"]}}))


NEWS = {"on": {"schedule": [{"cron": "*/15 4-9 * * 1-5"}], "workflow_dispatch": None}, "permissions": {"contents": "write"},
        "concurrency": LOCK}


def news(step="uv run python -m stockpilot.platform --jobs events,news_tag --refresh", **over):
    job = {"runs-on": "x", "if": "github.ref == 'refs/heads/main'", "environment": "models", "steps": [{"run": step, "env": {"K": "${{ secrets.INGEST_HMAC_KEY }}", "U": "${{ vars.APP_URL }}"}}]}
    return {"news.yml": yaml.safe_dump({"name": "news", **{**NEWS, **over}, "jobs": {"a": job}})}


def test_the_news_refresh_may_run_every_15_minutes_in_market_hours_and_writes_through_the_door():
    assert wt.check(news()) == []


def test_the_news_refresh_fails_on_another_time_wider_permissions_cloudflare_or_a_production_read():
    assert any("*/15 4-9 * * 1-5" in p for p in wt.check(news(on={"schedule": [{"cron": "*/5 * * * *"}], "workflow_dispatch": None})))
    assert any("*/15 4-9 * * 1-5" in p for p in wt.check(news(on={"schedule": [{"cron": "*/15 4-9 * * 1-5"}, {"cron": "0 * * * *"}], "workflow_dispatch": None})))
    assert wt.check(news(permissions={"contents": "write", "actions": "write"}))
    assert any("Cloudflare" in p for p in wt.check(news(step="echo ${{ secrets.CF_API_TOKEN }}")))
    assert any("reads production" in p for p in wt.check(news(step="curl $U/api/status")))


def test_the_news_refresh_waits_in_the_model_writes_lock_and_never_cancels_a_run():
    assert any("model-writes" in p for p in wt.check(news(concurrency={"group": "news-refresh", "cancel-in-progress": True})))
    assert any("model-writes" in p for p in wt.check(news(concurrency={"group": "model-writes", "cancel-in-progress": True})))
    assert any("model-writes" in p for p in wt.check(news(concurrency=None)))


def test_the_news_refresh_needs_dispatch_and_nothing_else_and_never_calls_run_yml():
    assert wt.check(news(on={"schedule": [{"cron": "*/15 4-9 * * 1-5"}]}))
    assert wt.check(news(on={"schedule": [{"cron": "*/15 4-9 * * 1-5"}], "workflow_dispatch": None, "workflow_call": None}))
    called = yaml.safe_dump({"name": "news", **NEWS, "jobs": {"a": {"uses": "./.github/workflows/run.yml"}}})
    assert any("run.yml" in p for p in wt.check({"news.yml": called, "run.yml": wf("run")}))


QUOTES = {"on": {"schedule": [{"cron": "5,20,35,50 4-9 * * 1-5"}], "workflow_dispatch": None}, "permissions": {"contents": "write"},
          "concurrency": LOCK}


def quotes(step="uv run python -m stockpilot.platform --jobs quotes --refresh", **over):
    job = {"runs-on": "x", "if": "github.ref == 'refs/heads/main'", "steps": [{"run": step, "env": {"K": "${{ secrets.INGEST_HMAC_KEY }}", "U": "${{ vars.APP_URL }}"}}]}
    return {"quotes.yml": yaml.safe_dump({"name": "quotes", **{**QUOTES, **over}, "jobs": {"a": job}})}


def test_the_live_prices_run_every_15_minutes_in_market_hours_and_write_through_the_door():
    assert wt.check(quotes()) == []


def test_the_live_prices_fail_on_another_time_wider_permissions_cloudflare_or_a_production_read():
    assert any("5,20,35,50 4-9 * * 1-5" in p for p in wt.check(quotes(on={"schedule": [{"cron": "*/5 * * * *"}], "workflow_dispatch": None})))
    assert any("5,20,35,50 4-9 * * 1-5" in p for p in wt.check(quotes(on={"schedule": [{"cron": "5,20,35,50 4-9 * * 1-5"}, {"cron": "0 * * * *"}], "workflow_dispatch": None})))
    assert wt.check(quotes(permissions={"contents": "write", "actions": "write"}))
    assert any("Cloudflare" in p for p in wt.check(quotes(step="echo ${{ secrets.CF_API_TOKEN }}")))
    assert any("reads production" in p for p in wt.check(quotes(step="curl $U/api/status")))


def test_the_live_prices_wait_in_the_model_writes_lock_and_never_cancel_a_run():
    assert any("model-writes" in p for p in wt.check(quotes(concurrency={"group": "quotes-refresh", "cancel-in-progress": True})))
    assert any("model-writes" in p for p in wt.check(quotes(concurrency={"group": "model-writes", "cancel-in-progress": True})))
    assert any("model-writes" in p for p in wt.check(quotes(concurrency=None)))


def test_the_live_prices_need_dispatch_and_nothing_else_never_call_another_workflow_and_need_no_model_token():
    assert wt.check(quotes(on={"schedule": [{"cron": "5,20,35,50 4-9 * * 1-5"}]}))
    called = yaml.safe_dump({"name": "quotes", **QUOTES, "jobs": {"a": {"uses": "./.github/workflows/run.yml"}}})
    assert any("run.yml" in p for p in wt.check({"quotes.yml": called, "run.yml": wf("run")}))
    job = {"runs-on": "x", "if": "github.ref == 'refs/heads/main'", "environment": "models", "steps": [{"run": "true"}]}
    assert any("models" in p for p in wt.check({"quotes.yml": yaml.safe_dump({"name": "quotes", **QUOTES, "jobs": {"a": job}})}))


def test_morning_waits_in_the_model_writes_lock_without_cancelling_the_run_in_front():
    assert any("model-writes" in p for p in wt.check(morning(concurrency={"group": "job-morning", "cancel-in-progress": False})))
    assert any("model-writes" in p for p in wt.check(morning(concurrency={"group": "model-writes", "cancel-in-progress": True})))
    assert any("model-writes" in p for p in wt.check(morning(concurrency=None)))


def _run_yml(command, concurrency=None):
    doc = {"name": "run", "on": {"workflow_dispatch": None}, "jobs": {"merge": {"runs-on": "x", "steps": [{"run": command}]}}}
    if concurrency is not None:
        doc["concurrency"] = concurrency
    return {"run.yml": yaml.safe_dump(doc)}


MERGE = "uv run python -m stockpilot.platform --jobs $J --merge"


def test_a_workflow_that_publishes_to_the_model_release_must_hold_the_shared_lock():
    assert problems(_run_yml(MERGE, {"group": "run", "cancel-in-progress": False}), "model-writes")
    assert problems(_run_yml(MERGE), "model-writes")
    assert problems(_run_yml(MERGE, {"group": "model-writes", "cancel-in-progress": True}), "model-writes")
    assert problems(_run_yml(MERGE, LOCK), "model-writes") == []


def test_a_workflow_that_only_fetches_or_plans_needs_no_lock():
    for step in ("uv run python -m stockpilot.platform --jobs $J --leg 0/4", "uv run python -m stockpilot.platform --jobs $J --plan", "uv run python -m stockpilot.platform --jobs $J --ensure-releases"):
        assert problems(_run_yml(step), "model-writes") == []


def test_a_caller_of_a_writer_does_not_hold_the_lock_itself():
    """The called workflow holds it; a caller in the same group would wait for itself and deadlock."""
    caller = lambda c: {"deploy.yml": yaml.safe_dump({"on": {"workflow_dispatch": None, "workflow_run": {"workflows": ["ci"], "branches": ["main"]}}, "concurrency": c,
                                                      "jobs": {"deploy": {"if": "workflow_run.conclusion == 'success'", "runs-on": "x", "steps": [{"run": "true"}]},
                                                               "rerun": {"uses": "./.github/workflows/morning.yml"}}}), **morning()}
    assert problems(caller(LOCK), "deadlock")
    assert problems(caller({"group": "deploy", "cancel-in-progress": False}), "deadlock") == []


def test_the_timers_are_the_morning_run_the_news_refresh_and_the_live_prices():
    crons = {}
    for p in WORKFLOWS.glob("*.y*ml"):
        found = wt._crons(yaml.safe_load(p.read_text()))
        if found:
            crons[p.name] = found
    assert crons == {"morning.yml": ["10 2 * * *"], "news.yml": ["*/15 4-9 * * 1-5"], "quotes.yml": ["5,20,35,50 4-9 * * 1-5"]}


def test_no_job_workflow_has_a_schedule():
    for name in sorted(wt.MANUAL):
        on = yaml.safe_load((WORKFLOWS / name).read_text()).get(True)
        assert "schedule" not in on, name


def test_a_job_that_may_need_the_model_token_runs_on_main_only():
    """run.yml picks the `models` environment from the registry at run time; its job must still be limited to main."""
    job = {"runs-on": "x", "environment": "${{ needs.plan.outputs.environment == 'models' && 'models' || '' }}", "steps": [{"run": "true"}]}
    bad = yaml.safe_dump({"name": "run", "on": {"workflow_dispatch": None}, "jobs": {"merge": job}})
    assert problems({"run.yml": bad}, "models")
    good = yaml.safe_dump({"name": "run", "on": {"workflow_dispatch": None}, "jobs": {"merge": {**job, "if": "github.ref == 'refs/heads/main'"}}})
    assert problems({"run.yml": good}, "models") == []


def _deploy(run=None, cond="github.event.workflow_run.conclusion == 'success'"):
    on = {"workflow_dispatch": None, "workflow_run": run or {"workflows": ["ci"], "types": ["completed"], "branches": ["main"]}}
    return yaml.safe_dump({"on": on, "jobs": {"deploy": {"if": cond, "runs-on": "x", "steps": [{"run": "true"}]}}})


def test_deploy_may_start_when_ci_finishes_on_main():
    assert wt.check({"deploy.yml": _deploy()}) == []


def test_deploy_must_not_start_from_any_other_branch_or_workflow():
    assert problems({"deploy.yml": _deploy({"workflows": ["ci"], "branches": ["**"]})}, "pull request never deploys")


def test_deploy_must_wait_for_a_green_ci():
    assert problems({"deploy.yml": _deploy(cond="true")}, "concluded `success`")


MEASURE = {"on": {"workflow_dispatch": None}, "permissions": {"contents": "read"}}


def measure(step="node tools/measure/measure.mjs", env=None, job=None, **over):
    job = {"runs-on": "x", "if": "github.ref == 'refs/heads/main'", "environment": "account2",
           "steps": [{"run": step, "env": env or {"K": "${{ secrets.SP_BOT_KEY }}", "T": "${{ secrets.CLOUDFLARE_API_TOKEN }}", "U": "${{ vars.APP_URL }}"}}], **(job or {})}
    return {"measure.yml": yaml.safe_dump({"name": "measure", **{**MEASURE, **over}, "jobs": {"a": job}})}


def test_the_production_measurement_may_read_production_by_hand_with_the_two_account2_secrets():
    assert wt.check(measure()) == []


def test_the_production_measurement_fails_on_a_timer_any_other_trigger_wider_permissions_another_secret_or_an_open_environment():
    assert wt.check(measure(on={"workflow_dispatch": None, "schedule": [{"cron": "0 * * * *"}]}))
    assert any("only workflow_dispatch" in p for p in wt.check(measure(on={"workflow_dispatch": None, "push": {"branches": ["main"]}})))
    assert any("contents: read" in p for p in wt.check(measure(permissions={"contents": "write"})))
    assert any("secret" in p for p in wt.check(measure(env={"K": "${{ secrets.INGEST_HMAC_KEY }}"})))
    assert any("secret" in p for p in wt.check(measure(env={"K": "${{ secrets.ANTHROPIC_API_KEY }}"})))
    assert any("account2" in p for p in wt.check(measure(job={"environment": "models"})))
    assert any("main" in p for p in wt.check(measure(job={"if": "true"})))


def piped(step):
    job = {"runs-on": "x", "steps": [step]}
    return {"run.yml": yaml.safe_dump({"name": "run", "on": {"workflow_dispatch": None}, "jobs": {"a": job}})}


PIPED_RUN = 'uv run python -m stockpilot.platform --jobs rank | tee -a "$GITHUB_STEP_SUMMARY"'


def test_a_platform_run_piped_without_pipefail_fails():
    assert problems(piped({"run": PIPED_RUN}), "pipefail")  # bash -e {0}: tee's exit 0 hides a failed Job


def test_a_platform_run_piped_is_fine_with_shell_bash_or_set_pipefail_or_no_pipe():
    assert problems(piped({"run": PIPED_RUN, "shell": "bash"}), "pipefail") == []
    assert problems(piped({"run": "set -o pipefail\n" + PIPED_RUN}), "pipefail") == []
    assert problems(piped({"run": 'uv run python -m stockpilot.platform --plan >> "$GITHUB_OUTPUT"'}), "pipefail") == []
    assert problems(piped({"run": "uv run python -m stockpilot.platform --jobs a || true"}), "pipefail") == []


def test_the_real_workflows_pass_the_gate():
    assert wt.check_dir(WORKFLOWS) == []


def test_every_job_that_runs_the_platform_generates_the_contract_schemas_first():
    """The section schemas are generated, not committed: a Job refuses to load without them (found by the first live deploy, 5 Dec)."""
    for path in sorted(WORKFLOWS.glob("*.yml")):
        for job_id, job in (yaml.safe_load(path.read_text()).get("jobs") or {}).items():
            steps = job.get("steps") or []
            runs = [i for i, s in enumerate(steps) if "stockpilot.platform" in str(s.get("run", ""))]
            gens = [i for i, s in enumerate(steps) if s.get("uses") == "./.github/actions/contract" or "pnpm gen" in str(s.get("run", ""))]
            for i in runs:
                assert any(g < i for g in gens), f"{path.name}: job {job_id} runs the platform without generating the schemas first"


def test_the_contracts_job_kinds_are_the_registry():
    """The door refuses a Job kind the contract does not hold (`feeds` was refused with 400 by the first live morning run, 5 Dec). The contract
    derives `JobKind` from `config/jobs.json`, so a registered Job is always accepted; a Job folder with no registry line, or a line with no
    folder, fails here."""
    import json

    registry = json.loads((ROOT / "config/jobs.json").read_text())
    jobs_ts = (ROOT / "contract/src/core/jobs.ts").read_text()
    assert "config/jobs.json" in jobs_ts and 'z.enum([' not in jobs_ts.split("JobKind")[1].split("export type")[0]
    folders = sorted(p.name for p in (ROOT / "py/stockpilot/jobs").iterdir() if p.is_dir() and not p.name.startswith("__"))
    assert folders == sorted(registry)
