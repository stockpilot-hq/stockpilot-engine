// The frame Today, Watchlist, Ideas and Market and News share: the list column holds the tools, then the rows; the stock pane stands beside it
// from the same top edge; the page's title is the PageHead above the frame, never inside the list; the split lives in one variable.

import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import enWords from "./../words/shell.en.json";
import { ListFrame } from "./ListFrame";
import { PageHead } from "./PageHead";

afterEach(cleanup);
const words = discoverWords({ "./words/shell.en.json": { default: enWords } }, "en");

function show(props: Partial<Parameters<typeof ListFrame>[0]> = {}) {
  return render(
    <WordsProvider value={words}>
      <ListFrame
        label="Stocks"
        open="list"
        onBack={() => {}}
        top={<p>tools</p>}
        pane={<p>the pane</p>}
        {...props}
      >
        <p>rows</p>
      </ListFrame>
    </WordsProvider>,
  );
}

it("puts the tools, then the rows in the list column, and the pane beside it", () => {
  const { container } = show();
  const frame = container.querySelector(".lp") as HTMLElement;
  const [list, pane] = [...frame.children] as HTMLElement[];
  expect(list?.className).toContain("lp-list");
  expect(pane?.className).toContain("lp-pane");
  expect([...(list?.children ?? [])].map((c) => c.textContent)).toEqual(["tools", "rows"]);
  expect(screen.getByText("tools").closest(".lp-top")).not.toBeNull();
  expect(pane?.textContent).toContain("the pane");
});

it("the page head sits above the frame, apart from the list: label, headline, notes and buttons", () => {
  const { container } = render(
    <WordsProvider value={words}>
      <PageHead
        eyebrow="Today"
        title="Nothing to do today."
        notes={<p>Calls as of 3:30 pm</p>}
        actions={<button type="button">Print</button>}
      />
      <ListFrame label="Stocks" open="list" onBack={() => {}} pane={null}>
        <p>rows</p>
      </ListFrame>
    </WordsProvider>,
  );
  const h1 = screen.getByRole("heading", { level: 1, name: "Nothing to do today." });
  expect(h1.closest(".lp")).toBeNull();
  expect(container.firstElementChild?.tagName).toBe("HEADER");
  expect(screen.getByText("Calls as of 3:30 pm").closest(".ph-side")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Print" }).closest(".ph-side")).not.toBeNull();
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

it("sets the split in one variable: the list a third of the width, never under 340px nor over 460px", () => {
  const css = readFileSync(`${__dirname}/shell.css`, "utf8");
  expect(css).toMatch(/--lp-split:\s*clamp\(340px,\s*34%,\s*460px\)\s*minmax\(0,\s*1fr\)/);
  expect(css.match(/--lp-split:/g)).toHaveLength(1);
});
