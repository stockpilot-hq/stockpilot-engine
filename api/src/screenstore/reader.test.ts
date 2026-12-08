// The Worker's typed read of one screen at the run the pointer lists for it (#502). Made-up data only.
import { RUN_POINTER_KEY, screenKey } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { memoryKv } from "../controls/controls";
import { readScreen, readStoredScreen } from "./reader";
import { kvScreenStore } from "./store";

it("reads Today from the run the pointer lists for it when the last publish did not rewrite it", async () => {
  const kv = memoryKv();
  const store = kvScreenStore(kv);
  const today = {
    key: "today",
    as_of: "2026-12-04",
    built_at: "2026-12-04T20:00:00+05:30",
    hash: "d".repeat(64),
    body: { version: 1, sections: {} },
  };
  await store.put(RUN_POINTER_KEY, JSON.stringify({ run: "r2", screens: { today: "r1" } }));
  await store.put(screenKey("r1", "today"), JSON.stringify(today));
  const got = await readScreen({ env: { SCREENS: kv } as never, d1: null as never }, "today");
  expect(got?.as_of).toBe("2026-12-04");
});

it("reads a stored screen for the owner's narrowed answer, and a value that is not a screen of that name as nothing", async () => {
  const kv = memoryKv();
  const store = kvScreenStore(kv);
  const ctx = { env: { SCREENS: kv } as never, d1: null as never };
  const screen = (key: string, body: unknown) =>
    JSON.stringify({ key, as_of: "2026-12-04", built_at: "x", hash: "d".repeat(64), body });
  await store.put(RUN_POINTER_KEY, JSON.stringify({ run: "r1" }));
  await store.put(screenKey("r1", "today"), screen("today", { version: 1, sections: {} }));
  await store.put(screenKey("r1", "marks"), screen("watchlist", { version: 1, sections: {} }));
  await store.put(screenKey("r1", "watchlist"), "[1,2]");
  expect((await readStoredScreen(ctx, "today"))?.as_of).toBe("2026-12-04");
  expect(await readStoredScreen(ctx, "marks")).toBeNull();
  expect(await readStoredScreen(ctx, "watchlist")).toBeNull();
});
