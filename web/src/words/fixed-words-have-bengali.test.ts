// The build fails on any fixed word without Bengali.
import { expect, it } from "vitest";
import { assertWordsComplete } from "./core";

it("a fixed word without Bengali fails the build", () => {
  expect(() => assertWordsComplete({ "a.en": { k: "Sell" }, "a.bn": { k: "" } })).toThrow(/a\.k/);
  expect(() =>
    assertWordsComplete({ "a.en": { k: "Sell" }, "a.bn": { k: "বিক্রি (Sell)" } }),
  ).not.toThrow();
});
