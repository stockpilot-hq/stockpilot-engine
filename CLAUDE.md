# stockpilot-engine: agent notes

A stock co-pilot for one Indian retail account. Every morning it answers one question for its reader, the owner's father on a desktop: **what should we do today?** It works at desktop and phone widths, desktop first. This repo is public and holds all the code and no private data.

## Stage: pre-release (owner, 30 Nov 2026)

The app has no users until the owner says it's live, so production holds nothing worth protecting. **Build it the way you would with a clean slate**: fast, with full engineering discipline. This section outranks every other line here, and every spec and ticket written before 30 Nov.

- **Owner data is kept; derived data is rebuilt.** Never wipe what a person entered or the owner's documents gave (watchlist, marks, notes, holdings, trades, settings, sign-ins), or any record of what was said on a day (calls and their scores, model outputs, archived days). Change its shape with a plain one-step migration. Rebuild anything a Job computes by rerunning the Job, unless refilling it costs more than the daily write budget. Delete old code paths and old Jobs once the new one works. No dual reads or writes, no compatibility shims.
- **Breakage is cheap.** Merge on green and fix forward.
- **The engineering bar stays high.** Tests first, deep modules, one seam per concern, no duplication, names from `GLOSSARY.md`.
- **Data never blocks work.** Run Jobs and screens locally against a full-size local database. Never wait on a quota reset or a scheduled run.
- **Until launch, out of scope:** guarding production (rollbacks, backups, pauses, missed-run proofs) and new process.
- **Hard limits:** never place orders through any broker API; the privacy check; no secrets in git; free services only (ask before anything paid); the daily budgets below.

## Budgets (Cloudflare free plan, reset 5:30 am IST)

- **D1:** 5,000,000 rows read and 100,000 written a day.
- **KV:** 1,000 writes a day. This is the limit that binds first. The Worker's write door counts the day's writes and refuses low-priority keys first (ADR 0029).
- **What spends them on a timer:** the Worker's cron (`api/src/cron.ts`, the only schedule) dispatches four runs:
  - **morning:** daily.
  - **weekly:** Saturday.
  - **results:** daily in a results season, Saturday otherwise (daily until the first backfill ends).
  - **news and quotes:** each every 15 minutes in market hours, 24 runs each a weekday. A news or quotes run writes only the overlays that changed, through the write door (ADR 0029).
- Sessions never check their work on production: local database only. PR checks never touch Cloudflare. Estimate rows before any bulk run.

## Design rules

- **Outside services sit behind ports.** Each port has at least two adapters, and the local or in-memory adapter is the test fixture. Examples: the screen store (ADR 0020) and the raw store (ADR 0022).
- **Jobs build screens; the Worker serves them.** The Worker filters a built screen by owner data and never composes public data per request.
- **Agent-facing text states only what the code and git can't tell you, and what will still be true next week.** Dated plans, handoffs and retros go in their issue or PR, not in docs. CI checks that every backticked path in an agent doc exists.

## How work flows

- **Start here:** `docs/handoff.md`, one short note with one section per running spec. Each session overwrites only its own section rather than adding a dated doc.
- **Skills:** Matt Pocock's, vendored in `.claude/skills/`: `/to-spec` → `/to-tickets` → `/implement-spec`, plus `/triage`, `/grilling`, `/retro`. When asked to run one by name in any wording, read its `SKILL.md` and follow it exactly.
- **Tracker:** this repo's GitHub Issues, the only tracker (`docs/agents/issue-tracker.md`, labels in `docs/agents/triage-labels.md`). The milestones are the only roadmap. Issues are public: no private data.
- **Specs are frozen, and at most two run at once (owner, 15 Dec).** A new idea goes through `/triage` into a milestone, never into a running spec. Each running spec has its tickets cut with `/to-tickets` when it is published, and runs in its own cloud session (one per account) with `/implement-spec <spec issue>`, on its own integration branch, with one implementer subagent at a time. Implementers re-read the code rather than trust a ticket's picture of it. Specs that run together link only through native blocking edges between their tickets, and each spec's Further Notes holds the rules for sharing the repo (ADR number ranges, handoff sections, which spec owns which code). A session whose open tickets are all blocked by the other spec schedules an hourly check-back rather than ending.
- **Merging:** each ticket gets automated checks and a fresh-subagent review. At each phase boundary its spec names, the session merges `origin/main` into the integration branch, and merges to `main` once CI is green (auto-merge on the `gate` check). If `main` goes red after a merge, the session that merged last fixes forward.
- **Deploy (ADR 0021):** a merge to `main` deploys by itself. `deploy.yml` applies migrations, deploys the Worker and runs one "site is up" request. It reruns no Job. A spec or ticket closes only when that check passes; its PR names it without a closing keyword.
- **Git:** start from `origin/main` after `git fetch origin main`. Remote branches other than `main` and your own are leftovers: never take work from them. Inside a worktree, run one plain command per call, because the sandbox refuses compound commands that name git.
- **Retros:** `/retro` only, once per finished spec. A retro adds no mechanism, timer or skill.
- **Writing** any doc an agent reads: use the `writing-for-agents` skill. **Domain terms and decisions:** `domain-modeling` (`GLOSSARY.md`, `docs/adr/`, `docs/agents/domain.md`).

## Cloud sessions

- **Environment:** all work runs in cloud sessions; there is no VM. Setup and network: `docs/agents/cloud-environment.md`.
- **Hooks** (`.claude/settings.json`): at start, the tracker, labels and handoff load for the skills; at every stop of the session or a subagent, doc changes (Markdown anywhere, everything under `docs/`) in each checkout and worktree are committed and pushed (`.claude/hooks/autosave.sh`). Code is never autosaved.
- **Setup:**
  - TypeScript: `pnpm install --frozen-lockfile`, then `pnpm gen` (needed before vitest and before the Python tests that import generated keys), then `pnpm lint` and `pnpm typecheck`.
  - Python: `uv sync --frozen --project py`, then `uv run --frozen --project py pytest -c py/pyproject.toml -q <paths>`.
  - `pnpm check` runs everything CI runs except the privacy check.
- **Browser:** `require('playwright')` and `chromium.launch()` reach pages served from the container. Production is out of reach; read production results from CI run logs.
- **Privacy check:** the deny list is a CI secret, so push and read CI. Keep names, amounts, ISINs, PANs and held symbols out of every file, commit message and PR body.
- **GitHub writes:** `gh api` REST calls work even when `gh auth status` fails. Give every call a `--jq`.
- **Waiting on CI:** `ci` takes about 3 minutes and `deploy` up to 5. Watch the checks under a timeout; never guess with a sleep.
- **Recorded fixtures:** `py/tests/fixtures/real/` holds one zip bundle per source per year (`<host>/<year>.zip`, a member per request named `<request hash>.<HTTP status>`), hidden from `rg` and `fd` by `.ignore`. Read them through `replay_transport`, or `unzip -p` a bundle.
