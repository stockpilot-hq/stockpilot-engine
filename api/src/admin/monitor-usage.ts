// Cloudflare usage, read once a day from the GraphQL analytics (no database rows, spec 194 D16) and kept in the controls
// store as the health record `cloudflare`. A failed read is `skipped`, never red: usage is information, not a failure.
import { istText } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { readHealth, writeHealth } from "./healthtable";

export type Usage = {
  rowsRead: number;
  rowsWritten: number;
  requests: number;
  kvReads: number;
  kvWrites: number;
};
type Where = Pick<Ctx, "d1" | "env" | "now">;

const QUERY = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){
 d1:d1AnalyticsAdaptiveGroups(limit:1,filter:{datetime_geq:$from,datetime_lt:$to}){sum{rowsRead rowsWritten}}
 w:workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$from,datetime_lt:$to}){sum{requests}}
 kv:kvOperationsAdaptiveGroups(limit:10,filter:{datetime_geq:$from,datetime_lt:$to}){dimensions{actionType} sum{requests}}}}}`;

export async function readCloudflareUsage(
  env: { CF_ACCOUNT_ID?: string; CF_ANALYTICS_TOKEN?: string },
  now: Date,
  f: typeof fetch = fetch,
  since?: Date,
): Promise<Usage> {
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) throw new Error("analytics token not set");
  const to = new Date(now);
  const from = since ?? new Date(now.getTime() - 24 * 3600_000);
  const res = await f("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      query: QUERY,
      variables: { acc: env.CF_ACCOUNT_ID, from: from.toISOString(), to: to.toISOString() },
    }),
  });
  if (!res.ok) throw new Error(`analytics answered ${res.status}`);
  const j = (await res.json()) as {
    data?: {
      viewer?: {
        accounts?: {
          d1?: { sum: { rowsRead: number; rowsWritten: number } }[];
          w?: { sum: { requests: number } }[];
          kv?: { dimensions: { actionType: string }; sum: { requests: number } }[];
        }[];
      };
    };
  };
  const a = j.data?.viewer?.accounts?.[0];
  if (!a) throw new Error("analytics returned no account");
  const kv = (action: string) =>
    (a.kv ?? [])
      .filter((g) => g.dimensions.actionType === action)
      .reduce((n, g) => n + g.sum.requests, 0);
  return {
    kvReads: kv("read"),
    kvWrites: kv("write"),
    rowsRead: a.d1?.[0]?.sum.rowsRead ?? 0,
    rowsWritten: a.d1?.[0]?.sum.rowsWritten ?? 0,
    requests: a.w?.[0]?.sum.requests ?? 0,
  };
}

/** Once a day: read usage and store it as the `cloudflare` health record. Never throws. */
export async function storeCloudflareUsage(
  c: Where,
  opts: { f?: typeof fetch; oncePerDay?: boolean } = {},
): Promise<string> {
  const at = istText(c.now());
  // The duty ticks several times in its quarter hour; the stored record's day makes it one read a day.
  if (opts.oncePerDay) {
    const last = await readHealth(c, "cloudflare").catch(() => null);
    if (last && last.status === "ok" && last.at.slice(0, 10) === at.slice(0, 10))
      return "cloudflare usage already stored today";
  }
  const f = opts.f;
  try {
    const u = await readCloudflareUsage(c.env as never, c.now(), f);
    await writeHealth(c, "cloudflare", {
      status: "ok",
      rows: u.rowsRead + u.rowsWritten,
      at,
      detail: `read ${u.rowsRead}, written ${u.rowsWritten}, requests ${u.requests} in 24 h`,
    });
    return "cloudflare usage stored";
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    await writeHealth(c, "cloudflare", { status: "skipped", rows: 0, at, detail }).catch(
      () => undefined,
    );
    return `cloudflare usage skipped: ${detail}`;
  }
}
