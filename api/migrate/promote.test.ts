import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./discover";
import { extractWhatsNew, judgeSmoke, prNumbers, runSmoke } from "./promote";

const yml = readFileSync(join(repoRoot, ".github/workflows/promote.yml"), "utf8");

describe("promote.yml", () => {
  it("both deploy paths take the one decision, built before it runs, with no shell hiding a crash", () => {
    const wf = join(repoRoot, ".github/workflows");
    for (const file of ["promote.yml", "deploy-account2.yml"]) {
      const text = readFileSync(join(wf, file), "utf8");
      expect(text, file).not.toMatch(/curl[^\n]*\/api\/status/);
      expect(text, file).not.toMatch(/paused=\$\(/);
      const decides = text.match(/migrate\/deploy-decision\.ts/g) ?? [];
      expect(decides.length, file).toBeGreaterThanOrEqual(file === "promote.yml" ? 2 : 1);
    }
    // In each job the install comes before the decision.
    for (const job of yml.split(/\n {2}(?=[a-z0-9-]+:\n {4}if:)/).slice(1)) {
      expect(job.indexOf("pnpm install"), job.slice(0, 40)).toBeGreaterThan(-1);
      expect(job.indexOf("pnpm install")).toBeLessThan(job.indexOf("deploy-decision.ts"));
    }
  });
  it("no workflow uploads production unless the decision is go", () => {
    const wf = join(repoRoot, ".github/workflows");
    const steps: [string, string][] = [];
    for (const file of readdirSync(wf)) {
      const text = readFileSync(join(wf, file), "utf8");
      for (const step of text.split("\n      - "))
        if (/wrangler deploy|:refs\/heads\/production/.test(step)) steps.push([file, step]);
    }
    expect(steps.map(([f]) => f).sort()).toEqual(
      expect.arrayContaining(["deploy-account2.yml", "promote.yml", "promote.yml"]),
    );
    for (const [file, step] of steps)
      expect(step, `${file}: ${step.split("\n")[0]}`).toContain(
        "steps.decide.outputs.decision == 'go'",
      );
  });
  it("every step after the decision waits on it", () => {
    const gated = yml
      .split("\n      - ")
      .filter(
        (s) =>
          s.startsWith("name: ") &&
          /(Move production|Re-run green main|What's new|Wait for|Smoke check)/.test(s),
      );
    expect(gated.length).toBeGreaterThanOrEqual(5);
    for (const step of gated)
      expect(step, step.split("\n")[0]).toContain("steps.decide.outputs.decision == 'go'");
  });
  it("re-runs green main before moving production, then posts What's new and runs one smoke check", () => {
    const at = (s: string) => yml.indexOf(s);
    expect(at("Re-run green main")).toBeLessThan(at("Move production"));
    expect(at("Move production")).toBeLessThan(at("Post What's new"));
    expect(at("Post What's new")).toBeLessThan(at("Wait for Workers Builds"));
    expect(at("Wait for Workers Builds")).toBeLessThan(at("Smoke check"));
    expect(yml).not.toContain("production check and store");
    expect(yml).toContain("refs/heads/production");
  });
});

describe("What's new lines", () => {
  it("reads the English and Bengali lines of a PR body", () => {
    const body =
      "Refs x\n\n- What's new (en): Funds now sit under Portfolio.\n- What's new (bn): ফান্ড এখন পোর্টফোলিওর নিচে।\n";
    expect(extractWhatsNew(7, body)).toEqual({
      pr: 7,
      en: "Funds now sit under Portfolio.",
      bn: "ফান্ড এখন পোর্টফোলিওর নিচে।",
    });
  });
  it("skips a PR with only one language or none", () => {
    expect(extractWhatsNew(1, "What's new (en): only english")).toBeNull();
    expect(extractWhatsNew(1, "nothing")).toBeNull();
  });
  it("finds PR numbers in squash and merge-queue subjects", () => {
    expect(prNumbers(["Add pane (#12)", "fix (#13)", "no number", "Add pane (#12)"])).toEqual([
      12, 13,
    ]);
  });
});

describe("judgeSmoke", () => {
  it("is green when the deployed commit answers", () =>
    expect(judgeSmoke("a", { version: "a", paused: false, db: "ok" })).toMatchObject({ ok: true }));
  it("is not red while the database refuses", () =>
    expect(judgeSmoke("a", { version: "a", paused: false, db: "refused" }).ok).toBe(true));
  it("is not a verdict while another version is still serving", () =>
    expect(judgeSmoke("a", { version: "b", paused: false })).toMatchObject({
      ok: true,
      pending: true,
    }));
  it("is red when the status does not answer", () => expect(judgeSmoke("a", null).ok).toBe(false));
});

describe("the deploy smoke check", () => {
  const up = { version: "abc", paused: false, db: "ok" };
  it("green does not roll back", async () => {
    const reds: string[] = [];
    const r = await runSmoke("abc", {
      status: async () => up,
      onRed: async (d) => void reds.push(d),
      sleep: async () => {},
    });
    expect(r.ok).toBe(true);
    expect(reds).toHaveLength(0);
  });
  it("red on both runs rolls back and pauses through onRed, once", async () => {
    const reds: string[] = [];
    const r = await runSmoke("abc", {
      status: async () => null,
      onRed: async (d) => void reds.push(d),
      sleep: async () => {},
    });
    expect(r.ok).toBe(false);
    expect(reds).toEqual(["smoke: status did not answer"]);
  });
  it("red that clears on the second run does not roll back", async () => {
    let n = 0;
    const reds: string[] = [];
    const r = await runSmoke("abc", {
      status: async () => (++n === 1 ? null : up),
      onRed: async (d) => void reds.push(d),
      sleep: async () => {},
    });
    expect(r.ok).toBe(true);
    expect(reds).toHaveLength(0);
  });
  it("a database that refuses is amber, not red", async () => {
    const r = await runSmoke("abc", {
      status: async () => ({ ...up, db: "refused" }),
      onRed: async () => {
        throw new Error("must not roll back");
      },
      sleep: async () => {},
    });
    expect(r.ok).toBe(true);
  });
});
