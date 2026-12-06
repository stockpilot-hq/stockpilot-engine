// Marks seen: opening a stock clears its marks for that person only; "mark all seen" clears every mark up to a run.
import { OwnerData } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
const post = (app: App, body: unknown) =>
  app.request("/api/marks/seen", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const seenBy = async (app: App) =>
  OwnerData.parse(await (await app.request("/api/owner-data")).json()).marks_seen;

it("nothing is seen before anyone opens anything", async () => {
  const { app } = await makeApp();
  expect(await seenBy(app)).toEqual({});
});

it("opening a stock records the run seen for it, and only the newest run counts", async () => {
  const { app } = await makeApp();
  expect((await post(app, { isin: "INE000AAA000", run: "platform-2" })).status).toBe(200);
  expect((await post(app, { isin: "INE000AAA000", run: "platform-1" })).status).toBe(200);
  expect(await seenBy(app)).toEqual({ INE000AAA000: "platform-2" });
});

it("mark all seen is one row for every stock up to its run", async () => {
  const { app } = await makeApp();
  await post(app, { all: true, run: "platform-3" });
  expect(await seenBy(app)).toEqual({ "*": "platform-3" });
});

it("a body that names neither a stock nor all is refused", async () => {
  const { app } = await makeApp();
  expect((await post(app, { run: "platform-3" })).status).toBe(400);
});

it("a row is kept under the person who opened it, so the other person's marks stay unseen", async () => {
  const { app, db } = await makeApp();
  await post(app, { isin: "INE000AAA000", run: "platform-2" });
  const rows = await db
    .prepare("select person, row_key, run_id from mark_seen")
    .all<{ person: string; row_key: string; run_id: string }>();
  expect(rows.results).toEqual([
    { person: "owner", row_key: "INE000AAA000", run_id: "platform-2" },
  ]);
});
