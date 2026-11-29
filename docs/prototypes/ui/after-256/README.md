# After #256: the database refuses every query (local stack)

`pnpm shots:local docs/prototypes/ui/after-256 --refusing`: the local app copies the seeded Parts to the controls KV, then
refuses every database query (as at the daily limit). Today, Watchlist, Worth following, Portfolio and Funds at 1440 and
400 px.

- Today, Watchlist: title, the grey "as of" line from the KV copy's time, and "Some data is paused until 5:30 am".
  Their lists are per-person or call data, which needs the database and is never copied to KV.
- Worth following: the same, because the local seed holds its lists as table rows, not as a Part (production publishes the Part,
  and the route test shows its rows drawn from the KV copy).
- Portfolio, Funds: title and "Some data is paused until 5:30 am", no error.
