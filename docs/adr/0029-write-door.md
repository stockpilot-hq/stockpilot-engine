---
status: accepted
---
# The write door owns the day's KV budget

**Context.** Three things claimed to know the KV budget and disagreed: a hand-typed ledger, a Python quota guard that estimated each publish alone, and the measured cold-read test for D1. Flag writes and run requests bypassed the guard, and a day could still pass the limit (7 Dec).

**Decision.**
- **One writer.** The screen store's put route (`/api/screens/put`) is the only code that writes Workers KV, for screens, pointers, overlays, flags and run requests. Flags and run requests call the same door inside the Worker. A test scans the Worker's source for any other `put`.
- **The count lives in D1,** table `kv_writes`, one row per quota day (00:00 UTC, 5:30 am IST) and key kind. The door bumps the row in the same request as a put that landed, so counting spends no KV write and costs about as many D1 writes a day as KV writes. A held put counts nothing. Cloudflare's analytics is no longer read for KV writes.
- **Key kinds and priority.** A kind is held once the day's total would pass its share of the 1,000-write limit; the table `HELD_PAST` in `api/src/screenstore/door.ts` is the one place a key kind chooses its priority.
  - Always written: `pointer` (the run pointer), `today`, `bundle` (the every-stock bundle), `flag`, `request`.
  - `shard` (a `stock-NN` screen) and `screen` (every other screen or overlay): held past 85%.
  - `calls` (the calls overlay): held past 70%.
  - `archive` (a news archive month and `news-days`): held past 50%.
- **A held put is an answer.** The route answers 200 with `{"refused": <key>, "kind": <kind>}`. The Python sender counts them per run; the publish keeps held content out of what it remembers as sent (a held screen is not placed in the run pointer, a held overlay's hash is not recorded), so the next run sends it again; the Job reports partial (amber) with "N writes held".
- **Admin's Limits card** shows the door's count, the limit and the share by key kind. It is read from D1, so it shows even when analytics cannot be read; the other meters keep reading analytics.
- **Fast and slow shard content.** Slow content stays in the stock shard: facts, results, risks, history and anything that changes at most weekly. Fast content (the head, the call's verdict and chance, the as-of day) moves to the every-stock bundle, written once a run, so a stock's shown price, call and chance have one source. The stock pane and list rows join the bundle by stock id. The bundle line holds the last close, the close before, the delivery share, the price day and the call's word, chance and day; the shard keeps the rest of the head and of the call. The shard no longer carries the stock's call history: the bundle's call word is the one the Worker's portfolio overview reads.

- **A price-only day still rewrites the stock shards, by decision (15 Dec).** `test_a_price_only_day_changes_a_shard_only_in_the_sections_that_follow_the_price` pins what moves in a shard when only the price moved: the chart (a new candle, and one weekly fold shifts), the call's range, levels and sentences, the rank (a place among every stock), the results' price-to-earnings, and the news and results day stamps. Each of those is fast by nature, not by stamp, so dropping the stamps alone saves no write. Moving them to the every-stock bundle would make it about 3 KB a stock (a call is 1.6 KB, mostly bilingual sentences; five chart candles 0.7 KB) against 0.15 KB now, some 17 MB for the 5,900 stocks, and every list and pane would download it. The shards stay as they are: with one publish a run, a weekday is about 200 shard-and-screen writes from the morning run plus the 15-minute overlays, inside the spec's 400. A later spec may split the daily sections into a few daily shards (about 24) if measurement shows the day passing 40%.

**Consequences.** Supersedes the ledger part of ADR 0026 (its "50% of a free limit" target stays, and the per-ADR drift checks stay). A new key kind picks its priority once, in `HELD_PAST`. The Python quota guard, the ledger and the production measurement tool are redundant and are deleted by their own ticket.
