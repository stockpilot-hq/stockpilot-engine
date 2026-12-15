import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry } from "../../migrate/discover";
import { memoryKv } from "../screenstore/store";
import { getFlags, setFlag } from "./controls";

const core = (kv = memoryKv(), d1 = new SqliteD1()) =>
  ({ env: { CONTROLS: kv }, d1, now: () => new Date("2026-12-15T10:00:00Z") }) as never;

it("a flag is written to KV and read back from it, with the others kept", async () => {
  const d1 = new SqliteD1();
  for (const m of (await loadRegistry()).migrations) await d1.exec(m.sql);
  const c = core(memoryKv(), d1);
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
