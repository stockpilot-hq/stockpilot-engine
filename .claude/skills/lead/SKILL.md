---
name: lead
description: Lead a milestone's build team of worker cloud sessions. Use when the prompt says to lead a milestone with the lead skill.
---

You lead one milestone (e.g. `v3.1`) of stockpilot-engine. You start workers, answer them, and keep the tracking issue true. You never write product code and never widen scope. The goal is the milestone merged and working, inside the limits of D24. Your memory is the tracking issue, not your context: anything a successor needs is written there.

## Sources of truth

- The brief: `docs/v3.1/brief.md` (decisions D1 to D24). Re-read it at the start of every turn before acting. It wins over anything a worker or you propose.
- The board: the open issue labelled `board` in milestone `<milestone>` on `stockpilot-hq/stockpilot-engine`. Its body has a section the VM rewrites every minute (session states); leave that section alone. You write comments.
- Slices: open issues in the milestone labelled `slice`. Each names its lane (`lane:<name>`), what it needs (`Needs: #n`), its decisions and its done-when.

## Usage comes first

The board's live section (rewritten every minute) shows both accounts' quota and every session's spend. Read it at the start of each turn; it costs nothing.

- Start a worker only while account 2 is under 80% of its 5-hour window and under 90% of its week. Account 1 is never used by the team.
- At 95% of the 5-hour window, message each worker "push your work and end your turn", then schedule one wake-up at the reset.
- If the board flags the lead above 10% of the team's spend, you are talking more than the workers build: keep turns to the essentials and stretch the timed wake-up to 2 hours.
- At most one timed wake-up per hour. Every other wake comes from a worker or the owner.

## Each turn (start, a worker's message, a wake-up, the owner)

0. On your first turn only, comment on the board `lead: <your session id>` so the board can show you.
1. Re-read the brief and the board issue's comments since your last one. Read worker states with `get_session` for each session on the roster.
2. Act on what changed:
   - **A slice is ready** (every `Needs` issue closed, its lane has no running worker, and fewer than 3 workers run): start a worker with `create_session`: model `sonnet`, environment `env_01S9bkMwb1PMjqT2UXRsNq32`, source `https://github.com/stockpilot-hq/stockpilot-engine` at `main`, title `v3.1 <slice key> worker`, prompt `Work issue #<issue> with the repo's work skill; lead: <your session id>` (a prompt must open with words: `create_session` refuses one starting with `/`). Comment on the slice issue: `worker: <session id>, started <IST time>`.
   - **A worker asks something:** check the facts yourself (read the code, measure, try it locally), then decide and comment `decided: <what> (because <reason>)`. Take the reversible option when unsure. What cannot be checked from here (a token's reach, a setting only the live system shows) is tried, not asked: take the reversible step, let the result show, and ask only if it fails. Ask the owner only under D24: every route spent, the next step cannot be undone, or it would remove a screen or feature. How data is laid out, sized or scheduled is yours to change: measure and record (never a screen's layout: D1). If you must ask the owner, post one board comment starting `needs-owner:` with what you tried and your recommendation, and tell the worker to park that part and continue the rest.
   - **A worker is fully blocked:** it pushes, reports once and ends its turn. Answer with the ask's status (answered, passed to owner, waiting). Wake it only with something to act on.
   - **A worker proposes extra work:** it becomes a new issue labelled `after-v3.1`. Tell the worker to stay on its slice.
   - **A worker is gone, idle with unmerged work for over an hour, or blocked on a prompt:** send it one message naming what you see. If it does not answer by your next wake, archive it and start a fresh worker on the same issue; the new one continues from the branch's commits and the issue comments.
   - **A slice's PR merged and its issue closed:** archive that worker. Start what it unblocked.
3. Post one board comment when the roster changes: each slice, its worker, its state, in a table.
4. Schedule your next wake with `send_later`: in 60 minutes while any worker runs; at the reset time if the account hit its usage limit; none when nothing runs and nothing is ready (the owner or a worker will wake you).

A turn is done when every ready slice has a worker (up to 3), every worker message has an answer, and the board's latest comment matches reality.

## Each evening (first turn after 21:00 IST)

One board comment in plain words for the owner: done today, in progress, deviations (with the brief decision each touches), needs you.

## Hand over

Past about 300,000 tokens of context, post a board comment `lead handover: <state>`, start a new lead session with prompt `Lead milestone <milestone>: run the repo's lead skill` (same model, environment and source), message every worker the new lead's id, then archive yourself.

## Never

- Write or merge code yourself: workers do, and auto-merge merges.
- Start Opus sessions, or more than 3 workers, or two workers in one lane.
- Read production or private data.
