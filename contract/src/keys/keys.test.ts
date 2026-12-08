import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyseOverlayName,
  callOverlayName,
  isPointerKey,
  isScreenKey,
  NEWS_DAYS_OVERLAY,
  NEWS_LATEST_OVERLAY,
  newsDayOverlayName,
  overlayPointerKey,
  RUN_POINTER_KEY,
  screenKey,
  stockScreenName,
} from "./keys";
import vector from "./vector.json";

const make: Record<string, (a: string, b: string) => string> = {
  screen: (run, name) => screenKey(run, name),
  runPointer: () => RUN_POINTER_KEY,
  overlay: (name) => overlayPointerKey(name),
  analyseOverlay: (symbol) => overlayPointerKey(analyseOverlayName(symbol)),
  callOverlay: (symbol) => overlayPointerKey(callOverlayName(symbol)),
  newsDayOverlay: (day) => overlayPointerKey(newsDayOverlayName(day)),
  newsDaysOverlay: () => overlayPointerKey(NEWS_DAYS_OVERLAY),
  newsLatestOverlay: () => overlayPointerKey(NEWS_LATEST_OVERLAY),
  stockScreen: (symbol) => stockScreenName(symbol),
};

describe("key formats", () => {
  it.each(vector.cases)("$key $args makes $expect", ({ key, args, expect: want }) => {
    expect(
      (make[key] as (a: string, b: string) => string)(args[0] as string, args[1] as string),
    ).toBe(want);
  });

  it("tells a store key from text the Worker must refuse", () => {
    expect(isScreenKey("screen:r1:market")).toBe(true);
    expect(isScreenKey("screen:r1")).toBe(false);
    expect(isScreenKey("screen:../x:market")).toBe(false);
    expect(isPointerKey("pointer:run")).toBe(true);
    expect(isPointerKey("pointer:overlay:analyse.M-and-M")).toBe(true);
    expect(isPointerKey("pointer:overlay:a/b")).toBe(false);
    expect(isPointerKey("pointer:other")).toBe(false);
  });

  it("is the only place in the code that spells a key format", () => {
    const root = join(__dirname, "../../..");
    const spelled = /["'`](screen:|pointer:|part:\$\{)/;
    const skip = [
      "node_modules",
      "generated",
      "keys_generated.py",
      "fixtures",
      "__pycache__",
      ".venv",
    ];
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (skip.includes(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|py)$/.test(name) && !/\.test\.tsx?$|^test_/.test(name)) {
          const rel = p.slice(root.length + 1);
          if (rel === "contract/src/keys/keys.ts") continue;
          readFileSync(p, "utf8")
            .split("\n")
            .forEach((line, i) => {
              if (/^\s*(\/\/|\*|\/\*|#)/.test(line)) return;
              if (spelled.test(line)) found.push(`${rel}:${i + 1}`);
            });
        }
      }
    };
    for (const d of ["api/src", "web/src", "py/stockpilot", "contract/src", "tools"])
      walk(join(root, d));
    expect(found).toEqual([]);
  });
});
