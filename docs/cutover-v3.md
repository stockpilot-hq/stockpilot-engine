# v3 switch runbook

The switch makes the `stockpilotgn` Pages project (address `stockpilotgn.pages.dev`) a front door: one small function that passes every request to the v3 App (Worker `stockpilot-app`). People keep the same address, the same sign-in cookie and the same Kite redirect. Going back to v2 is one step: point the front door back at v2's last deployment.

Nothing here runs by itself. R9 does the steps on the VM. Secrets are named, never written here.

## What is in the engine

| Piece | Where |
| --- | --- |
| Front-door function (plain JS, no build) | `frontdoor/_worker.js` |
| Its tests | `api/src/auth/frontdoor.test.ts` |
| Public address for sign-in links and the same-site check | `publicOrigin` in `api/src/auth/lib.ts`, from `SITE_URL` |
| Kite login and callback | `/kite/login`, `/kite/callback` (`api/src/kite/routes.ts`) |
| Nightly backup of v3's D1 | public workflow `backup.yml` runs `python -m stockpilot.jobs.backup nightly` (free runners; `backup` is the private-runner form of the same Job) |
| Nightly forecast file (v2 made it; `forecast` and `screen` read it) | `mechanical.yml` runs the `mechanical` Job at 21:30 IST on trading days, started by the Worker tick: restores prices from release `history-prices`, tops them up from the exchange files, writes `<day>.json` + report to release `mechanical-latest`, publishes a `mechanical` row. A failed or missed run shows on Admin (kind "Forecast numbers file") |

## How the front door behaves

- Every method, path, query and body goes to `APP_ORIGIN` (default `https://stockpilot-app.stockpilotgn.workers.dev`; override with a Pages variable `APP_ORIGIN`). Redirects are never followed.
- Cookies: the session cookie is `__Host-sp`, with no `Domain`, so the browser stores it for the front-door address. The front door does not touch it.
- Redirects: the App's own are relative. A `Location` naming the App's own origin is cut down to a path; Kite's is left alone.
- Sign-in: the App builds the emailed link and checks form posts against the origin of `SITE_URL`, so `SITE_URL` must be `https://stockpilotgn.pages.dev`. Without it the link would name the Worker address.
- Kite: register `https://stockpilotgn.pages.dev/kite/callback` as the redirect URL in the Kite app settings. The callback arrives at the front door and goes through like any path.
- Known limit: the App sees the front door's address, not the visitor's, for its per-address sign-in rate limit (5 a minute); the per-email limit still holds.
- If the App is down the front door answers 502 with a short message.

## Secrets and variables, by name

Worker `stockpilot-app` (already set unless noted): `SP_PEOPLE`, `SP_COOKIE_KEY`, `GOOGLE_BRIDGE_URL`, `GOOGLE_BRIDGE_KEY`, `KITE_API_KEY`, `KITE_API_SECRET`, `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_APP_KEY`, `CF_DEPLOY_TOKEN`; variables `SITE_URL` (set to the front-door address at the switch), `CF_ACCOUNT_ID`.
Front door (Pages): `APP_ORIGIN` only if the Worker address differs from the default.
Deploy: `CLOUDFLARE_API_TOKEN` (Pages edit), `CLOUDFLARE_ACCOUNT_ID`.
Backup workflow: `CF_ACCOUNT_ID`, `D1_PRODUCTION_ID` (the `stockpilot-v3` database id in `wrangler.toml`), `CF_D1_READ_TOKEN`, `VAULT_REMOTE`, `VAULT_KEYS` (or the keys folder), plus `STOCKPILOT_API_URL` and the ingest key `STOCKPILOT_INGEST_KEY` the job already uses to report. `VAULT_BRANCH` is optional: v3 writes `vault-v3` by default, never `vault`. The drill also needs `VAULT_PASSWORD`, `D1_PREVIEW_ID`, `CF_D1_PREVIEW_TOKEN`.

## Steps

1. **Before.** `main` is deployed and `https://stockpilot-app.stockpilotgn.workers.dev/api/health` answers. Sign in once there as the owner and press Sync to prove Kite on the Worker address.
2. **Note v2's last good deployment.** This is the rollback target.
   `pnpm wrangler pages deployment list --project-name stockpilotgn` then write down the id of the newest production deployment (the one live now).
