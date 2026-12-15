// Star and Not now: the owner's rows. The screens read them back through the owner-data call.
import type { OwnerData } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

const poster = (app: Awaited<ReturnType<typeof makeApp>>["app"]) => (path: string, body: unknown) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

it("keeps the owner rows through a reload: star, Not now and Undo are rows in the database", async () => {
  const { app } = await makeApp();
  const post = poster(app);
  expect((await post("/api/watchlist", { id: "tcs", kind: "stock" })).status).toBe(200);
  expect((await post("/api/not-now", { symbol: "tcs", for: "week" })).status).toBe(200);
  const read = async () => (await (await app.request("/api/owner-data")).json()) as OwnerData;
  expect(await read()).toMatchObject({ watch: [{ id: "TCS" }], not_now: [{ symbol: "TCS" }] });
  await app.request("/api/not-now/TCS", { method: "DELETE" });
  await app.request("/api/watchlist/TCS", { method: "DELETE" });
  expect(await read()).toMatchObject({ watch: [], not_now: [] });
});

it("a star and a Not now keep the ISIN the screen gave them", async () => {
  const { app, db } = await makeApp();
  const post = poster(app);
  expect(
    (await post("/api/watchlist", { id: "abc", kind: "stock", isin: "INE000A01010" })).status,
  ).toBe(200);
  expect(
    (await post("/api/not-now", { symbol: "abc", for: "week", isin: "INE000A01010" })).status,
  ).toBe(200);
  const star = await db.prepare("select isin from watchlist where id = 'ABC'").first();
  const snooze = await db.prepare("select isin from not_now where symbol = 'ABC'").first();
  expect(star).toEqual({ isin: "INE000A01010" });
  expect(snooze).toEqual({ isin: "INE000A01010" });
});

it("Never show is a row that comes back with the owner data, keeps the ISIN, and Undo removes it", async () => {
  const { app, db } = await makeApp();
  const post = poster(app);
  const read = async () => (await (await app.request("/api/owner-data")).json()) as OwnerData;
  expect((await post("/api/never-show", { symbol: "abc", isin: "INE000A01010" })).status).toBe(200);
  expect((await post("/api/never-show", { symbol: "ABC" })).status).toBe(200);
  expect((await post("/api/never-show", {})).status).toBe(400);
  expect((await read()).never_show).toMatchObject([{ symbol: "ABC", isin: "INE000A01010" }]);
  expect(await db.prepare("select count(*) as n from never_show").first()).toEqual({ n: 1 });
  await app.request("/api/never-show/abc", { method: "DELETE" });
  expect((await read()).never_show).toEqual([]);
});
