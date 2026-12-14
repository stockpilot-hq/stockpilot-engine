// The Cloudflare usage reader with a fake GraphQL fetch: D1 rows, Worker requests and KV reads and writes.
import { expect, it } from "vitest";
import { readCloudflareUsage } from "./monitor-usage";

const ENV = { CF_ACCOUNT_ID: "acc", CF_ANALYTICS_TOKEN: "tok" };
const answer = (account: unknown) => async () =>
  Response.json({ data: { viewer: { accounts: [account] } } });

it("reads KV reads and writes beside the D1 rows and the Worker requests", async () => {
  const f = answer({
    d1: [{ sum: { rowsRead: 120, rowsWritten: 7 } }],
    w: [{ sum: { requests: 55 } }],
    kv: [
      { dimensions: { actionType: "read" }, sum: { requests: 40 } },
      { dimensions: { actionType: "write" }, sum: { requests: 9 } },
      { dimensions: { actionType: "delete" }, sum: { requests: 2 } },
    ],
  });
  expect(await readCloudflareUsage(ENV, new Date("2026-12-07T10:00:00Z"), f as never)).toEqual({
    rowsRead: 120,
    rowsWritten: 7,
    requests: 55,
    kvReads: 40,
    kvWrites: 9,
  });
});

it("asks for the window it is given, and counts a missing KV group as zero", async () => {
  let sent: { variables: { from: string; to: string } } | undefined;
  const f = async (_u: unknown, init: { body: string }) => {
    sent = JSON.parse(init.body);
    return Response.json({ data: { viewer: { accounts: [{}] } } });
  };
  const from = new Date("2026-12-07T00:00:00Z");
  const u = await readCloudflareUsage(ENV, new Date("2026-12-07T10:00:00Z"), f as never, from);
  expect(sent?.variables).toMatchObject({
    from: "2026-12-07T00:00:00.000Z",
    to: "2026-12-07T10:00:00.000Z",
  });
  expect(u).toMatchObject({ kvReads: 0, kvWrites: 0 });
});
