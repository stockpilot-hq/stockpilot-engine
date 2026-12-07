// The Worker's typed read of one screen at the run the pointer lists for it (#502). Made-up data only.
import { RUN_POINTER_KEY, screenKey } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { memoryKv } from "../controls/controls";
import { readScreen } from "./reader";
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
