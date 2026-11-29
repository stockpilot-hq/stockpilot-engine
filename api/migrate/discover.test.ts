import { describe, expect, it } from "vitest";
import { buildInfo, deployedConfig, repoRoot } from "./discover";

describe("buildInfo.productionDb follows the config being deployed", () => {
  it("reads wrangler.toml by default and the named config when WRANGLER_CONFIG says so", () => {
    expect(deployedConfig({})).toBe("wrangler.toml");
    expect(deployedConfig({ WRANGLER_CONFIG: "wrangler.account2.toml" })).toBe(
      "wrangler.account2.toml",
    );
    const one = buildInfo(repoRoot, "wrangler.toml");
    const two = buildInfo(repoRoot, "wrangler.account2.toml");
    expect(one.productionDb).not.toBe("");
    expect(two.productionDb).not.toBe("");
    expect(two.productionDb).not.toBe(one.productionDb);
    expect(two.previewDb).toBe(one.previewDb);
  });
  it("ignores anything that is not a wrangler config file name", () => {
    for (const bad of ["../x.toml", "/etc/passwd", "wrangler.toml; rm", "package.json"])
      expect(deployedConfig({ WRANGLER_CONFIG: bad })).toBe("wrangler.toml");
  });
});
