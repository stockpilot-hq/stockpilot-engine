import { describe, expect, it } from "vitest";
import { decideDeploy, decideFromReader, skipAnnotation, skipNotice } from "./deploy-decision";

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

describe("a deploy skipped by the pause says so", () => {
  it("names who paused, when and why", () => {
    const n = skipNotice({
      actor: "agent",
      at: "2026-11-30 09:15",
      reason: "red smoke on the last deploy",
    });
    expect(n.title).toBe("Deploy skipped: releases are paused");
    expect(n.line).toBe(
      "Deploy skipped: releases paused by agent at 2026-11-30 09:15: red smoke on the last deploy",
    );
  });
  it("still says it when the log has no entry", () => {
    expect(skipNotice(undefined).line).toBe(
      "Deploy skipped: releases are paused (the pause log has no entry)",
    );
  });
  it("the public reason is capped at 200 characters and carries no control character", () => {
    const n = skipNotice({
      actor: "agent",
      at: "2026-11-30 09:15",
      reason: `bad\r\n::error::boom\u0007${"x".repeat(500)}`,
    });
    expect(n.line).not.toMatch(/\p{Cc}/u);
    expect(n.line.length).toBeLessThanOrEqual(
      "Deploy skipped: releases paused by agent at 2026-11-30 09:15: ".length + 200,
    );
  });
  it("a workflow command's data and properties are escaped", () => {
    expect(skipAnnotation({ title: "a,b:c%", line: "x%\r\ny" })).toBe(
      "::warning title=a%2Cb%3Ac%25::x%25%0D%0Ay",
    );
  });
  it("a skip is a warning annotation, never an error", () => {
    expect(skipAnnotation(skipNotice(undefined))).toMatch(
      /^::warning title=Deploy skipped%3A releases are paused::/,
    );
  });
});
