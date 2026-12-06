# Working in this repo

## Stage: pre-release (owner, 30 Nov 2026)

The app has no users until the owner says it's live, so production holds nothing worth protecting. **Build it the way you would with a clean slate**: fast, with full engineering discipline. This section outranks every other line here, every spec and every ticket written before 30 Nov.

- **Owner data is kept; derived data is rebuilt.** Anything a person entered or the owner's documents gave (watchlist, marks, notes, holdings, trades, settings, sign-ins), and every record of what was said on a day (calls and their scores, model outputs, archived days), is never wiped: change its shape with a plain one-step migration. Anything a Job computes is rebuilt by rerunning the Job, unless refilling it costs more than the database's daily write budget. Old code paths and old Jobs are deleted once the new one works.
- **Breakage is cheap.** Merge on green and fix forward.
- **The engineering bar stays high.** Tests first, deep modules, one seam per concern, no duplication, names from `GLOSSARY.md`.
- **Data never blocks work.** Run Jobs and screens locally against a full-size local database; never wait on a quota reset or a scheduled run.
- **Until launch, out of scope:** guarding production (rollbacks, backups, pauses, missed-run proofs) and new process.
- **Hard limits:** never place orders, the privacy check, no secrets in git, free services only, the database's daily read and write budget.

## Design rules

- **Outside services sit behind ports.** Each has at least two adapters, and the local or in-memory adapter is the test fixture. Examples: the screen store (ADR 0020) and the raw store (ADR 0022).
- **Jobs build screens; the Worker serves them.** The Worker filters a built screen by owner data and never composes public data per request.

## How work flows

Work flows spec, tickets, code, with Matt's skills.

- When asked to run a skill from `.claude/skills/` by name in any wording ("implement spec 189", "triage", "retro"), read its `SKILL.md` and follow it exactly.
- `/to-spec` publishes a spec issue; `/to-tickets` creates its tickets as sub-issues with blocking edges, in the spec's milestone. Milestones (v4, v4.1, v4.2, Later) are the only roadmap.
- One spec is active at a time, and it is frozen: a new idea goes through `/triage` into a milestone, never into the running spec. A cloud session runs `/implement-spec <spec issue>` on one integration branch, at most 2 implementer subagents at once. When its account's usage runs out, a session on the other account runs the same line and carries on.
- When the code review is fixed, the same session merges once CI is green (auto-merge on the `gate` check).
- **Deploy (ADR 0021).** A merge to `main` deploys by itself: `deploy.yml` starts when `ci` finishes green on a push to main, applies migrations, deploys the Worker, reruns only the morning Jobs the merge touches (`tools/touched_jobs.py`; the run then fails on the content check, `platform/content_check.py`), then runs the live-site check (`tools/live-check`, signs in with the `SP_BOT_KEY` secret of the `account2` environment). A spec or ticket closes only when that check passes. Its PR names it without a closing keyword.
- Start from `origin/main` after `git fetch origin main`. Base worktrees on `origin/main` or the integration branch. Inside a worktree, run one plain command per call; the sandbox refuses compound commands that name git.
- Cloud sessions run on the `stockpilot-engine` environment: `docs/agents/cloud-environment.md`.
- Retros use `/retro` only, once per finished spec. A retro's findings become checks or tickets, not documents.

## Cloud session facts (tried Nov 2026)

- Setup: `pnpm install --frozen-lockfile`, then `pnpm gen` (needed before vitest), `pnpm lint`, `pnpm typecheck`, `pnpm --filter @stockpilot/api exec vitest run <path>`. For Python, `uv sync --frozen --project py`, then `uv run --frozen --project py pytest -c py/pyproject.toml -q <paths>`. `pnpm check` runs everything CI runs except the privacy check.
- Chromium: `require('playwright')` and `chromium.launch()` reach pages served from the container. They do not reach production.
- `workers.dev` is blocked by the session proxy. Read production results from CI run logs.
- Privacy check: the deny list is a CI secret, so push and read CI. Keep names, amounts, ISINs, PANs and held symbols out of every file and commit message.
- GitHub writes: use `mcp__github__*` tools when present. Otherwise `gh api` REST writes work even when `gh auth status` fails. Give every call a `--jq`.
- Waiting: `ci` takes about 3 min and `deploy` up to 5. Use `gh pr checks <n> --watch --fail-fast` under `timeout 360`, never a guessed sleep.

## Recorded fixtures

- `py/tests/fixtures/real/` holds ~28,700 recorded files (62 MB) and is hidden from `rg` and `fd` by `.ignore`. Search it only deliberately: `rg --no-ignore <pattern> py/tests/fixtures/real/<subdir>`.

## Agent skills

- Issue tracker: GitHub Issues here, the only tracker (`docs/agents/issue-tracker.md`).
- Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` (`docs/agents/triage-labels.md`).
- Domain docs: root `GLOSSARY.md` and `docs/adr/` (`docs/agents/domain.md`).
