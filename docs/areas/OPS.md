# Area OPS: admin backend, feedback cron

Status: building

## Done
- Feedback cron duty: merged earlier (`api/src/schedule/duties.ts`, `checks/C-116-3.test.ts`).

- Admin pane: `web/src/panes/admin/index.tsx` (Needs you, switches, Recompute, freshness, runs with Try again, Problems from `/api/admin`, usage), words `web/src/words/admin.{en,bn}.json`, test `web/src/panes/admin/admin.test.tsx`.

## Next
- [ ] Admin: a preview e2e for C-099-1 / C-106-2 / C-104-1 needs the owner's prototype review; layout editor not built (route exists).
- [ ] Bridge check (#238): the bridge source is not in this repo, and a live probe would send a sign-in mail; needs the owner's run.

## Decisions
- Chapter 2: merged main, rechecked; every item left under Next needs the owner (prototype review, bridge run, private-repo word), so no code was added.

## Blocked
- private run: bridge-matches-source (#238) send one sign-in from the preview and confirm the mail arrives.

Chapter end: 1
Chapter end: 2
