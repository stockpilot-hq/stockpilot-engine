// The list-and-pane frame as the Market screen uses it (RULES 2, 10, 27, 30, 31): rows that hold their own links, a line for a group with
// nothing in it, a chosen row that arrows and a click move, and a phone that shows the list alone until a row is opened.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import enWords from "./../words/shell.en.json";
import { ListAndPane, type Row } from "./ListAndPane";

const words = discoverWords({ "./words/shell.en.json": { default: enWords } }, "en");
type Item = Row & { label: string };
const ITEMS: Item[] = [
  {
    id: "a",
    label: "Alpha",
    group: "mine",
    groupLabel: "Yours",
    groupNote: "Strongest first",
    bare: true,
  },
  { id: "b", label: "Beta", group: "mine", groupLabel: "Yours", bare: true },
  {
    id: "none:in",
    label: "Nothing in India",
    group: "in",
    groupLabel: "India",
    bare: true,
    inert: true,
  },
  { id: "c", label: "Gamma", group: "w", groupLabel: "World", bare: true },
];

function show(items: Item[] = ITEMS) {
  return render(
    <WordsProvider value={words}>
      <ListAndPane
        items={items}
        label="Stocks"
        top={<p>tools</p>}
        renderRow={(it, ctx) => (
          <div>
            <button type="button" onClick={ctx.choose}>
              {it.label}
            </button>
            <a href="https://example.test">{`${it.label} link`}</a>
          </div>
        )}
        renderPane={(it) => <p data-testid="pane">{it.label}</p>}
      />
    </WordsProvider>,
  );
}
const current = () => document.querySelector('[aria-current="true"]')?.getAttribute("data-id");
const pane = () => screen.getByTestId("pane").textContent;
const press = (key: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  });

beforeEach(() => window.history.replaceState({}, "", "/market"));
afterEach(cleanup);

describe("ListAndPane with rows that hold their own links", () => {
  it("selects the first row that can be chosen, and shows it in the pane without opening it", () => {
    show();
    expect(current()).toBe("a");
    expect(pane()).toBe("Alpha");
    expect(document.querySelector(".lp")?.getAttribute("data-open")).toBe("list");
  });

  it("a row's own button chooses it and opens the pane; the link inside is still a plain link", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Gamma" }));
    expect(current()).toBe("c");
    expect(pane()).toBe("Gamma");
    expect(document.querySelector(".lp")?.getAttribute("data-open")).toBe("pane");
    expect(screen.getByRole("link", { name: "Gamma link" }).getAttribute("href")).toBe(
      "https://example.test",
    );
  });

  it("arrows step over a row that says nothing is there", async () => {
    show();
    await press("ArrowDown");
    expect(current()).toBe("b");
    await press("ArrowDown");
    expect(current()).toBe("c");
    await press("ArrowUp");
    expect(current()).toBe("b");
  });

  it("shows each group's label once with its note, and the line of a group with nothing in it", () => {
    show();
    expect(screen.getAllByText("Yours")).toHaveLength(1);
    expect(screen.getByText("Strongest first")).toBeTruthy();
    expect(screen.getByText("India")).toBeTruthy();
    expect(screen.getByText("Nothing in India")).toBeTruthy();
  });

  it("keeps the tools above the rows and says when there is nothing to choose", () => {
    show([]);
    expect(screen.getByText("tools")).toBeTruthy();
    expect(screen.queryByTestId("pane")).toBeNull();
  });

  it("the chosen row is named in the address, so a reload or a shared link lands on it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Beta" }));
    expect(new URLSearchParams(window.location.search).get("s")).toBe("b");
  });
});
