// The production measurement (#415, ADR 0020). One run from a GitHub runner, started by hand (measure.yml, workflow_dispatch only):
// 16 requests (the run pointer, the four tabs, the pane's stock shard and the prices overlay, each opened cold, then warm), then one
// look at D1 and KV analytics. It calls no owner route and prints no body: only route names, status, time, size and cache headers.
// Usage: APP_URL=... SP_BOT_KEY=... CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node tools/measure/measure.mjs [--shard stock-NN] [--settle-seconds 120]
import { readFileSync } from "node:fs";
import { dailyTotals } from "../budget-ledger/ledger.ts";

export const TABS = ["today", "watchlist", "ideas", "market"];

/** Pure: the run whose address holds screen `name` now. A publish writes only the screens that changed, so the pointer lists where each is (#502). */
export const screenRunOf = (pointer, name) => pointer?.screens?.[name] ?? pointer?.run;

/** Sign in with the bot key; returns the session cookie and a JSON `get(path)` that sends it. */
export async function signIn(base, botKey) {
  const login = await fetch(`${base}/login/bot`, {
    method: "POST",
    headers: { authorization: `Bearer ${botKey}` },
  });
  if (!login.ok) throw new Error(`bot sign-in answered ${login.status}`);
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const get = async (path) => {
    const r = await fetch(`${base}${path}`, { headers: { cookie } });
    return { status: r.status, body: r.ok ? await r.json().catch(() => null) : null };
  };
  return { cookie, get };
}

const MAX_REQUESTS = 100;
const MAX_D1_ROWS = 100;
const IMMUTABLE = "immutable";

/** Pure: the opens, in order. Each is read cold, then warm at the same address; the pointer's warm read is conditional on its ETag.
 * `pointer` is the run pointer, or a run name when every screen is at it; a screen is opened at the run the pointer lists for it (#502). */
export function openPlan(pointer, shard) {
  const at = (name) => screenRunOf(typeof pointer === "string" ? { run: pointer } : pointer, name);
  // The shard comes from a dispatch input and rides with the bot cookie: only a stock shard name may reach the URL.
  if (!/^stock-\d{2,3}$/.test(shard)) throw new Error("shard must look like stock-00");
  const twice = (name, path) => [
    { label: `${name} cold`, path },
    { label: `${name} warm`, path },
  ];
  return [
    ...twice("pointer", "/api/pointer/run"),
    ...TABS.flatMap((t) => twice(t, `/api/screen/${at(t)}/${t}`)),
    ...twice(shard, `/api/screen/${at(shard)}/${shard}`),
    ...twice("prices", "/api/pointer/overlay/prices"),
  ];
}

const row = (s) => {
  const [name, phase] = s.label.split(" ");
  return `| ${name} | ${phase} | ${s.status} | ${s.ms} | ${s.bytes} | ${s.cacheControl ?? ""} |`;
};

/** Pure: the markdown table for ADR 0020. */
export function summarise(samples) {
  const bytes = samples.reduce((n, s) => n + s.bytes, 0);
  return [
    "| open | phase | status | ms | bytes | cache-control |",
    "|---|---|---|---|---|---|",
    ...samples.map(row),
    "",
    `requests: ${samples.length}, bytes: ${bytes}`,
  ].join("\n");
}

/** Pure: what is wrong with the requests alone. */
export function problems(samples) {
  const out = [];
  if (samples.length >= MAX_REQUESTS)
    out.push(`${samples.length} requests: the measurement may use fewer than ${MAX_REQUESTS}`);
  for (const s of samples) {
    const fine = s.status === 200 || (s.label === "pointer warm" && s.status === 304);
    if (!fine) out.push(`${s.label} answered ${s.status}`);
    if (s.path.includes("/api/screen/") && s.status === 200 && !s.cacheControl?.includes(IMMUTABLE))
      out.push(
        `${s.label}: a stored screen is not immutable (cache-control ${s.cacheControl ?? "missing"})`,
      );
  }
  return out;
}

const kvTotals = (groups) => {
  const t = { reads: 0, writes: 0 };
  for (const g of groups ?? []) {
    const type = g.dimensions?.actionType;
    if (type === "read") t.reads += g.sum?.requests ?? 0;
    if (type === "write") t.writes += g.sum?.requests ?? 0;
  }
  return t;
};

/** Pure: the GraphQL answer as D1 rows and KV operations for the measurement window and for the last 24 hours; null with no account. */
export function parseAnalytics(json) {
  const a = json?.data?.viewer?.accounts?.[0];
  if (!a) return null;
  const part = (d1, kv) => {
    const k = kvTotals(kv);
    return {
      d1_reads: d1?.[0]?.sum?.rowsRead ?? 0,
      d1_writes: d1?.[0]?.sum?.rowsWritten ?? 0,
      kv_reads: k.reads,
      kv_writes: k.writes,
    };
  };
  return { window: part(a.d1Window, a.kvWindow), day: part(a.d1Day, a.kvDay) };
}

