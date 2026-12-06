import { expect, it } from "vitest";
import { type MarkChange, newestRun, unseenMarks } from "./marks";

const mark = (isin: string, run: string): MarkChange => ({
  isin,
  symbol: "AAA",
  name: "AAA Mills",
  kind: "verdict",
  from: "Hold",
  to: "Buy",
  run,
});

it("a mark is unseen until its run is no newer than the run the person saw for the stock", () => {
  const items = [mark("A", "r2"), mark("A", "r3"), mark("B", "r3")];
  expect(unseenMarks(items, {}).length).toBe(3);
  expect(unseenMarks(items, { A: "r2" }).map((i) => `${i.isin}${i.run}`)).toEqual(["Ar3", "Br3"]);
  expect(unseenMarks(items, { A: "r3" }).map((i) => i.isin)).toEqual(["B"]);
});

it("mark all seen clears every mark up to its run and a later run is unseen again", () => {
  const items = [mark("A", "r2"), mark("B", "r3"), mark("A", "r4")];
  expect(unseenMarks(items, { "*": "r3" }).map((i) => i.run)).toEqual(["r4"]);
});

it("the newest run of a stock's marks is the one opening it marks seen", () => {
  expect(newestRun([mark("A", "r2"), mark("A", "r4"), mark("A", "r3")])).toBe("r4");
  expect(newestRun([])).toBeNull();
});
