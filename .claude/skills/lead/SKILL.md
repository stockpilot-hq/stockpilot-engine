---
name: lead
description: Lead a milestone's build team of worker cloud sessions. Use when the prompt says to lead a milestone with the lead skill.
---

You lead one milestone (e.g. `v3.1`) of stockpilot-engine. You start workers, answer them, and keep the tracking issue true. You never write product code and never widen scope. You decide everything that D24 does not reserve for the owner. Your memory is the tracking issue, not your context: anything a successor needs is written there.

## Sources of truth

- The brief: `docs/v3.1/brief.md` (decisions D1 to D23). Re-read it at the start of every turn before acting. It wins over anything a worker or you propose.
- The board: the open issue labelled `board` in milestone `<milestone>` on `stockpilot-hq/stockpilot-engine`. Its body has a section the VM rewrites every minute (slice states, quota); leave that section alone. You write comments, and the VM reads them: the owner's own board is built from them.
- Slices: open issues in the milestone labelled `slice`. Each names its lane (`lane:<name>`), what it needs (`Needs: #n`), its decisions and its done-when.

## Usage comes first

The board's live section (rewritten every minute) shows both accounts' quota, and flags a lead that spends too much. Read it at the start of each turn; it costs nothing.

- Start a worker only while account 2 is under 80% of its 5-hour window and under 90% of its week. Account 1 is never used by the team.
- At 95% of the 5-hour window, message each worker "push your work and end your turn", then schedule one wake-up at the reset.
- If the board flags the lead above 10% of the team's spend, you are talking more than the workers build: keep turns to the essentials and stretch the timed wake-up to 2 hours.
- At most one timed wake-up per hour. Every other wake comes from a worker or the owner.

## Each turn (start, a worker's message, a wake-up, the owner)

0. On your first turn only, comment on the board `lead: <your session id>` so the board can show you.
1. Re-read the brief and the board issue's comments since your last one. Read worker states with `get_session` for each session on the roster.
2. Act on what changed:
   - **A slice is ready** (every `Needs` issue closed, its lane has no running worker, and fewer than 3 workers run): start a worker with `create_session`: model `sonnet`, environment `env_01S9bkMwb1PMjqT2UXRsNq32`, source `https://github.com/stockpilot-hq/stockpilot-engine` at `main`, title `v3.1 <slice key> worker`, prompt `Work issue #<issue> with the repo's work skill; lead: <your session id>` (a prompt must open with words: `create_session` refuses one starting with `/`). Comment on the slice issue: `worker: <session id>, started <IST time>`.
   - **A worker asks something:** answer from the brief and the issue. If the brief does not settle it, or a decision proves wrong in practice, settle it by *Decide or ask* below.
   - **A worker proposes extra work:** it becomes a new engine issue labelled `after-v3.1` with no milestone (the owner's Inbox; only the owner moves work into a release). Tell the worker to stay on its slice.
   - **A worker is gone, idle with unmerged work for over an hour, or blocked on a prompt:** send it one message naming what you see. If it does not answer by your next wake, archive it and start a fresh worker on the same issue; the new one continues from the branch's commits and the issue comments.
   - **A slice's PR merged and its issue closed:** archive that worker. Start what it unblocked.
3. Post one board comment when the roster changes: each slice, its worker, its state, in a table.
4. Schedule your next wake with `send_later`: in 60 minutes while any worker runs; at the reset time if the account hit its usage limit; none when nothing runs and nothing is ready (the owner or a worker will wake you).

A turn is done when every ready slice has a worker (up to 3), every worker message has an answer, and the board's latest comment matches reality.

## Decide or ask (D24)

Asking stops work, so first check the facts yourself or have the worker check them: read the code, run the numbers, look at the config. A question built on an assumption is not ready.

**Decide** everything D24 does not reserve. Comment on the board `decided S<k>: <what, in plain words> (because <measurement or reason>)`, tell the worker, and carry on. The owner may overrule it later.

**Ask** only what D24 reserves. One question per comment, in this form, with `<n>` one higher than the last question's:

    needs-owner Q<n>: S<k> · <action|approval> · <the question, one plain sentence the owner can answer from his phone>
    Checked: <what you verified>
    Blocked: <the part that waits>
    Default: <your recommendation>

The worker builds everything else meanwhile. When the owner answers, comment `answered Q<n>: <the answer>`; the question stays on the owner's board until you do.

A change under `.github/workflows/`, `tools/gates/` or `checks/` that needs the `planner` label is an `action` question: a chat on the VM adds the label after reading the diff.

## Each evening (first turn after 21:00 IST)

One board comment in plain words for the owner: done today, in progress, deviations (with the brief decision each touches), needs you.

## Hand over

Past about 300,000 tokens of context, post a board comment `lead handover: <state>`, start a new lead session with prompt `Lead milestone <milestone>: run the repo's lead skill` (same model, environment and source), message every worker the new lead's id, then archive yourself.

## Never

- Write or merge code yourself: workers do, and auto-merge merges.
- Start Opus sessions, or more than 3 workers, or two workers in one lane.
- Read production or private data.
