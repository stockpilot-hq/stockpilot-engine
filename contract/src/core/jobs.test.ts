import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import registry from "../../../config/jobs.json";
import { JobKind } from "./jobs";

const JOBS_DIR = join(import.meta.dirname, "../../../py/stockpilot/jobs");

describe("Job kinds come from the Job registry (config/jobs.json)", () => {
  it("are exactly the registered Jobs", () => {
    expect([...JobKind.options].sort()).toEqual(Object.keys(registry).sort());
  });
  it("refuse a kind the registry does not hold", () => {
    for (const gone of ["nightly", "weekly_review", "load_stock", "history", "ping", "mechanical"])
      expect(JobKind.safeParse(gone).success, gone).toBe(false);
  });
  it("every Job's code lives in a folder of its name, and every folder is registered", () => {
    const folders = readdirSync(JOBS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("__"))
      .map((d) => d.name);
    expect(folders.sort()).toEqual(Object.keys(registry).sort());
  });
});
