# Local made-up database

Build and screenshot every screen with no Cloudflare, no network and no production reads. The App runs on Node over a
SQLite file, seeded with generated data: about 200 stocks with a year of daily prices, a portfolio (about 75 held), a
watchlist (about 40), calls, news with impact, facts, a market day and 30 funds with two years of weekly NAVs.
All of it is invented and the same every run (`api/testsupport/previewseed/`). Nothing real is in it.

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
production, post the local key (a made-up constant, `LOCAL_BOT_KEY` in `api/testsupport/previewseed/local.ts`; the real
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

`api/testsupport/previewseed/local.test.ts` applies every migration and then the seed, and checks sizes, fund rows against the
contract, and that two runs give identical rows. A migration that changes a seeded column fails that test: fix the
seed in `screens.ts` / `funds.ts` in the same change. The seed covers only made-up tables; never point it at a
production database (the app reads `SQLITE_PATH`, not Cloudflare).

## Full size: about 8,000 stocks

`SEED=full pnpm dev:local` seeds the same invented data, then grows the stock shard screens to about 8,000 stocks
(`api/testsupport/previewseed/full.ts`, names like `ZZAAB`), the size production has. The `today` and `watchlist` screens grow to about
5,900 stocks (3 MB each, as on production) and the Ideas screen is seeded, so Today, Watchlist and Ideas draw as they do on a real day;
the owner's lists are read narrowed (`/api/my/screen/:name`, under 500 KB). Use it to see what a screen costs at real
scale. CI does the same in `api/src/budget.test.ts`.

## Parts, the run queue and the market calendar: gone

No Job publishes Parts, the Worker has no publish door, datasets registry, run queue (`job_runs`) or market calendar (#432, #429,
#451): a Job's sections are kept in the model release and sent to the screen store as screens
(`py/stockpilot/platform/screens.py`, ADR 0020). What was said on a day goes to its kept table with `ctx.record`; the ingest
door takes only the registered kept tables (`INGEST_TABLES` in `contract/src/core/door.ts`). A Job ends by posting its outcome
(`ok` or `error`) and rows used to `/api/health/job`, which writes the Job's health to the controls store
(`readHealth(c, kind)`). A button starts a Job by dispatching `run.yml` (`api/src/dispatch.ts`); nothing in the database says
whether it is running.

## Controls (KV)

The flags live in the `CONTROLS` KV namespace (`api/src/admin/controls.ts`): `getFlags`, `setFlag`. Each Job's health is a row in
the `run_health` table (`api/src/admin/healthtable.ts`: `writeHealth`, `readHealth`, `pruneHealth`). Every flag write also goes to the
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
- Every Job's report names the rows it wrote (`wrote N rows`); the summary prints it.
