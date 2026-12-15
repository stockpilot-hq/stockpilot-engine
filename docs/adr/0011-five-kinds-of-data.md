# 0011: Five kinds of data; owner data and records are kept, published data is rebuilt

> Note (6 Dec 2026): D1 Parts, the `pointers` run records, the publish door and the `job_runs` queue are gone (v4.1 #429, #432, #451). Published data goes to the screen store (ADR 0020); the kinds and the data rule below stand.

> Note (6 Dec 2026): news is no longer trimmed to 90 days: ADR 0027 keeps every event forever.

**Status:** accepted 30 Nov 2026 for v3.2. Where screen payloads live and are cached is decided in ADR 0019 (proposed; its measurement has not run). ADRs 0012 to 0018 add the layered, point-in-time model. Replaces 0010, which extended 0008 and 0009 and is deleted with them.

**Context.** ADR 0010 named four kinds (shared daily, near-live, per person, controls). It said where each lives but not what happens to it when its shape changes or a Job reruns, and it kept shared data in two stores. Production has no users yet (`AGENTS.md`, "Stage: pre-release"), so the data rule can be stated plainly: what a person gave us and what we said on a day is kept; whatever a Job computes is rebuilt.

**Decision.** Every dataset and table is one of five kinds. The kind decides storage, how its shape changes, and whether a rerun may replace it.

| Kind | Examples | Lives in | Changes by |
|---|---|---|---|
| Owner data | watchlist, marks, holdings, trades, settings | D1 small rows, indexed | plain one-step migration; never wiped |
| Record | calls, call scores, model analyses, postmortems | D1 small rows, indexed | plain one-step migration; never wiped |
| Price history | `stock_history` | D1 | left as it is; its Job refills it gradually if its shape ever changes |
| Published data | stock list, facts, history, lists, news | D1 Parts keyed `(dataset, run, part)`, each under 200 KB | rerunning the Job; a migration that drops its old table just drops it |
| Controls | flags, Job health | KV | by key |

News is published data: it keeps 90 days inside its Part. `record_runs` (one summary row per nightly scoring run) is published data too; the scores themselves are the record, now in the model store's `call_scores` files (ADR 0024).

**Owner data tables:** `watchlist`, `not_now`, `never_show`, `mark_seen`, `holdings`, `trades`, `kite_syncs`, `document_trades`, `corporate_actions`, `action_terms`, `fidelity_holdings`, `fidelity_lots`, `uploads`, `upload_status`, `feedback`, `money_budgets`, `money_mix`, `layout`.

**Record tables** (calls and their scores moved to the model store's history in v4, ADR 0024; the D1 tables were copied there, then dropped): `analyse_calls`, `fund_analyse_calls`, `postmortems`, `news_impact`, `news_judged`, `bench_reports`, `long_term_marks`, `fund_call_days` (the fund calls shown each night, one row per fund per night; kept from the night the old store was dropped on).

The lists above are `OWNER_TABLES` and `RECORD_TABLES` in `contract/src/core/kinds.ts`. A test (`api/migrate/data-rule.test.ts`) fails if any migration drops, renames or empties a table on them, and if a listed table does not exist after all migrations have run. Adding an owner or record table means adding it to the list in the same change.

`uploads` holds a statement's pieces only until the Documents Job has read them (the Job deletes them, #368); `upload_status` is the answer the page polls.

**Migrations.** One plain, forward-only runner (`api/migrate/run.ts`) applies pending migrations in name order, each once. There is no expand step, no contract step, no backup gate and no deploy decision. The runner does not judge a migration; the data rule test does.

**Why Parts in D1 (unchanged from 0010).** D1 counts one row however large it is, so a 150 KB Part costs one row read. No new service, no card. KV allows only 1,000 writes a day. Worker static assets would tie data to deploys. The edge cache is documented for custom domains and the app runs on `workers.dev`, so the design must be cheap with no cache.

**Consequences.** A screen open costs a few rows. A night's publish writes Parts, not tens of thousands of rows. Parts must stay under 200 KB because the Worker has 10 ms of CPU per request. Computed data is never migrated; owner data and records are never rebuilt, so a record that lives only in a computed store must be moved to a kept table before that store is dropped (#306). To drop a table, use `DROP TABLE` (0 rows written), never `DELETE`.

**The publish door (#306).** It takes Parts and files, and ends a run with `finish`, which checks the run and moves the dataset's run record (`pointers`: run, previous run, date, row count, file, summary) in one write. There is no row store: `dataset_rows`, `held_rows` and `runs` are dropped, and so is every table a Job used to fill before Parts (`calendar`, `facts`, `funds`, `fund_holdings`, `fund_calls`, `list_rows`, `market_health`, `news_items`, `universe`, `stocklist` and the `*_runs` tables). A run's own summary (a night's calls written, the history window) is the run record's `summary`. The Parts of the current and the previous run are kept; older ones go with the next finish. Flags live in KV only, and Parts have no second copy in KV.

**Records found only in the old store (#294 inventory), and where they went.** Documents trades: the Job writes `document_trades` through the ingest door; rows still staged were copied by trade key. Fund calls: new record table `fund_call_days`, written by the Funds Job after each night's publish; the two nights the old store held were copied. Lists: published data. A list is a view of the calls and the screen, and the calls that were shown are in `calls`; if the owner wants past lists, a `list_history` record table is a later, small addition. News items: published data (90 days in the Part); the judgements stay valid on their own columns.

**Dropped as dead.** `trade_tags`, `nightly_notes`, `smallcase_orders` and `archived_days` had no reader and no writer anywhere in the code, and nothing ever inserted a row, so none held owner data or a record. One plain migration dropped them. `auth_links` and `whatsnew_seen` were on the same list but are read and written by the sign-in and what's-new routes, so they stay.
