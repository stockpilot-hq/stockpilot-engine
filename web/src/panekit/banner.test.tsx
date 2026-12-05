import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import { Bannered } from "./index";

const words = discoverWords(
  { "./words/panes.en.json": { default: (await import("../words/panes.en.json")).default } },
  "en",
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function mount(ui: React.ReactNode, answers: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) =>
      u in answers ? Response.json(answers[u]) : Response.json({}, { status: 404 }),
    ),
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>{ui}</WordsProvider>
    </QueryClientProvider>,
  );
}

describe("banner flags", () => {
  it("a screen not yet live shows only its banner", async () => {
    mount(<Bannered screen="funds">secret</Bannered>, { "/api/flags": { flags: {} } });
    expect(await screen.findByTestId("banner-funds")).toBeTruthy();
    expect(screen.queryByText("secret")).toBeNull();
  });
  it("the owner's switch opens it", async () => {
    mount(<Bannered screen="funds">inside</Bannered>, {
      "/api/flags": { flags: { "banner.funds": false } },
    });
    expect(await screen.findByText("inside")).toBeTruthy();
  });
  it("a bannered section leaves its neighbours alone", async () => {
    mount(
      <>
        <Bannered screen="today" section="market">
          market
        </Bannered>
        <Bannered screen="today" section="calls">
          calls
        </Bannered>
      </>,
      { "/api/flags": { flags: { "banner.today.market": true } } },
    );
    expect(await screen.findByTestId("banner-today-market")).toBeTruthy();
    expect(screen.getByText("calls")).toBeTruthy();
  });
  it("a quiet section that is parked leaves nothing behind, not even a banner", async () => {
    mount(
      <>
        <Bannered screen="stock" section="similar" quiet>
          similar
        </Bannered>
        <Bannered screen="stock" section="chart" quiet>
          chart
        </Bannered>
      </>,
      { "/api/flags": { flags: {} } },
    );
    expect(await screen.findByText("chart")).toBeTruthy();
    expect(screen.queryByText("similar")).toBeNull();
    expect(screen.queryByTestId("banner-stock-similar")).toBeNull();
  });
});
