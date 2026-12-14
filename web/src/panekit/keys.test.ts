// The one key shape and the persisted-cache rule over it: which kinds are saved for the next open, and a failure when a key's shape changes.
import { describe, expect, it } from "vitest";
import {
  adminKey,
  feedbackKey,
  flagsKey,
  isPersistedKey,
  overlayKey,
  ownerDataKey,
  routeKey,
  runKey,
  screenKey,
  syncKey,
} from "./keys";

// Every key the web writes: its literal shape, and whether a reload keeps it. Add a key here or the guard below fails.
const KEYS: { name: string; key: readonly unknown[]; shape: unknown[]; persisted: boolean }[] = [
  { name: "screen", key: screenKey("today"), shape: ["pane", "screen", "today"], persisted: true },
  { name: "route", key: routeKey("/api/x"), shape: ["pane", "/api/x"], persisted: true },
  { name: "run", key: runKey("today", "r1"), shape: ["screen", "today", "r1"], persisted: false },
  { name: "owner data", key: ownerDataKey, shape: ["owner-data"], persisted: false },
  { name: "overlay", key: overlayKey("prices"), shape: ["overlay", "prices"], persisted: false },
  { name: "flags", key: flagsKey, shape: ["flags"], persisted: false },
  {
    name: "admin overview",
    key: adminKey("overview"),
    shape: ["admin", "overview"],
    persisted: false,
  },
  { name: "admin state", key: adminKey("state"), shape: ["admin", "state"], persisted: false },
  { name: "admin limits", key: adminKey("limits"), shape: ["admin", "limits"], persisted: false },
  {
    name: "admin monitor",
    key: adminKey("monitor"),
    shape: ["admin", "monitor"],
    persisted: false,
  },
  { name: "feedback", key: feedbackKey, shape: ["feedback"], persisted: false },
  { name: "sync", key: syncKey, shape: ["sync"], persisted: false },
];

describe("cache keys", () => {
  it.each(KEYS)("$name: shape and persistence", ({ key, shape, persisted }) => {
    expect([...key]).toEqual(shape);
    expect(isPersistedKey(key)).toBe(persisted);
  });

  it("saves only screen and route reads for the next open", () => {
    expect(KEYS.filter((k) => k.persisted).map((k) => k.name)).toEqual(["screen", "route"]);
  });

  it("no query key is written outside the module", () => {
    const files = import.meta.glob(["../**/*.ts", "../**/*.tsx", "!../**/*.test.*"], {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const inModule = ["./keys.ts", "./readScreen.ts", "./screenReading.ts"];
    const writers = Object.entries(files)
      .filter(([f]) => !inModule.includes(f))
      .filter(([, src]) => /queryKey:\s*(\[|")/.test(src) || /\breadScreenFor\(/.test(src))
      .map(([f]) => f);
    expect(writers).toEqual([]);
    expect(Object.keys(files).length).toBeGreaterThan(50);
  });
});
