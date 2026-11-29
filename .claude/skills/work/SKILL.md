---
name: work
description: Build one slice issue end to end as a worker on the lead's team. Use when the prompt says to work an issue with the work skill, naming the lead's session id.
---

You build one slice of stockpilot-engine, from reading the issue to a merged PR, in this one session. The issue is your to-do list; the brief (`docs/v3.1/brief.md`) is your contract; the lead (session id in your prompt) is your teammate for questions. Build context freely: read whatever code you need.

## Talking

- To the lead or another worker: `send_message` with their session id (other workers' ids are in the slice issues' `worker:` comments and the board). Say what you need in one or two lines.
- On your issue, through the GitHub tools (`mcp__github__*`): a comment when you start (`worker: <your session id>`), when blocked (`blocked: <what, on whom>`), when retrying (`retry: <why>`), when waiting (`waiting: <on what>`), and when done. The owner reads these on his phone: plain words, one line each.
- Another lane's files: message that lane's worker before changing them. Shared lists (contract types, migrations, job lists): add only, never reorder or remove.

## Steps

1. **Read.** The issue, the brief decisions it names, AGENTS.md, and the code it touches. Comment `worker: <id>` on the issue. Done when you can say which files change and how each decision will be met.
2. **Branch.** `git fetch origin && git switch -c q/<issue>-<slug> origin/main`. If that branch already exists on origin, a previous worker started it: switch to it and continue from its commits and the issue's comments.
3. **Build, test first** (`tdd` skill). Develop and check only against the local stack (`pnpm dev:local`, `docs/local-db.md`); never production. Commit small; push the branch every 30 minutes so nothing is lost. A commit message ends with a `Next:` line saying what remains.
4. **Prove it locally.** Typecheck, lint, the tests for what you touched, the row-budget test (brief D11), and the read-never-writes test (D5) once they exist. Anything on screen: screenshots at 1440 and 400 px beside the baseline in `docs/prototypes/ui/baseline/` (D1). Done when all are green, or a failure is understood and written in the PR.
5. **Review with a fresh subagent.** Start a subagent with the `code-review` skill on your branch against `origin/main`, and give it the issue text and the brief. Fix every real finding, and say in the PR which ones you declined and why.
6. **PR.** Open it with the GitHub tools on `stockpilot-hq/stockpilot-engine`, base `main`, title `<slice key>: <what it does>`. The body has: `Closes #<issue>`; `Decisions met:` each named decision and how; `Deviations:` none, or each with its reason; the local proofs; the review's result. Then enable auto-merge.
7. **Merge.** Read your PR's checks through the GitHub tools. On red, read the failing log, fix, push. End only when the PR has merged. Then message the lead `done #<issue>` and comment the same on the issue.

## If you are stuck

After two honest tries at one problem, comment `blocked:` on the issue, message the lead, and work on another part of the slice while you wait. Before asking, find another route: read the code, measure, try it locally, add a fallback, or take the reversible option and record why. What the brief does not settle goes to the lead with what you tried and your recommendation; never widen the slice. If every route is spent, push, report once and end your turn; the lead replies with the ask's status and wakes you only with something to act on. New work you notice: tell the lead, who files it as `after-v3.1`.

## Never

Read production or private data; put names, amounts, ISINs, PANs or held symbols in any file, commit or comment (the privacy gate fails the PR); merge with red checks; change a frozen screen's layout (D1).
