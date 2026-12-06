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

**Consequences.** A warm open reads no D1 rows; a cold open reads at most 1. A published run writes every screen again under its own run key (the Worker does not skip an unchanged one), so KV costs one write per screen plus the overlay and the run pointer: about 40 at 32 stock shards, about 136 at 128 (#435), once a day on the morning run, none when no screen changed; the free limit is 1,000 a day. Moving cloud means writing one new adapter.
