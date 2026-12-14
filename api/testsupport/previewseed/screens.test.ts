// The invented screens seed feeds the real routes: the owner-data call carries the seeded watchlist.
import type { OwnerData } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../../src/testkit";
import { seedScreens } from "./screens";

const NOW = () => new Date("2026-11-28T06:00:00Z");

async function seeded() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // first request applies the migrations
  await seedScreens(t.db as never, { now: NOW });
  return t;
}

const owner = async (t: Awaited<ReturnType<typeof seeded>>) =>
  (await (await t.app.request("/api/owner-data")).json()) as OwnerData;

it("the owner-data call carries the five seeded watched stocks", async () => {
  const t = await seeded();
  expect((await owner(t)).watch.length).toBe(5);
});

it("with an empty database the owner-data call answers calmly", async () => {
  const t = await makeApp({ now: NOW });
  expect((await owner(t as never)).watch).toEqual([]);
});

it("the large seed has 40 watched", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await seedScreens(t.db as never, { now: NOW, large: true });
  expect((await owner(t as never)).watch.length).toBe(40);
});
