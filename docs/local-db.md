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
