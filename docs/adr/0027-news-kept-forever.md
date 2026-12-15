---
status: accepted
---
# News is kept forever, with its source kind and region

**Context.** ADR 0011 said news is published data that keeps 90 days inside its Part. Parts are gone (ADR 0020, 0024): news lives in the append-only `events` model table (ADR 0025), a release asset that costs no database rows. v4.1 adds world sources, ranking by source kind, and browsing by day and by stock, which need every past item.

**Decision.**
- The `events` table keeps every item. There is no trim of any age. This changes ADR 0011's 90-day news window; its other rules stand.
- The one age rule left is about feeds, not the table: a fresh report more than 90 days older than the newest report of the run comes from a stale feed and is not taken in (`STALE_FEED_DAYS`).
- Each event carries `source_kind` (`filing`, `wire`, `blog`; the best kind among its sources) and `region` (`india`, or `world` when no Indian source told it). Ranking weights (filing 3, wire 2, blog 1) and the sections (your stocks, Indian market, world) read these two columns.
- Code decides what Haiku reads: Indian news, and world news that names a listed stock. World news naming none stays untagged.

**Consequences.** The table grows by a few hundred rows a day, in one parquet asset; a reader that needs a window filters by `published_at`. Rows written before these columns read as empty and are treated as Indian wire stories or filings.

**Browsing (#458).** Past news is read from overlays, not the market screen: `news-days` lists the days that hold news, `news.<YYYY-MM>` holds one month (its days, every story of each, faded as at the day's end, so a finished month is written once; by month since #650). A stock's `news` section carries up to 40 stories of the last 180 days; anything older is found by day.
