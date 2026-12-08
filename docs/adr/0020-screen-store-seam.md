---
status: accepted
---
# Screens are served from a store seam at run-keyed addresses

Supersedes ADR 0019.

**Context.** The Cache API works only on custom domains, and `workers.dev` has none, so ADR 0019's probe would not hit. R2 needs a payment method. A cold Today open ran about 2N + 7 D1 statements because the Worker built screens per request. The owner wants no cloud to be load-bearing.

**Decision.**
- Jobs build each public screen once per run. The Worker stores it through one **screen store** port: `put(key, bytes)` and `get(key)`. There are three adapters: Workers KV (live), D1 (fallback) and in-memory (tests).
- Keys and URLs include the run (`screen:<run>:<name>`, `/api/screen/<run>/<name>`), so a stored screen never changes. Responses carry `Cache-Control: public, max-age=31536000, immutable`.
- A tiny latest-run pointer is served with `no-cache` and `ETag`. The client reads it first.
- Owner data (watchlist, holdings) never enters a shared screen. It comes from its own small call, and the client filters the screen.
- One v4 ticket measures cold and warm opens on production (about 20 requests from a GitHub runner, then D1 analytics once) and records the numbers here.

**Consequences.** A warm open reads no D1 rows; a cold open reads at most 1. A published run writes only the screens whose content changed since the run before (#502), under its own run key, then the overlays and the run pointer. The pointer names the newest run and, in `screens`, the run whose address holds each screen now (`{"run":"r2","screens":{"market":"r1","today":"r2"}}`); a reader asks for a screen at `screenRun(pointer, name)`, and a pointer without the list holds every screen at `run`. A screen that did not change keeps its older immutable address, so a browser keeps its cached copy across runs. KV costs one write per changed screen plus the prices overlay and the run pointer: the first run of a day rewrites nearly every stock shard (their heads move daily), about 40 at 32 stock shards, about 136 at 128 (#435), about 200 at 192 (#426, the count now); a rerun of identical data writes none (about 3 when one screen changed); the free limit is 1,000 a day. Moving cloud means writing one new adapter.

**Quota guard (#515).** Before writing, the publish reads today's KV writes from Cloudflare analytics (the `KvUsage` port: the GraphQL adapter takes the same `kvOperationsAdaptiveGroups` look as `measure.yml`; a fake is the test fixture) and holds itself when those plus the planned writes would pass 90% of the 1,000. A held run stays green, writes and remembers nothing, and its summary says `held: quota, resets in X h` (the quota resets at 00:00 UTC); the next run publishes in full. An unreadable usage does not hold the publish; the summary says the quota was not checked. A run holding the read-only `CF_ANALYTICS_TOKEN` and `CF_ACCOUNT_ID` reads analytics directly (`CloudflareKvUsage`); a workflow, which holds only the door key, asks the Worker's signed `GET /api/ingest/kv-usage` (`DoorKvUsage`), which reads the same analytics with its own token. With neither, nothing is checked. The content check runs before the publish: a failed check writes nothing.

## Measurement (#415)

`measure.yml` (dispatch only, main only, account2 environment) makes 16 requests: the run pointer, the four tabs, one stock shard and the prices overlay, each cold then warm; the pointer's warm read is conditional on its ETag. It then looks once at D1 and KV analytics (the measurement window and the last 24 hours) and fails if the window used 100 D1 rows or more, a stored screen is not immutable, or the last 24 hours passed a total in `config/daily-budget.json`. It calls no owner route and prints no body. Needs `CLOUDFLARE_API_TOKEN` with Account Analytics: Read.

**Numbers: to be filled from the dispatched run** (cold and warm ms and bytes per open, one stock shard's bytes, D1 rows and KV operations of the window and the day). The shard count is 192 (`config/screens.json`; 128 until #426): with the full price history 128 shards ran over the content check's 3 MB (a shard held about 46 stocks of about 50 KB of chart each, and the hash put up to 61 in one). Each stock's chart is now bounded (260 daily candles, 250 days of weekly, monthly before; index closes whole numbers), so a stock weighs at most about 50 KB at any age, and `py/tests/platform/test_shard_size.py` holds the largest shard of a 30-year panel to 70% of the limit. 128 cannot reach that share even with the index lines out of every stock; moving the Nifty and sector lines into one shared section (21% of the bytes) would let a later change go back to fewer shards. Change the count in `config/screens.json`: the Jobs and the Worker follow. A bigger count costs one KV write per shard per published run: 192 shards and the 8 other screens, overlays and the pointer are about 200 writes a run, against the free 1,000 a day.
