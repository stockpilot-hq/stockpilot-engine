# 0011: Five kinds of data; owner data and records are kept, published data is rebuilt

**Status:** accepted 30 Nov 2026 for v3.2. Replaces 0010, which extended 0008 and 0009 and is deleted with them.

**Context.** ADR 0010 named four kinds (shared daily, near-live, per person, controls). It said where each lives but not what happens to it when its shape changes or a Job reruns, and it kept shared data in two stores. Production has no users yet (`AGENTS.md`, "Stage: pre-release"), so the data rule can be stated plainly: what a person gave us and what we said on a day is kept; whatever a Job computes is rebuilt.

**Decision.** Every dataset and table is one of five kinds. The kind decides storage, how its shape changes, and whether a rerun may replace it.

| Kind | Examples | Lives in | Changes by |
|---|---|---|---|
| Owner data | watchlist, marks, holdings, trades, settings | D1 small rows, indexed | plain one-step migration; never wiped |
| Record | calls, call scores, model analyses, postmortems | D1 small rows, indexed | plain one-step migration; never wiped |
| Price history | `stock_history` | D1 | left as it is; its Job refills it gradually if its shape ever changes |
| Published data | stock list, facts, history, lists, news | D1 Parts keyed `(dataset, run, part)`, each under 200 KB | rerunning the Job; a migration that drops its old table just drops it |
| Controls | flags, Job health | KV | by key |

News is published data: it keeps 90 days inside its Part. `record_runs` (one summary row per nightly scoring run) is published data too; the scores themselves are the record, in `call_scores`.

**Owner data tables:** `watchlist`, `not_now`, `mark_seen`, `holdings`, `trades`, `trade_tags`, `kite_syncs`, `document_trades`, `corporate_actions`, `action_terms`, `fidelity_holdings`, `fidelity_lots`, `feedback`, `money_budgets`, `money_mix`, `layout`.

**Record tables:** `calls` (the calls that were shown), `call_scores`, `analyse_calls`, `fund_analyse_calls`, `postmortems`, `nightly_notes`, `news_impact`, `news_judged`, `bench_reports`, `archived_days`, `long_term_marks`, `smallcase_orders`.

The lists above are `OWNER_TABLES` and `RECORD_TABLES` in `contract/src/core/kinds.ts`. A test (`api/migrate/data-rule.test.ts`) fails if any migration drops, renames or empties a table on them, and if a listed table does not exist after all migrations have run. Adding an owner or record table means adding it to the list in the same change.

**Migrations.** One plain, forward-only runner (`api/migrate/run.ts`) applies pending migrations in name order, each once. There is no expand step, no contract step, no backup gate and no deploy decision. The runner does not judge a migration; the data rule test does.

**Why Parts in D1 (unchanged from 0010).** D1 counts one row however large it is, so a 150 KB Part costs one row read. No new service, no card. KV allows only 1,000 writes a day. Worker static assets would tie data to deploys. The edge cache is documented for custom domains and the app runs on `workers.dev`, so the design must be cheap with no cache.

**Consequences.** A screen open costs a few rows. A night's publish writes Parts, not tens of thousands of rows. Parts must stay under 200 KB because the Worker has 10 ms of CPU per request. Computed data is never migrated; owner data and records are never rebuilt, so a record that lives only in a computed store must be moved to a kept table before that store is dropped (#306). To drop a table, use `DROP TABLE` (0 rows written), never `DELETE`.
