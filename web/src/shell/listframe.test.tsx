// The frame Today, Watchlist, Ideas and Market and News share (#545): the list column holds the page's own head (title, as-of lines, banners),
// then its tools, then the rows; the stock pane stands beside it from the same top edge; the split is 30 / 70 and lives in one variable.

import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import enWords from "./../words/shell.en.json";
import { ListFrame } from "./ListFrame";

afterEach(cleanup);
const words = discoverWords({ "./words/shell.en.json": { default: enWords } }, "en");

function show(props: Partial<Parameters<typeof ListFrame>[0]> = {}) {
  return render(
    <WordsProvider value={words}>
      <ListFrame
        label="Stocks"
        open="list"
        onBack={() => {}}
        head={<h1>Today</h1>}
        top={<p>tools</p>}
        pane={<p>the pane</p>}
        {...props}
      >
        <p>rows</p>
      </ListFrame>
    </WordsProvider>,
  );
}

it("puts the head, then the tools, then the rows in the list column, and the pane beside it", () => {
  const { container } = show();
  const frame = container.querySelector(".lp") as HTMLElement;
  const [list, pane] = [...frame.children] as HTMLElement[];
  expect(list?.className).toContain("lp-list");
  expect(pane?.className).toContain("lp-pane");
  expect([...(list?.children ?? [])].map((c) => c.textContent)).toEqual(["Today", "tools", "rows"]);
  expect(frame.firstElementChild).toBe(list);
  expect(pane?.textContent).toContain("the pane");
});

it("the title is in the list column, so the pane's top edge is the title's: nothing sits above the frame", () => {
  const { container } = show();
  const h1 = screen.getByRole("heading", { name: "Today" });
  expect(h1.closest(".lp-list")).not.toBeNull();
  expect(container.firstElementChild?.className).toContain("lp");
});

it("keeps the head out of the sticky tools, so only the tools stay while the list scrolls", () => {
  show();
  expect(screen.getByText("tools").closest(".lp-top")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "Today" }).closest(".lp-top")).toBeNull();
});

it("on a phone shows the list or the pane, and the back button leaves the pane", () => {
  const back = vi.fn();
  const { container } = show({ open: "pane", onBack: back });
  expect(container.querySelector(".lp")?.getAttribute("data-open")).toBe("pane");
  fireEvent.click(screen.getByRole("button", { name: /Back to the list/ }));
  expect(back).toHaveBeenCalledOnce();
});

it("a table takes the whole width: the pane is not drawn beside it", () => {
  const { container } = show({ view: "table" });
  expect(container.querySelector(".lp")?.getAttribute("data-view")).toBe("table");
});

it("splits 30 / 70 in one variable, and no other stylesheet sets the split", () => {
  const css = readFileSync(`${__dirname}/shell.css`, "utf8");
  expect(css).toMatch(/--lp-split:\s*minmax\(0,\s*30fr\)\s*minmax\(0,\s*70fr\)/);
  expect(css.match(/--lp-split:/g)).toHaveLength(1);
});
