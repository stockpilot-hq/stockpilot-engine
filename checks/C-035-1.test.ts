// C-035-1: no code in the calls folder updates or deletes a stored call (calls are a record).
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("C-035-1 no code in the calls folder updates or deletes a call", () => {
  for (const f of readdirSync(new URL("../api/src/calls/", import.meta.url)).filter((n) =>
    n.endsWith(".ts"),
  ))
    expect(readFileSync(new URL(`../api/src/calls/${f}`, import.meta.url), "utf8"), f).not.toMatch(
      /(update|delete\s+from)\s+calls\b/i,
    );
});
