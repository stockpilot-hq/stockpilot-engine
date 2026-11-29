import { describe, expect, it } from "vitest";
import { decideDeploy, decideFromReader } from "./deploy-decision";

describe("deploy decision (go, skip or fail)", () => {
  it("flag off: go", () => expect(decideDeploy(false)).toBe("go"));
  it("flag on: skip", () => expect(decideDeploy(true)).toBe("skip"));
  it.each([undefined, null, "true", 1, {}])("flag unreadable (%s): fail", (v) =>
    expect(decideDeploy(v)).toBe("fail"),
  );
  it("reads the flag through a reader", async () => {
    expect(await decideFromReader(async () => false)).toBe("go");
    expect(await decideFromReader(async () => true)).toBe("skip");
  });
  it("a crashing reader fails the run, it never reads as not paused", async () => {
    expect(
      await decideFromReader(async () => {
        throw new Error("boom");
      }),
    ).toBe("fail");
    expect(
      await decideFromReader(() => {
        throw new Error("sync boom");
      }),
    ).toBe("fail");
  });
});