/** Pure: the measurement used under 100 D1 rows, and the real day sits inside the ledger's planned totals. */
export function analyticsProblems(a, totals) {
  const out = [];
  const rows = a.window.d1_reads + a.window.d1_writes;
  if (rows >= MAX_D1_ROWS)
    out.push(`the measurement used ${rows} D1 rows: the cap is under ${MAX_D1_ROWS}`);
  for (const k of Object.keys(totals))
    if (a.day[k] > totals[k])
      out.push(
        `real use of the last 24 hours, ${k} ${a.day[k]}, passes the ledger's planned ${totals[k]}`,
      );
  return out;
}

/** The one GraphQL look: D1 rows and KV operations since `since` (the measurement window) and over the 24 hours before `now`. */
export const analyticsQuery = (since, now) => {
  const [s, n] = [since.toISOString(), now.toISOString()];
  const day = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const filter = (from) => `limit:100,filter:{datetime_geq:"${from}",datetime_lt:"${n}"}`;
  const d1 = (name, from) =>
    `${name}:d1AnalyticsAdaptiveGroups(${filter(from)}){sum{rowsRead rowsWritten}}`;
  const kv = (name, from) =>
    `${name}:kvOperationsAdaptiveGroups(${filter(from)}){dimensions{actionType} sum{requests}}`;
  return `query($acc:String!){viewer{accounts(filter:{accountTag:$acc}){${d1("d1Window", s)} ${d1("d1Day", day)} ${kv("kvWindow", s)} ${kv("kvDay", day)}}}}`;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(base, cookie, step, etag) {
  const conditional = etag && step.label === "pointer warm" ? { "if-none-match": etag } : {};
  const t0 = performance.now();
  const r = await fetch(`${base}${step.path}`, { headers: { cookie, ...conditional } });
  const buf = await r.arrayBuffer();
  return {
    sample: {
      ...step,
      status: r.status,
      ms: Math.round(performance.now() - t0),
      bytes: buf.byteLength,
      cacheControl: r.headers.get("cache-control"),
    },
    etag: r.headers.get("etag"),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const botKey = process.env.SP_BOT_KEY ?? "";
  if (!base) throw new Error("APP_URL is not set");
  if (botKey.length < 32) throw new Error("SP_BOT_KEY is missing or shorter than 32 characters");
  const since = new Date();
  const { cookie, get } = await signIn(base, botKey);
  const pointer = (await get("/api/pointer/run")).body;
  if (!pointer?.run) throw new Error("the run pointer is missing: no run has been published");
  const shard = arg("--shard", "stock-00");
  const samples = [];
  let etag = null;
  for (const step of openPlan(pointer, shard)) {
    const o = await open(base, cookie, step, etag);
    if (step.label === "pointer cold") etag = o.etag;
    samples.push(o.sample);
  }
  const bad = problems(samples);
  const lines = [summarise(samples)];
  const shardBytes = samples.find((s) => s.label === `${shard} cold`)?.bytes ?? 0;
  lines.push(`stock shard bytes: ${shardBytes} (one of ${arg("--shards", "128")} shards)`);
  await sleep(Number(arg("--settle-seconds", "120")) * 1000);
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      query: analyticsQuery(since, new Date()),
      variables: { acc: process.env.CLOUDFLARE_ACCOUNT_ID },
    }),
  });
  const a = res.ok ? parseAnalytics(await res.json().catch(() => null)) : null;
  if (a) {
    const ledger = JSON.parse(
      readFileSync(new URL("../../config/daily-budget.json", import.meta.url), "utf8"),
    );
    const totals = dailyTotals(ledger);
    lines.push(
      `measurement window: ${JSON.stringify(a.window)}`,
      `last 24 hours: ${JSON.stringify(a.day)}`,
      `ledger plans: ${JSON.stringify(totals)}`,
    );
    bad.push(...analyticsProblems(a, totals));
  } else
    lines.push(
      `ANALYTICS UNAVAILABLE (answered ${res.status}): needs owner: a Cloudflare API token with Account Analytics: Read as the CLOUDFLARE_API_TOKEN secret of the account2 environment`,
    );
  console.log(lines.join("\n"));
  for (const p of bad) console.error(`MEASUREMENT FAILED: ${p}`);
  process.exit(bad.length ? 1 : a ? 0 : 2);
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => {
    console.error(`MEASUREMENT FAILED: ${e.message}`);
    process.exit(1);
  });
