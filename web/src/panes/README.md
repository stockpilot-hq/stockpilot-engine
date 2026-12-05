# Wiring a pane to real data (copy `panekit/IndicesStrip.tsx`)

1. Read a stored screen: `<Pane<TodayScreen> screen="today" …>` from `web/src/panekit` (`readScreen`, ADR 0020); the answer is checked against `SCREENS` in `contract/src/screens/screens.ts`. A screen that depends on the owner (stars, holdings) wraps its body in `OwnerGate` (`panes/_kit`), which adds the one owner-data call and joins it to the screen by ISIN. Any other route reads through `route={screenRoutes.x}`.
2. Give `updatedAt` (the dataset's IST time; for a day-only `as_of`, pass `${day}T15:30:00+05:30`) and `windowHours`; the chip turns amber past the window. Never invent a time.
3. `Pane` draws loading, empty (`isEmpty`), stale (last answer kept, refresh failed), failed (with Try again) and the calm "updating" state. Do not hand-roll these.
4. Every number gets its plain sentence: use `NumberSlot`, and the shared formatters in `web/src/format.ts` (`money`, `lakh`, `pct`).
5. Words go in your area's `web/src/words/<area>.en.json` and `.bn.json`; English shows where Bengali is missing.
6. The whole screen sits behind `banner.<id>` (the router does it). Put a part of a screen under its own flag with `<Bannered screen="today" section="market">…</Bannered>` and switch it in Admin, Screens.
7. No sample data: a pane with nothing to show says so. `web/src/panes/_kit/pending.ts` holds empty stand-ins for the old sample lists; delete each import as you wire it, and delete the file when none remain.
8. Touch only your pane folder, your words files, and your own route's contract/API files.
