# Hold: the read-only switch

For data moves only (moving production between Cloudflare accounts, restoring a backup, a risky contract migration).
Routine migrations stay online (expand then contract). The switch lives in the front door, not the database, so it works
when the database is down.

## What it does

- One key, `hold`, in a Workers KV namespace bound to the `stockpilotgn` Pages project as `HOLD`
  (value `{kind, until, why, set_at}`). Every hold has an end time: the key expires in KV and `until` is checked on each request.
- While on: GET and HEAD pass; POST, PUT, PATCH, DELETE answer 503 `{"error":"hold","until":...}`; HTML pages carry a
  banner "Updating, read-only, back in about N minutes".
- `GET /api/hold` (front door, no database) answers `{on, kind, until, minutes}`. The web app shows the banner and
  disables buttons marked `data-write`.
- Automatic: when the App answers with `x-sp-db-limit: 1` (a D1 daily-limit error; `api/src/db/limit.ts`), the front door sets
  a `limit` hold until the next 5:30 am IST (00:00 UTC), pages say "Data paused until 5:30 am IST", writes stop at the door,
  and it clears itself after the reset.

## Turn it on and off

- Admin (owner only): "Hold the app" with minutes (1 to 240), then "Release".
- API: `POST /api/admin/hold` with `{"on":true,"minutes":15,"why":"move"}` or `{"on":false}`. Allowed with
  `Authorization: Bearer $HOLD_KEY` (the move workflow) or an owner session cookie. `minutes` is required and capped at 240.

## One-time setup (owner)

1. Create a KV namespace and bind it to the Pages project `stockpilotgn` (production) as `HOLD`.
2. Add the Pages secret `HOLD_KEY` (16 characters or more).
3. Run the `frontdoor` workflow (dispatch). It deploys `production`, so promote the merge first.
