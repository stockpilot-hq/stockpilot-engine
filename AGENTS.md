# Working in this repo

## Stage: pre-release (owner, 30 Nov 2026)

The app has no users until the owner says it's live, so production holds nothing worth protecting. Work has been slow because agents treated it as if it did: careful migrations, old Jobs and old tables kept alive, waits on the database quota and on scheduled runs. **Build it the way you would with a clean slate**: fast, with full engineering discipline. This section outranks every other line here, every spec and every ticket written before 30 Nov.

- **Owner data is kept; derived data is rebuilt.** Anything a person entered or the owner's documents gave (watchlist, marks, notes, holdings, trades, settings, sign-ins), and every record of what was said on a day (calls and their scores, model outputs, archived days), is never wiped: change its shape with a plain one-step migration. Anything a Job computes is rebuilt by rerunning the Job instead of being migrated, unless refilling it costs more than the database's daily write budget; then migrate it too. No expand-then-contract, no dual reads or writes, no compatibility shims: old code paths and old Jobs are deleted once the new one works.
- **Breakage is cheap.** A broken screen, an outage or empty production data costs nothing. Merge on green and fix forward.
- **The engineering bar stays high.** Tests first, deep modules, one clear seam per concern, no duplication, names from `GLOSSARY.md`. The point of the clean slate is a better design, not less of it.
- **Data never blocks work.** Run Jobs and screens locally against a full-size local database. A quota reset, a cron or a scheduled run is never something to wait for.
- **Until launch, out of scope:** guarding production (release pause, read-only hold, rollbacks, backups, account moves, schedule and missed-run proofs) and new process (skills, rules, gates, timers). A spec or ticket that asks for these: skip those parts and say so on the issue.
- **Hard limits that still hold:** never place orders, the privacy check, no secrets in git, free services only, the database's daily read and write budget.

## What a cloud session can do

A claude.ai cloud session on this repo. Each line below was tried in such a session (Nov 2026); a line that says
"does not work" names what was seen. Re-try one before you rely on it for something new.

**Works**
- `pnpm install --frozen-lockfile`, then `pnpm gen` (needed before vitest: without it `@stockpilot/contract` has no
  entry), `pnpm lint`, `pnpm typecheck`, and `pnpm --filter @stockpilot/api exec vitest run <path>`.
- Python: `uv sync --frozen --project py`, then `uv run --frozen --project py pytest -c py/pyproject.toml -q <paths>`
  (a `checks/*.py` file works the same way).
- Chromium and Playwright: `require('playwright')` then `chromium.launch()` with no options opens a page and reads it.
  This reaches pages served from the container (the web dev server, a local file), not the production app (below).
- Public GitHub reads without a key: `curl https://api.github.com/repos/stockpilot-hq/stockpilot-engine/...` and
  `git fetch`/`git ls-remote`. Unauthenticated calls are capped at 60 an hour.
- The CI gates that need no secret run locally: `uv run --frozen --project py python tools/gates/run.py never-order`
  and `... workflow-triggers`.

**Team tools (proven 29 Nov 2026 in cloud sessions started with `create_session`)**
- GitHub work: use the `mcp__github__*` tools (load with ToolSearch) when the session has them. When it does not,
  `gh api` REST writes work even though `gh auth status` says "Failed to log in": `-X POST repos/{owner}/{repo}/pulls`,
  `.../pulls/{n}/ccr/ready_for_review`, `.../pulls/{n}/ccr/auto_merge`, `.../actions/workflows/{file}/dispatches`.
  Give each call a `--jq`, and never probe a write with a made-up request.
- `send_message` to another session works both ways, and an incoming message wakes an idle session. `get_session` and
  `list_events` read another session. Messaging needs the team allow rules in `.claude/settings.json`; without them
  auto mode refuses ("Unsanctioned Communication").
- Background subagents (Agent tool) run in parallel inside one session and report back when done.

