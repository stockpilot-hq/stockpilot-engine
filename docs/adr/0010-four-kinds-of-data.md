# 0010: Four kinds of data; shared daily data is published as parts

**Status:** accepted 29 Nov 2026 for v3.1. Supersedes 0008 and the data-storage parts of 0009.

**Context.** v3 stored the nightly datasets as thousands of small JSON rows in D1 (`dataset_rows`) and queried them with `json_extract` on every screen open. D1's free tier bills rows read (5,000,000 a day) and rows written (100,000 a day), whatever a row's size. Two days running, the stock-list lookups alone read about 15 million rows and every screen returned 503. ADR 0008 had already said bulky data should not live as rows; v3 drifted from it because no rule said which kind of data goes where.

**Decision.** Every dataset is one of four kinds, and the kind decides storage and reads:

| Kind | Examples | Lives in | Read |
|---|---|---|---|
| Shared daily | stock list, facts, history, calls, lists, ranks | D1 as parts: a few JSON rows per dataset, keyed `(dataset, run, part)`, each under 200 KB | 1 to 3 rows per screen open; Worker memory cache |
| Near-live | news | D1 small rows, 90 days | by key and time |
| Per person | holdings, watchlist, marks, feedback, settings, call history | D1 small rows, indexed | by key |
| Controls | release pause, flags, health | KV | by key |

**Why parts in D1, not files or R2.** D1 counts one row however large it is, so a 150 KB part costs one row read. No new service, no card. KV allows only 1,000 writes a day (too few for per-stock data). Worker static assets would tie data to deploys. The edge cache is documented for custom domains, and our app runs on `workers.dev`, so the design must be cheap with no cache at all.

**Consequences.** A screen open costs a few rows instead of thousands; a night's publish writes tens of rows instead of tens of thousands. Parts must stay under 200 KB, because the Worker has 10 ms of CPU per request to parse them. A CI test on a full-size seed keeps each screen under 300 rows read (brief D11).
