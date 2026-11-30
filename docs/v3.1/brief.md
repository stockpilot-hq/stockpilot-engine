Process superseded 30 Nov 2026: work runs as one session per spec with /implement-spec; see AGENTS.md

# v3.1 brief: the decisions

Settled with the owner on 29 Nov 2026. This page is the contract for every v3.1 issue and PR. An issue names the decisions it carries out; a PR says how it met them and lists any deviation. A deviation not listed in its PR does not merge; it needs no approval from the owner: decide, record why, and rely on tests and a fresh reviewer. Exceptions the owner set himself are written into the decision they change (D2, D4, D8). Something new found while working becomes an issue labelled `after-v3.1`, not extra work now.

## Product

- **D1 Screens are frozen.** Today, Holdings, Watchlist, Market & News and the Stock pane keep their approved layouts (`docs/prototypes/ui/baseline/`). Every API answer keeps its contract type (`contract/`). v3.1 changes what sits behind the routes, and wording or empty figures inside the layouts, nothing else. A PR touching `web/src/panes/` attaches local screenshots beside the baseline at 1440 and 400 px.
- **D2 No model calls in v3.1.** The app spends no Claude usage. One listed exception (owner, 29 Nov): news keeps using Haiku. Judgement and the scorecard screen come in v3.2. Call history starts being kept now (D8).

## Data

- **D3 Four kinds of data (superseded by the five kinds of ADR 0011).** Every dataset is one of: **shared daily** (stock list, facts, history, calls, lists, ranks), **near-live** (news), **per person** (holdings, watchlist, marks, feedback, settings), **controls** (flags, release pause, health). A new dataset names its kind before it is built; the kind decides where it lives (ADR 0010, replaced by ADR 0011).
- **D4 Shared daily data is published as parts.** Each nightly run writes each dataset as a few JSON rows keyed `(dataset, run, part)`: one ready answer per screen, one part per stock, the search index in a few parts. Each part stays under 200 KB (the Worker has 10 ms of CPU per request); S1 groups stocks into parts of about 50 KB at most (listed deviation, owner, 29 Nov). A screen open reads 1 to 3 rows. The Worker keeps recent parts in memory; the edge cache is used only once a test shows it works on `workers.dev`.
- **D5 A read never writes.** No GET route writes a row. A CI test fails if one does.
- **D6 No price fetching in the app.** The quote duty, the `watch` writes and the quote table go. Holdings shows the price from the last Kite sync, or the last close, with its time and an "Open in Kite" link. Yahoo is read only by nightly Jobs.
- **D7 Calls stored only where shown.** The code still ranks every stock each night, inside that night's parts. Call rows are stored only for held, watched and the day's top list, about 200 a day.
- **D8 Per-person data and call history stay in D1**, small, keyed and indexed. News stays as small rows for 90 days, shown capped at the newest 100 on Market & News and 20 per stock (owner, 29 Nov); older rows are kept, not deleted.
- **D9 Controls live in KV**: release pause, flags, health. A database outage can still deploy, roll back and show a banner.
- **D10 Expand, then contract.** Parts are added beside `dataset_rows`; for one night Jobs write both; routes switch one by one with a fallback to the old read; the old path is removed after one clean night. Production keeps working, and every merge still deploys.

## Budgets (free only; no new paid service, no R2)

- **D11 The row budget is a CI test.** CI runs every screen's routes against a local database seeded at full size (about 8,000 stocks) and fails if one screen open reads more than 300 rows uncached, measured with D1's rows-read count.
- **D12 One request per screen open.** Each screen fetches one answer; the browser re-asks with its version tag (a 304 costs no rows). The refetch on tab focus is that version check.
- **D13 The write door enforces the budget.** Every Job writes through the ingest door in batches and declares its expected rows. The door refuses a write that would take the day past 60% of the limit; the Job reports "skipped: budget", not red.
- **D14 A refusal never shows a 503.** If the database refuses, a screen shows the last good parts from memory with "data as of <time>".

## Operations

- **D15 One scheduler: GitHub Actions.** The Worker's cron goes. News runs every 15 minutes from 07:00 to 23:00 IST and hourly at night.
- **D16 Health without polling.** Each Job writes its own result (ok, red or skipped; rows used; time) into the controls store when it ends. A red result opens one GitHub issue. The morning email carries the day's health. Cloudflare usage is read once a day from analytics (no rows). Nothing polls production.
- **D17 One production gate.** After a deploy, one smoke check runs; it runs again before any rollback. The spec-trace checks (`checks/C-*`) stay as CI tests and never roll production back.
- **D18 Pause what the five screens don't need.** Jobs that feed no live screen are paused; their screens stay under banners. Each comes back with its own slice.
- **D19 Preview lives on the other Cloudflare account**, so testing never spends production's budget.
- **D20 Back up only what cannot be rebuilt**: per-person tables, call history, feedback; read by key range, never by offset.

## How the work runs

- **D21 Workers build on the local stack only** (`pnpm dev:local`, `docs/local-db.md`). No session reads production.
- **D22 One session by default.** One cloud session with subagents builds and releases v3.1 (owner, 29 Nov). A team (a lead, `/lead`, with up to 3 workers, `/work`, one per lane, on account 2, Sonnet) is used only when planning finds two or more large independent pieces. Sessions message each other; GitHub issues are the record. A fully blocked worker pushes, reports once and ends its turn; the lead answers with the ask's status (answered, passed to owner, waiting) and wakes it only with something to act on.
- **D23 Every PR is reviewed by a fresh subagent of the session that built it** (the `code-review` skill: standards, and does it do what the issue and this brief asked) before it merges.
- **D24 Goal and limits.** (The `lead` and `work` skills apply only when D22's team is used.) The goal is v3.1 merged and working. When something is in the way, find another route: read the code, measure, try it locally, add a fallback, or take the reversible option and record why. Ask the owner only when every route is spent, the next step cannot be undone, or it would remove a screen or feature, and say what was tried. What cannot be checked from here (a token's reach, a setting only the live system shows) is tried, not asked: take the reversible step, let the result show, and ask only if it fails. How data is laid out, sized or scheduled is engineering: change it, measure, and record the measurement. Always: no new spending, no lost data, no wider permissions, no orders, nothing private in the public repo, and no removing a screen or feature (turning one off, or dropping what a screen shows, is the owner's to decide, so build the rest and ask).

## Done line for v3.1

All six slices merged; one clean night (every Job green or skipped); D1 reads under 10% and writes under 30% of the daily limits; the five screens match their baselines; then tag `v3.1.0`.