**How long to wait** (measured 30 Nov 2026; wait on the run, never a guessed sleep)
- `ci`: about 3 min, 4 at most (`py` 3, `ts` 2, every gate under 20 s). Lint fails within 20 s.
- `promote`: up to 5 min when it deploys. `verify`: under 1 min.
- Wait with `gh pr checks <n> --watch --fail-fast` or `gh run watch <id> --exit-status`, under `timeout 360`. If the
  timeout passes, read `gh run view <id> --json status,jobs`: a check can stay "pending" after its run has ended.

**Does not work**
- `pnpm lint` and the tests are separate from CI's Python run: `pnpm check` runs lint, typecheck, vitest and the same
  pytest as CI. Run it on the integration branch before opening the PR.
- The production app: `curl https://stockpilot-app.stockpilotgn.workers.dev/api/status` fails with
  `CONNECT tunnel failed, response 403`. The proxy allows `api.github.com` and package registries, not `workers.dev`.
  So no check against production can be run from here, nor any sign-in. Read results from CI (the `verify` status on the
  commit, run logs through the GitHub API) instead.
- The privacy gate: `python tools/gates/run.py privacy` answers "PRIVACY_DENY_LIST is empty or missing" here. The deny
  list of names is a CI secret; run no local stand-in, push and read CI. Keep names, amounts, ISINs, PANs and held
  symbols out of every file and commit message from the start.

**Not tried here (do not rely on until someone does)**
- Signing in to production as the bot: `docs/worker-config.md` says `SP_BOT_KEY` posted as `Authorization: Bearer` to
  `/login/bot` gives a one-hour session as person `bot`. It needs the production host, which this session cannot reach.

**Facts read from the repo**
- Jobs through `.github/workflows/_job.yml` run the commit they were dispatched at (the log's first line names it), so a
  re-run uses fixed code. The standalone workflows (news, backup, fundcall, postmortem) still check out `production`.
- `main` runs `promote`, which moves `production`; `verify` then runs the Jobs named by a `Checks: history funds`
  trailer on the merged PR and posts the `verify` commit status.
- While the database refuses writes (until 5:30 am IST), `verify` runs no Job and the status stays pending.

## How work flows

Work flows spec, tickets, code, with Matt's skills.

- When asked to run a skill from `.claude/skills/` by name in any wording ("implement spec 189", "triage the feedback", "retro"), read that skill's `SKILL.md` and follow it exactly. Most of these skills can't be invoked by the model, so this is how a cloud session started with a prompt runs them.

- `/to-spec` publishes a spec issue. `/to-tickets` creates its tickets as sub-issues with blocking edges.
- One spec is active at a time; specs run in order. A cloud session runs `/implement-spec <spec issue>` and works every wave with subagents on one integration branch. When its account's usage runs out, a session on another account runs the same line and carries on from the tickets and the integration branch. No session starts other sessions.
- When `/implement-spec` has finished and its code review is fixed, the same session merges its PR once CI is green: enable auto-merge, and it merges when the `gate` check passes. The owner judges the running app, not the code. Merging to main deploys to production; a short outage is acceptable.
  A red smoke check after the deploy rolls back. The release pause is switched off (owner, 30 Nov): build and wait on nothing for it. Details in `docs/release/README.md`.
- A spec is done when it is deployed, not when it merges. After merging, the same session reads the `promote` log and `verify` status for the merge commit, runs the tickets' post-merge steps and fixes a red one forward through a new PR. It stops only for what the owner alone can do, and says exactly what to click. A spec with post-merge steps is closed after them, so its PR names it without a closing keyword.
- Cloud sessions run on the `stockpilot-engine` environment, one per Claude account; how to create it is in `docs/agents/cloud-environment.md`.
- Start from `origin/main` after `git fetch origin main`; local `main` in a cloud clone can be stale. Base implementer worktrees and code reviews on `origin/main` or the integration branch, never local `main`.
- Inside a worktree, run one plain command per call; the worktree sandbox refuses compound commands (`;`, chains, heredocs) that name git.
- When a spec closes, also close the issues its "Source:" line names.
- Retros use `/retro` only, once per finished spec.

## Agent skills

### Issue tracker

GitHub Issues on `stockpilot-hq/stockpilot-engine`, the only tracker. See `docs/agents/issue-tracker.md`.

### Triage labels

The default five: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
