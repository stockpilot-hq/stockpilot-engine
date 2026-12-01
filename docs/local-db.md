# Local made-up database

Build and screenshot every screen with no Cloudflare, no network and no production reads. The App runs on Node over a
SQLite file, seeded with generated data: about 200 stocks with a year of daily prices, a portfolio (about 75 held), a
watchlist (about 40), calls, news with impact, facts, a market day and 30 funds with two years of weekly NAVs.
All of it is invented and the same every run (`api/src/previewseed/`). Nothing real is in it.

## Start it

```
pnpm install --frozen-lockfile
pnpm dev:local            # builds the web app if web/dist is missing (REBUILD=1 forces it), then serves
```

Opens on `http://127.0.0.1:8787`. `SQLITE_PATH` picks the file (default `.local/stockpilot.db`, git-ignored), `PORT`
the port. Each start re-seeds: the seed replaces its own rows, so the file always matches the current migrations.
Change the web code, then `REBUILD=1 pnpm dev:local`.

## Sign in as the bot

The local app runs with `SP_ENV=dev`, so every route already answers as the owner. To use the same sign-in as
production, post the local key (a made-up constant, `LOCAL_BOT_KEY` in `api/src/previewseed/local.ts`; the real
`SP_BOT_KEY` is never read):

```
curl -c jar -X POST -H "Authorization: Bearer local-bot-key-local-bot-key-local-bot-key-" http://127.0.0.1:8787/login/bot
```

## Screenshot at 1440 and 400 px

```
pnpm --filter @stockpilot/web build     # if web/dist is old
pnpm shots:local [folder]               # default .local/shots
```

It starts the app on a throwaway database, signs in as the bot with Playwright's Chromium and writes
`<screen>-1440.png` and `<screen>-400.png` for Today, Holdings, Watchlist, Market, News, a stock page and Funds.
Playwright must be resolvable (`require('playwright')`, or installed globally). For your own pages use the same
pattern: a context with `viewport {width: 1440, height: 900}` or `{width: 400, height: 860}`, `POST /login/bot`
through `ctx.request`, then `page.goto`.

## Keeping the seed in step

`api/src/previewseed/local.test.ts` applies every migration and then the seed, and checks sizes, fund rows against the
contract, and that two runs give identical rows. A migration that changes a seeded column fails that test: fix the
seed in `screens.ts` / `funds.ts` in the same change. The seed covers only made-up tables; never point it at a
production database (the app reads `SQLITE_PATH`, not Cloudflare).

## Full size: about 8,000 stocks

`SEED=full pnpm dev:local` seeds the same invented data, then grows the stock list and the facts to about 8,000 stocks
(`api/src/previewseed/full.ts`, names like `ZZAAB`), the size production has. Use it to see what a screen costs at real
scale. CI does the same in `api/src/budget.test.ts`.

## Parts: how to add one, how to read one

Published data (stock list, facts, history, calls, lists, ranks) is published as parts: a few JSON rows keyed
`(dataset, run, part)` in the `parts` table, each body under 200 KB (brief D4, ADR 0011).

- **Name its kind first.** Add the dataset to `datasetKinds` in `contract/src/core/kinds.ts`. Only `published_data`
  datasets take parts; a test fails if a registered dataset has no kind.
- **Write.** A Job posts a signed `POST /api/publish/parts` with `{ dataset, run_id, parts: [{ part, body }] }` (at most
  100 parts a batch; 400 for a part over 200 KB), then ends the run with `POST /api/publish/finish` (`source`,
  `fetched_at`, `as_of`, `rows`, an optional `summary`). A part already stored with the same body writes nothing. Finish
  checks the run (its row and run checks, read back from its Parts) and moves the dataset's run record (`pointers`) to
  it in one write, so a screen sees the new Parts only then; the Parts of runs older than the previous one are dropped
  in the same batch. A file dataset (`screen`, `stocklist`) sends its file to `/api/publish/file` and finishes with
  `file`. There is no row route: the door takes Parts and files only.
- **Read.** In a route, `readPart(ctx, "facts", "s0042")` (`api/src/publish/parts.ts`) returns the parsed part of the
  dataset's current run, or `null`. It is one row read, and none when this isolate already holds it (kept by run, so a new
  run is never served stale). `readPartAt(ctx, dataset, run, part)` names the run.
