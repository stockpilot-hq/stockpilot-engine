import { expect, it } from "vitest";
import { getFlags, memoryKv, readHealth, setFlag, writeHealth } from "./controls";

const core = (kv = memoryKv()) => ({ env: { CONTROLS: kv } }) as never;

it("a flag is written to KV and read back from it, with the others kept", async () => {
  const c = core();
  await setFlag(c, "banner.today", true);
  await setFlag(c, "banner.market", false);
  expect(await getFlags(c)).toEqual({ "banner.today": true, "banner.market": false });
});

it("flags have no copy in the database: no store bound reads as none set, and a write is refused", async () => {
  const none = { env: {} } as never;
  expect(await getFlags(none)).toEqual({});
  await expect(setFlag(none, "pane.x", true)).rejects.toThrow(/KV/);
});

it("a KV that throws reads as no flag set", async () => {
  const broken = {
    get: async () => {
      throw new Error("kv down");
    },
    put: async () => {},
  };
  expect(await getFlags(core(broken as never))).toEqual({});
});

it("health is written and read per Job, in KV only", async () => {
  const c = core();
  await writeHealth(c, "news", {
    status: "skipped",
    rows: 0,
    at: "2026-11-29T11:30:00+05:30",
    detail: "budget",
  });
  expect(await readHealth(c, "news")).toMatchObject({ status: "skipped", rows: 0 });
  expect(await readHealth(c, "other")).toBeNull();
});
