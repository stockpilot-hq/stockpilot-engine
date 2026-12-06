import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useFold } from "./fold";

// Fold state is a convenience kept in the browser: whatever the browser gives back, the page still opens as it says.
const fold = { key: "sp.test.fold", open: ["a"] };
const states = (r: ReturnType<typeof useFold>, ids: string[]) => ids.map((i) => r.isOpen(i));

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("starts as the page says, and an owner's choice wins over it", () => {
  localStorage.setItem(fold.key, JSON.stringify({ a: false, b: true }));
  const { result } = renderHook(() => useFold(fold));
  expect(states(result.current, ["a", "b", "c"])).toEqual([false, true, false]);
});

it("ignores a corrupt or wrongly shaped saved value", () => {
  for (const bad of ["{not json", "[1,2]", "null", '"x"', '{"a":"no","b":1}']) {
    localStorage.setItem(fold.key, bad);
    const { result } = renderHook(() => useFold(fold));
    expect(states(result.current, ["a", "b"])).toEqual([true, false]);
  }
});

it("still works when the browser refuses to read or save", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  const { result } = renderHook(() => useFold(fold));
  expect(result.current.isOpen("a")).toBe(true);
});

it("with no fold given, every group is open and it is not foldable", () => {
  const { result } = renderHook(() => useFold(undefined));
  expect([result.current.isOpen("a"), result.current.foldable]).toEqual([true, false]);
});