- **Keep a part small.** The Worker parses it inside 10 ms of CPU. Split by stock (`s0000`, `s0001`, ...) rather than grow one.

### What the Jobs publish (S1)

Every Job's `ctx.publish(dataset, rows, ...)` writes the dataset as parts under the Job's run id, before the `finish` that
moves the run record (`py/stockpilot/parts.py`; the layout is `LAYOUT` there). A dataset whose one row is the run's own
summary (`calls_runs`, `record_runs`, `history`, `mechanical`, `dividends`, `usprices`) keeps it in the run record's
summary. What was said on a day (the fund calls of a night) goes to its kept table with `ctx.record`. A Job ends by posting
its outcome (`ok` or `error`) and rows used to `/api/health/job`, which writes the Job's health to the controls store
(`readHealth(c, kind)`).

- `meta`: `{n, rows, as_of, parts}`. `parts` names every part of the run.
- Parts are about 50 KB at most (owner's size, measured below). Per-stock datasets (`facts`, `universe`, `screen`,
  `calls_runs`): `s0000`..`sNNNN`, body `{rows}` sorted by symbol. A stock's slice is `crc32(symbol as UTF-8) % meta.n`; every slice is written, even an empty one.
- `universe` also writes the search index, `idx0000`.. : `{symbol, name, exchange, segment, aliases, status}` per stock.
- Small datasets (`calendar`, `funds`, `fund_calls`, `fund_holdings`, `market`, `lists`): part `all`, body `{rows}`
  sorted by id; `all1`, `all2`.. only when the rows do not fit one part.
- `calls_runs` parts hold the whole night's calls (one row per stock); `calls` rows are stored only for held stocks,
  watched stocks and the day's top 50 by chance (brief D7). `GET /api/ingest/watched-symbols` is the Job's list of watched stocks.
- `history` parts carry `dates` (the last 50 trading days, oldest first) beside `rows`: `{symbol, exchange, c:[close per date, null where the stock did not trade], p: previous close of the last day}`. Each stock's full series stays in `stock_series`, one row per held or watched stock.
- A new dataset's Job gets parts by adding it to `LAYOUT` (and to `datasetKinds`).

## Controls (KV)

The flags and each Job's health live in the `CONTROLS` KV namespace (`api/src/controls/`):
`getFlags`, `setFlag`, `writeHealth`, `readHealth`. Every flag write also goes to the
D1 `flags` table, a copy kept for one release; a read falls back to it when KV holds nothing or fails. The local app and the
tests run with no KV bound, so the copy answers there. `wrangler*.toml` bind `CONTROLS` without an id: wrangler creates the
namespace on the first deploy.

## The two budget tests

- `api/src/budget.test.ts`: every route a screen opens, on a cold app over the full-size seed, reads at most 300 rows
  (brief D11). Rows read are estimated from SQLite's query plan (`api/src/db/rowsread.ts`), because the local adapter reports
  none. A route that is over today is named in `OVER_TODAY` with its slice; the test fails when a listed route comes in under
  budget, so the slice that fixes it takes it off the list.
- `api/src/readnowrite.test.ts`: every GET route the app registers is called, and none may write a row (brief D5). Routes that
  still write are named in `WRITES_TODAY` the same way.

## The full stack in GitHub Actions (v3.2 #298)

`.github/workflows/fullstack.yml` starts on a push to the integration branch and by hand. On one runner it starts this local app
(`SEED=large`, made-up owner data) on its own database, runs every Job against it with real public sources
(`python -m stockpilot.fullstack jobs`; order in `plan()`), runs the row-budget and round-trip tests, and shoots the five screens
at 1440 and 400 px with open times (`pnpm shots:local --five`, `SHOTS_URL` points it at the running app). No Cloudflare call is made.

- **Results are text.** The job summary and a comment on the open PR give per-Job rows written, test counts and timings. The shots
  go to the `fullstack-shots` branch (`git fetch origin fullstack-shots`). No artifact download, no dispatch needed.
- **Model Jobs** answer from fixed text (`STOCKPILOT_FAKE_MODEL`, `stockpilot/model/fake.py`) off `main`; the real model on a sample
  of about 10 stocks runs only on `main` (the `models` environment allows nothing else).
- `mechanical` never rewrites the public releases here (`STOCKPILOT_NO_RELEASE_UPLOAD`); `bench` is not run.
- Every Job's run ends with a `rows written: N` progress line; the summary reads it.
