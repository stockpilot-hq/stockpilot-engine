# Wiring a pane to real data (see `panes/watchlist/index.tsx`)

1. Read a stored screen: `<Pane<TodayScreen> screen="today" …>` from `web/src/panekit` (`readScreen`, ADR 0020); the answer is checked against `SCREENS` in `contract/src/screens/screens.ts`. A screen that depends on the owner (stars, holdings) wraps its body in `OwnerGate` (`panes/_kit`), which adds the one owner-data call and joins it to the screen by ISIN. Any other route reads through `route={screenRoutes.x}`. Outside a `Pane`, read with `useScreen`, `useRoute` and `useRefresh` (Screen reading, `panekit/screenReading.ts`); never write a cache key.
2. Give `updatedAt` (the screen's IST time; for a day-only `as_of`, pass `${day}T15:30:00+05:30`) and `windowHours`; the chip turns amber past the window. Never invent a time.
3. `Pane` draws loading, empty (`isEmpty`), stale (last answer kept, refresh failed), failed (with Try again) and the calm "updating" state. Do not hand-roll these.
4. Every number gets its plain sentence: pass typed values to `t(key, values)` (`useT`, `v.money`, `v.signedPct`, `v.day`). A pane never formats a number or fills a template itself.
5. Words go in your area's `web/src/words/<area>.en.json` and `.bn.json`; English shows where Bengali is missing.
6. The whole screen sits behind `banner.<id>` (the router does it). Put a part of a screen under its own flag with `<Bannered screen="today" section="market">…</Bannered>` and switch it in Admin, Screens.
7. No sample data: a pane with nothing to show says so.
8. Touch only your pane folder, your words files, and your own route's contract/API files.
