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
- Owner data (watchlist, holdings) never enters a stored screen; Jobs hold none. It comes from its own small call (`GET /api/owner-data`). For the screens a person tracks a small part of (Today, Watchlist, marks), the Worker narrows the stored screen to that owner per request (`GET /api/my/screen/:name`, `private, no-cache`): it keeps the stocks they hold, watch or hid, and drops what no list draws. The Worker only filters; it composes no public data. Every other screen is read as built, and the client filters it by the owner's data.
- One v4 ticket measures cold and warm opens on production (about 20 requests from a GitHub runner, then D1 analytics once) and records the numbers here.

**Consequences.** A warm open reads no D1 rows; a cold open reads at most 1. A published run writes only the screens whose content changed since the run before (#502), under its own run key, then the overlays and the run pointer. The pointer names the newest run and, in `screens`, the run whose address holds each screen now (`{"run":"r2","screens":{"market":"r1","today":"r2"}}`); a reader asks for a screen at `screenRun(pointer, name)`, and a pointer without the list holds every screen at `run`. A screen that did not change keeps its older immutable address, so a browser keeps its cached copy across runs. KV costs one write per changed screen plus the prices overlay and the run pointer: the first run of a day rewrites nearly every stock shard (their heads move daily), about 40 at 32 stock shards, about 136 at 128 (#435), about 200 at 192 (#426, the count now); a rerun of identical data writes none (about 3 when one screen changed); the free limit is 1,000 a day. Moving cloud means writing one new adapter.

**Quota guard (#515): removed (#647).** The write door (ADR 0029) counts and limits KV writes now; the Python guard, its usage adapters and the Worker's `kv-usage` route are gone.

## Measurement (#415)

The production measurement (`measure.yml`, #415) is removed (#647): no session or workflow reads production. The measured cold-read test (`api/src/budget.test.ts`) is the one D1 gate.

**Numbers: to be filled from the dispatched run** (cold and warm ms and bytes per open, one stock shard's bytes, D1 rows and KV operations of the window and the day). The shard count is 192 (`config/screens.json`; 128 until #426): with the full price history 128 shards ran over the content check's 3 MB (a shard held about 46 stocks of about 50 KB of chart each, and the hash put up to 61 in one). Each stock's chart is now bounded (260 daily candles, 250 days of weekly, monthly before; index closes whole numbers), so a stock weighs at most about 50 KB at any age, and `py/tests/platform/test_shard_size.py` holds the largest shard of a 30-year panel to 70% of the limit. 128 cannot reach that share even with the index lines out of every stock; moving the Nifty and sector lines into one shared section (21% of the bytes) would let a later change go back to fewer shards. Change the count in `config/screens.json`: the Jobs and the Worker follow. A bigger count costs one KV write per shard per published run: 192 shards and the 8 other screens, overlays and the pointer are about 200 writes a run, against the free 1,000 a day.