3. **Backup v2's data** (v2's own backup, unchanged) and run the v3 backup once:
   `VAULT_BRANCH=vault-v3 python -m stockpilot.jobs.backup backup` (the job refuses `vault`, which holds v2's backup, but keep the variable in the command); check `GET /api/backup` shows `backup.ok` true.
4. **Set `SITE_URL`** on `stockpilot-app` to `https://stockpilotgn.pages.dev` (dashboard variable; `keep_vars` keeps it across deploys).
5. **Register the Kite redirect** `https://stockpilotgn.pages.dev/kite/callback` in the Kite app settings (keep the old one until step 9).
6. **Deploy the front door** (Direct Upload, production branch):
   `pnpm wrangler pages deploy frontdoor --project-name stockpilotgn --branch main`
   Note the new deployment id from the output.
7. **Check on the real address** `https://stockpilotgn.pages.dev`: `/login` loads; request a link, the email link starts with the front-door address; open it and sign in; `/api/me` says who you are; `/kite/login` goes to Kite and back to `/sync`; the father signs in from his phone.
8. **Turn on the nightly backup** workflow (private repo, added by the planning agent) and check the next morning's `/api/backup`.
9. **After a quiet week**, remove the old Kite redirect.

## Switch-day write estimate

Cloudflare allows 100,000 written rows a day for the whole account; preview and production share it. The Worker counts every row the database reports written (`/api/health` and Admin show `writes`, per IST day) and past 80,000 refuses non-urgent writes: Job re-runs, the preview reseed, series refills. Sign-in, Sync, publishing and the morning Jobs keep working until the database's own limit.

The switch day writes the final v2 copy plus one normal day:

    switch-day writes = sum over copied tables of (rows x (1 + indexes on the table)) + one normal day

1. Read v2's table sizes. Reading costs no written rows. `pnpm tsx tools/switch-estimate/index.ts --sql` prints one `select count(*)` per table of the copy (`contract/src/migrate/migrate.ts`); run it on v2's database and save the answer as `{"table": rows}` JSON.
2. `pnpm tsx tools/switch-estimate/index.ts counts.json [normal-day-rows]` prints each table's writes, the copy total, and the verdict against the 80,000 guard line and the 100,000 limit. The normal day defaults to the sum of the datasets' day budgets (a ceiling); pass the day's real count from `/api/health` for a closer figure. After the write diet a normal day is the new history day (about one row a stock), the other Jobs' changed rows, heartbeats and people's own writes.
3. If the verdict is not "fits", split the copy over the days it names (the door has no day budget, so the split is by table), and that day skip the preview reseed (it already runs once a week, `POST /api/previewseed/reseed` with `{"force": true}` is the only other way it runs) and any series refill.
4. A rerun of the copy writes nothing for a row that is already there with the same values, so retrying a half-finished copy is cheap.

## Rollback (one step)

Point the front door back at v2's last deployment, id noted in step 2:

`curl -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/stockpilotgn/deployments/<V2_DEPLOYMENT_ID>/rollback`

(or Pages dashboard, project `stockpilotgn`, Deployments, that deployment, Rollback). The address is the same, so nothing else changes. Sessions signed in by v3 stop working on v2 and people sign in again with v2's link; the Kite redirect still works if v2 used the same path, otherwise re-add v2's. Data written in v3 after the switch stays in `stockpilot-v3`; the latest backup is in the vault.

## Move production between Cloudflare accounts (R33)

Production lives on one of two accounts: account 1 (`wrangler.toml`, Workers Builds) or account 2 (`wrangler.account2.toml`,
`deploy-account2`). The front door's `APP_ORIGIN` says which one answers. The `move` workflow moves it with one press:
Admin (owner) has "Move production" with a target (Account 1, Account 2, or Dry run), or dispatch `move` by hand.
A move to the account that already serves is refused. Nothing moves until a dry run has passed.

### Steps (each is reported to Admin, through the front door)

| Step | What it does | If it fails |
| --- | --- | --- |
| hold | `POST /api/admin/hold` on the front door (90 minutes, ends by itself) | nothing changed |
| backup | the backup Job on the live account, then read back from the vault | hold off |
| estimate | rows written on the target = (rows + deleted rows) x (1 + indexes), plus migration records; refuses over **80,000** | nothing written |
| secrets | `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_APP_KEY` set on the target Worker (key must be PKCS#8) | hold off |
| restore | migrations the target lacks, recorded in `d1_migrations`, then the bulk import: multi-row inserts, each statement under **60,000 bytes** (Bengali is 3 bytes a character; D1 refuses more with SQLITE_TOOBIG); a row that alone passes the limit goes with its values bound | hold off |
| compare | every table's row count against the backup manifest | hold off |
| switch | Pages variable `APP_ORIGIN` = target Worker, front door redeployed | `APP_ORIGIN` put back |
| health | one read of `/api/status` through the front door | `APP_ORIGIN` put back |
| live | `SP_LIVE=0` on the old Worker, `SP_LIVE=1` on the target, only | both put back, `APP_ORIGIN` put back |
| variables | engine `APP_URL`, `LIVE_ACCOUNT`; private repo `LIVE_ACCOUNT` (the nightly backup follows it) | put back |
| dispatch | the bot signs in on the target, presses one `calendar` Job, and a `calendar` run must start on GitHub | everything above put back |
| hold off | always, last | the hold ends by itself |

Any failure leaves `APP_ORIGIN` as it was, holds off, and shows the reason on Admin. A step that cannot be put back is
listed as an owner step on Admin (and printed `OWNER STEP:` in the run log).

Dry run (`preview`): restores the live data into the preview database and stops after the count check. No hold, no
secrets, no `APP_ORIGIN`, no flag, no variable.

### Trading days

A restore writes about 65,000 of the 100,000 rows a day the target account allows. On a weekday the move refuses unless
the room left after the restore still covers one day's Jobs (the sum of the datasets' day budgets), counted from the
target App's `/api/health` `writes.used` (needs `HEALTH_SECRET`; unreadable counts as no room). Move after 5:30 am IST on a
day the markets are shut, or accept the refusal.

### Settings, by name

Variables (repo): `LIVE_ACCOUNT` (`account1` or `account2`, the account serving now), `APP_ORIGIN_ACCOUNT1` (default
`https://stockpilot-app.stockpilotgn.workers.dev`), `APP_ORIGIN_ACCOUNT2` (account 2's Worker address, no default),
`FRONTDOOR_URL` (default `https://stockpilotgn.pages.dev`).
Secrets, environment `ops`: `HOLD_KEY` (same as the Pages secret), `HEALTH_SECRET`, `CF_ACCOUNT_ID`, `CF_ACCOUNT1_TOKEN`
and `CF_ACCOUNT2_ID`, `CF_ACCOUNT2_TOKEN` (each: D1 edit and Workers Scripts edit on its account), `D1_PRODUCTION_ID`
(optional, else read from `wrangler.toml`), `D1_PREVIEW_ID`, `CF_D1_PREVIEW_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` (Pages edit on the account of the `stockpilotgn` project), `VAULT_REMOTE`, `VAULT_KEYS`,
`VAULT_PASSWORD`, `BOT_APP_ID`, `BOT_INSTALLATION_ID`, `BOT_APP_KEY` (PKCS#8; these become the target Worker's
`GITHUB_*` secrets), `SP_BOT_KEY` (the target Worker's bot key, for the dispatch check), `MOVE_VARS_TOKEN` (optional: a
token that can write Actions variables on the engine and private repos; without it the move lists the three variables as
owner steps and still succeeds).

The `frontdoor` workflow needs the same `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in `ops`: it has none until
they are set, and the move's switch step redeploys the front door the same way, so set them once for both.

### By hand, if the automation cannot do a step

`APP_ORIGIN`: Pages project `stockpilotgn`, Settings, Variables, Production, then redeploy. `SP_LIVE`: set `1` on the
target Worker and `0` on the other (the Worker runs duties only when it is `1`). Variables: engine `APP_URL` and
`LIVE_ACCOUNT`, private repo `LIVE_ACCOUNT`. Never leave two Workers with `SP_LIVE=1`.

### Where the build's database id comes from

`buildInfo.productionDb` is read from the config being deployed: `WRANGLER_CONFIG` (for example
`wrangler.account2.toml`, set by `deploy-account2` and by `promote`'s account 2 job), else `wrangler.toml`. The
preview-database check (C-137-1) compares it with `wrangler.preview.toml`.

## Nightly backup on the public runner (R37)

`.github/workflows/backup.yml` (dispatch only) runs `python -m stockpilot.jobs.backup nightly`. It reads production D1 with
`CF_D1_READ_TOKEN` (a read-only token; the handle refuses any statement that is not a `select`), pages by key, encrypts with the
public key `config/vault.pub`, and force-pushes `vault-v3` with the bot (a token minted per run from `BOT_APP_ID`,
`BOT_INSTALLATION_ID`, `BOT_APP_KEY`, for the repo named in `VAULT_REPO`; `VAULT_REMOTE` replaces that if set). The Job exits
without reading anything if `VAULT_PASSWORD` or a write token is in its environment. The log lists `table: rows` and nothing else.

Repo secrets the workflow needs (public engine): `INGEST_HMAC_KEY`, `CF_ACCOUNT_ID`, `D1_PRODUCTION_ID`, `CF_D1_READ_TOKEN`,
`VAULT_REPO`, `BOT_APP_ID`, `BOT_INSTALLATION_ID`, `BOT_APP_KEY`.

Owner steps: commit `config/vault.pub` (the public key; safe), put the secrets above in the engine repo, label the PR `planner`
(it adds a workflow), and make the nightly start `gh workflow run backup.yml -R <engine>` (a few seconds of private minutes; if it
stops, `job.backup` goes overdue and Admin turns red, so it cannot stop silently). The push carries `identity.age` only when
`config/vault-identity.age` is committed; otherwise the weekly drill passes its own sealed key (`vault.restore(identity=...)`).
Admin and `/api/health` show the last backup time. The weekly drill stays in the private workflow.
