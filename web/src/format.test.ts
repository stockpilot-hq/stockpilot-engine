import { describe, expect, it } from "vitest";
import { plainText } from "./format";

describe("plainText", () => {
  it("turns feed entities into characters and leaves unknown ones alone", () => {
    expect(plainText("A &amp; B &#39;x&#39; &lt;y&gt; &unknown;")).toBe("A & B 'x' <y> &unknown;");
  });
});
