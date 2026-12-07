---
status: accepted
---
# Public data model: ISIN keys, known-from, year files, one path

Builds on ADRs 0012, 0013 and 0014, which v3 decided but never built.

**Decision.**
- **One stock key.** Every model table keys stocks by ISIN. The master list maps symbols to ISIN, old symbols included, so prices from before about 2010 get one. Symbols appear only in URLs and on screen.
- **Known-from.** Revisable data (results, the master list, calls, events) is append-only by day (a rerun on the same day replaces that day's row), and each row carries `known_from`. Prices stay unadjusted as fetched. A corporate-actions table adjusts them on read.
- **Year files.** Long tables are one parquet file per year. A Job reads only the years it needs and rewrites only the current one. A run downloads each file once into a shared local folder. The model store is a port, with GitHub Releases and a local-folder adapter.
- **One path.** Public data flows model tables → screens and overlays → screen store. The payload copy in the release, and its sent state, are deleted.
- **Many sources, one table.** Each source adapter writes rows tagged with its source. One merge step per kind removes duplicates and writes the main table. For prices the sources are NSE's bhavcopy (SME series included) and BSE's daily file; each row is tagged `exchange`, and the merge keeps NSE's row for a stock and day both priced, so BSE fills only what NSE lacks (#437). The master list tags each instrument with a kind (stock, etf, fund, index) and a board (main, sme, bse).
- **Calls are history.** `stock_call` and `rank` append each day's calls to a `calls` table, one file per date, that the scorecard reads. The D1 calls tables are deleted.
