import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import { HoldBanner, istClock } from "./hold";

const words = discoverWords(
  { "./words/shell.en.json": { default: (await import("../words/shell.en.json")).default } },
  "en",
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function mount(status: unknown, onWrite: () => void) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(status)),
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <HoldBanner />
        <button type="button" data-write onClick={onWrite}>
          save
        </button>
      </WordsProvider>
    </QueryClientProvider>,
  );
}

it("a manual hold shows the banner and a write button does nothing", async () => {
  const wrote = vi.fn();
  mount({ on: true, kind: "manual", until: "2026-11-29T10:10:00.000Z", minutes: 7 }, wrote);
  expect((await screen.findByTestId("hold-banner")).textContent).toBe(
    "Updating, read-only, back in about 7 minutes",
  );
  fireEvent.click(screen.getByText("save"));
  expect(wrote).not.toHaveBeenCalled();
});

it("a limit hold says when data comes back, and no hold shows nothing and lets writes through", async () => {
  mount({ on: true, kind: "limit", until: "2026-11-30T00:00:00.000Z", minutes: 600 }, vi.fn());
  expect((await screen.findByTestId("hold-banner")).textContent).toBe(
    "Data paused until 5:30 am IST",
  );
  cleanup();
  const wrote = vi.fn();
  mount({ on: false, kind: null, until: null, minutes: 0 }, wrote);
  await Promise.resolve();
  fireEvent.click(screen.getByText("save"));
  expect(wrote).toHaveBeenCalled();
  expect(screen.queryByTestId("hold-banner")).toBeNull();
  expect(istClock("2026-11-29T18:00:00Z")).toBe("11:30 pm IST");
});
