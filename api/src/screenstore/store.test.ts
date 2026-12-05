// The screen store port (ADR 0020): one contract, run against all three adapters.
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { migrationFiles } from "../../migrate/discover";
import { applyPending } from "../../migrate/run";
import { memoryKv } from "../controls/controls";
import { d1ScreenStore, kvScreenStore, memoryScreenStore, type ScreenStore } from "./store";

const adapters: Record<string, () => Promise<ScreenStore>> = {
  memory: async () => memoryScreenStore(),
  kv: async () => kvScreenStore(memoryKv()),
  d1: async () => {
    const d1 = new SqliteD1();
    await applyPending(d1, migrationFiles());
    return d1ScreenStore(d1);
  },
};

describe.each(Object.entries(adapters))("ScreenStore contract: %s", (_name, make) => {
  it("gives back what was put, byte for byte", async () => {
    const s = await make();
    await s.put("screen:r1:today", '{"a":"é ✓"}');
    expect(await s.get("screen:r1:today")).toBe('{"a":"é ✓"}');
  });

  it("answers null for a key never put", async () => {
    expect(await (await make()).get("screen:r1:none")).toBeNull();
  });

  it("keeps keys apart", async () => {
    const s = await make();
    await s.put("screen:r1:today", "one");
    await s.put("screen:r2:today", "two");
    expect(await s.get("screen:r1:today")).toBe("one");
    expect(await s.get("screen:r2:today")).toBe("two");
  });

  it("replaces on a second put of the same key (pointers move)", async () => {
    const s = await make();
    await s.put("pointer:run", "r1");
    await s.put("pointer:run", "r2");
    expect(await s.get("pointer:run")).toBe("r2");
  });
});
