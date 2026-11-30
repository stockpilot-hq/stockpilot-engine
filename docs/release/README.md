# Release branches

`release/<N>-<slug>` branches carry the work of one v3 release issue. The session that owns the spec merges its PR when CI is green (auto-merge through the merge queue), and merging to `main` deploys: `promote` (and, on account 2, its `deploy-account2` job) uploads, waits for the commit to be live and runs one smoke check. A red smoke rolls back. No owner step is involved. Sessions leave their notes in commit messages, ending with a `Next:` line, and mark a blocked issue with a commit whose message starts with `STUCK:`.

## What the smoke judges

Two smokes exist, and both judge only the version that just went live, never what an earlier version left behind.

- The deploy step's smoke (`promote.ts smoke`): the status answers and reports the deployed commit. A database that refuses is amber, not red; a version still mid-deploy is pending, not a verdict. A red is judged twice, 30 seconds apart, and only one that holds rolls back.
- The watcher's smoke (every 15 minutes, in the version's first hour): a part is red only if it beat red on the live version, or was due after the live version went live and has not beaten. A beat stored before the version's first request (a failed `check_runner` beat from the last run, a part already overdue before the deploy such as the retired `duty.scheduler`) never counts. Spec-trace checks (`checks/C-*`) are never judged: they open issues, they do not roll back. A red seen while the deploy is still running, or one gone on the second run, rolls nothing back. A database that refuses reads is not a red version.

## Release pause: switched off

The owner switched it off on 30 Nov: it comes back with the Admin screen's spec, not before. `RELEASE_PAUSE_ON` (`contract/src/core/flags.ts`) is false, so nothing sets or reads the pause, its two routes answer 410, and Admin shows no switch. The decision step in `promote.yml` and `deploy-account2.yml` is commented out: every green `main` deploys, whatever the live version says. The `release-pause` workflow is removed (git history keeps it). Build no ticket on the pause until then.

No workflow on a timer reads production (`tools/gates/workflow_triggers.py`).
