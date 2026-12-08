// The Watchlist picks the watched stocks out of the `watchlist` screen with the owner-data call, and writes stars and Hide through the
// API; every state draws.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import pane from "./index";
import { watchedRows } from "./rows";

window.matchMedia ??= ((q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as never) as never;
vi.mock("../../charts/StockChart", () => ({ StockChart: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Over = Record<string, unknown>;
const stock = (symbol: string, over: Over = {}) => ({
  symbol,
  isin: `INE000${symbol}000`,
  name: symbol.toLowerCase(),
  sector: null,
  price: 123.4,
  prev_close: 120,
  price_on: "2026-11-27",
  delivery_pct: null,
  spark: [],
  rank: null,
  verdict: null,
  chance: null,
  stop_at: null,
  call_on: null,
  ...over,
});
const screenOf = (stocks: unknown[]) => ({
  key: "watchlist",
  as_of: "2026-11-27",
  built_at: "2026-11-27T20:00:00+05:30",
  hash: "w".repeat(64),
  body: { version: 1, sections: { stocks: { as_of: "2026-11-27", stocks } } },
});
const star = (id: string, over: Over = {}) => ({
  id,
  kind: "stock",
  name: null,
  isin: `INE000${id}000`,
  added_at: "2026-11-01T10:00:00+05:30",
  ...over,
});
const owner = (over: Over = {}) => ({
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  money_left: null,
  ...over,
});

describe("rows", () => {
  it("gives a stock with no forecast no strength, so no meter is drawn", () => {
    const { rows } = watchedRows(
      [stock("AAA", { verdict: "No view yet", chance: null })],
      owner({ watch: [star("AAA"), star("BBB")] }) as never,
    );
    expect(rows.map((r) => [r.id, r.verdict, r.strength])).toEqual([
      ["AAA", null, null],
      ["BBB", null, null],
    ]);
  });
  it("gives a held stock the size rule trims the word Trim, the word its pane shows, whatever the call says (#541)", () => {
    const { rows } = watchedRows(
      [
        stock("AAA", { verdict: "Hold", chance: 0.5 }),
        stock("BBB", { verdict: "Hold", chance: 0.5 }),
      ],
      owner({
        watch: [star("AAA"), star("BBB")],
        held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 100 }],
      }) as never,
    );
    expect(rows.map((r) => [r.id, r.verdict])).toEqual([
      ["AAA", "trim"],
      ["BBB", "keep"],
    ]);
  });
  it("carries the levels that change our view into the row, for the live price to be compared with", () => {
    const { rows } = watchedRows(
      [stock("AAA", { verdict: "Buy", chance: 0.6, up_at: 120, down_at: 90 }), stock("BBB", {})],
      owner({ watch: [star("AAA"), star("BBB")] }) as never,
    );
    expect(rows.map((r) => [r.id, r.levels])).toEqual([
      ["AAA", { up_at: 120, down_at: 90 }],
      ["BBB", { up_at: undefined, down_at: undefined }],
    ]);
  });
  it("carries the momentum rank into the row, in the order the owner added the stocks", () => {
    const { rows } = watchedRows(
      [stock("BBB", { rank: 2 }), stock("AAA", { rank: 9 }), stock("ZZZ")],
      owner({ watch: [star("ZZZ"), star("AAA"), star("BBB")] }) as never,
    );
    expect(rows.map((r) => [r.id, r.rank])).toEqual([
      ["ZZZ", null],
      ["AAA", 9],
      ["BBB", 2],
    ]);
  });
  it("leaves funds out of the stock rows, shows a missing chance as empty and a stock the screen does not hold as bare", () => {
    const { rows } = watchedRows(
      [stock("AAA", { verdict: "Buy", chance: 0.62 })],
      owner({
        watch: [star("AAA"), star("BBB"), { ...star("F1"), kind: "fund", isin: null }],
      }) as never,
    );
    expect(rows.map((r) => [r.id, r.strength, r.price])).toEqual([
      ["AAA", 62, 123.4],
      ["BBB", null, null],
    ]);
  });
  it("finds a renamed stock by its ISIN", () => {
    const { rows } = watchedRows(
      [stock("NEWNAME", { isin: "INE000OLD000" })],
      owner({ watch: [star("OLD")] }) as never,
    );
    expect(rows.map((r) => r.id)).toEqual(["NEWNAME"]);
  });
});

function mount(stocks: unknown[], mine: unknown = owner(), flags: Over = {}) {
  const answer = screenAnswers({ watchlist: screenOf(stocks) }, mine);
  const fetchMock = vi.fn(async (u: string, _i?: RequestInit) =>
    u.startsWith("/api/flags") ? Response.json({ flags }) : answer(u),
  );
  vi.stubGlobal("fetch", fetchMock);
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  const C = pane.Component;
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <C />
      </WordsProvider>
    </QueryClientProvider>,
  );
  return { fetchMock, view };
}

const order = () =>
  screen
    .getAllByRole("button")
    .filter((b) => b.classList.contains("lrow"))
    .map((b) => b.textContent?.match(/aaa|bbb|ccc|ddd|eee|zzz/)?.[0]);
const pickSort = (id: string) =>
  fireEvent.change(screen.getByLabelText("Sort"), { target: { value: id } });

const PARTS = ["name", "symbol", "role", "call", "price", "move", "star"];

describe("Watchlist pane", () => {
  it("draws the shared stock row and puts the title in the page head above the list and pane", async () => {
    mount(
      [
        stock("AAA", { verdict: "Buy", chance: 0.62 }),
        stock("BBB", { verdict: "Weak", chance: 0.3 }),
      ],
      owner({ watch: [star("AAA"), star("BBB")] }),
    );
    await screen.findAllByTestId("stock-row");
    // #545: the one stock row, and the pane level with the title (it starts where the list column starts)
    for (const r of screen.getAllByTestId("stock-row")) {
      expect(
        [...r.querySelectorAll("[data-part]")].map((e) => e.getAttribute("data-part")),
      ).toEqual(PARTS);
      expect(r.querySelectorAll(".lline").length).toBeLessThanOrEqual(1);
    }
    const frame = document.querySelector(".lp") as HTMLElement;
    expect(frame.firstElementChild?.className).toContain("lp-list");
    expect(frame.lastElementChild?.className).toContain("lp-pane");
    // the title is the page head right above the frame, never inside the list
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.closest(".lp")).toBeNull();
    expect(h1.closest(".ph")?.nextElementSibling).toBe(frame);
  });

  it("says so when nothing is watched", async () => {
    mount([stock("AAA")]);
    expect(await screen.findByText(/Nothing on the watchlist yet/)).toBeTruthy();
  });

  it("draws the stocks the owner watches and not the others, a fund and a hidden stock", async () => {
    mount(
      [stock("AAA", { verdict: "Buy", chance: 0.62 }), stock("CCC"), stock("OTHER")],
      owner({
        watch: [star("AAA"), star("F1", { kind: "fund", isin: null, name: "f1" }), star("CCC")],
        not_now: [
          {
            symbol: "CCC",
            isin: "INE000CCC000",
            until: "2026-12-20T10:00:00+05:30",
            created_at: "2026-11-20T10:00:00+05:30",
          },
        ],
      }),
    );
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    expect(screen.getByTestId("asof").textContent).toMatch(/^List as of .*3:30 pm$/);
    expect(screen.getByText("f1")).toBeTruthy();
    expect(screen.getByText("ccc")).toBeTruthy(); // in Hidden for now
    expect(screen.queryByText("other")).toBeNull();
  });

  it("opens with one screen request and the owner call, and never reads the old routes", async () => {
    const { fetchMock } = mount([stock("AAA")], owner({ watch: [star("AAA")] }));
    await screen.findAllByText("aaa");
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    const count = (prefix: string) => urls.filter((u) => u.startsWith(prefix)).length;
    // The stock pane beside the list reads its own shard; the tab itself reads its screen once, narrowed to the owner, with no pointer read.
    expect([count("/api/my/screen/watchlist"), count("/api/owner-data")]).toEqual([1, 1]);
    expect(count("/api/screen/")).toBe(1); // the stock pane's shard only
    expect(urls.filter((u) => /^\/api\/(today|watchlist)/.test(u))).toEqual([]);
  });

  it("lists a stock with no call alphabetically and says its rank", async () => {
    mount(
      [stock("BBB", { rank: 2 }), stock("AAA", { rank: 9 }), stock("ZZZ")],
      owner({ watch: [star("ZZZ"), star("AAA"), star("BBB")] }),
    );
    await screen.findAllByText("bbb");
    expect(order()).toEqual(["aaa", "bbb", "zzz"]);
    expect(screen.getByText(/Rank 2/)).toBeTruthy();
    expect(screen.getByText(/Rank 9/)).toBeTruthy();
    expect(screen.queryByText(/Rank null/)).toBeNull();
  });

  it("draws no model pill and no meter on a row: the model's read is in the stock's pane (#545)", async () => {
    const model = (call: string, two_views: boolean) => ({
      on: "2026-11-26",
      call,
      chance_pct: 60,
      two_views,
    });
    mount(
      [
        stock("AAA", { verdict: "Weak", chance: 0.3, model_view: model("buy", true) }),
        stock("BBB", { verdict: "Weak", chance: 0.3, model_view: model("avoid", false) }),
        stock("CCC", { verdict: "Weak", chance: 0.3 }),
      ],
      owner({ watch: [star("AAA"), star("BBB"), star("CCC")] }),
    );
    await screen.findAllByText("aaa");
    expect(document.querySelector(".lmodel, .lmark, .lmeter, [data-testid=model-line]")).toBeNull();
  });

  it("removing a star deletes it through the API", async () => {
    const { fetchMock } = mount(
      [stock("AAA", { verdict: "Buy", chance: 0.62 })],
      owner({ watch: [star("AAA")] }),
    );
    fireEvent.click(await screen.findByLabelText("Watch this stock"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u, i]) => u === "/api/watchlist/AAA" && i?.method === "DELETE"),
      ).toBe(true),
    );
  });

  it("shows the failed state with Try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "x" }, { status: 500 })),
    );
    const words = discoverWords(
      import.meta.glob("../../words/*.json", { eager: true }) as never,
      "en",
    );
    const C = pane.Component;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <WordsProvider value={words}>
          <C />
        </WordsProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Try again")).toBeTruthy();
  });
});

describe("a stock named in the address (search keeps the tab)", () => {
  const at = (s: string) => window.history.replaceState({}, "", s ? `/watchlist?s=${s}` : "/");
  afterEach(() => at(""));
  const two = () =>
    mount([stock("AAA"), stock("BBB"), stock("OUT")], owner({ watch: [star("AAA"), star("BBB")] }));

  it("selects a listed stock and scrolls its row into view", async () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    at("BBB");
    two();
    await screen.findAllByText("bbb");
    await waitFor(() => {
      const row = document.querySelector('.lrow[aria-current="true"]');
      expect(row?.textContent).toMatch(/bbb/);
    });
    expect(scroll).toHaveBeenCalled();
    expect(screen.queryByTestId("not-in-list")).toBeNull();
  });

  it("shows an unlisted stock in the pane with 'Not in this list · Add to watchlist'", async () => {
    at("OUT");
    two();
    const line = await screen.findByTestId("not-in-list");
    expect(line.textContent).toBe("Not in this list · Add to watchlist");
    expect(document.querySelector('.lrow[aria-current="true"]')).toBeNull();
    expect(screen.getByTestId("stock-detail")).toBeTruthy();
  });

  it("the Add to watchlist in that line stars the stock through the API", async () => {
    at("OUT");
    const { fetchMock } = two();
    await userEvent.click(await screen.findByRole("button", { name: "Add to watchlist" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u, i]) => u === "/api/watchlist" && i?.method === "POST"),
      ).toBe(true),
    );
  });

  it("opens the pane full screen on a phone only", async () => {
    at("BBB");
    window.matchMedia = ((q: string) => ({ matches: true, media: q }) as never) as never;
    two();
    await screen.findAllByText("bbb");
    await waitFor(() =>
      expect(document.querySelector(".lp")?.getAttribute("data-open")).toBe("pane"),
    );
  });
  it("keeps the list in front on a wider screen", async () => {
    at("BBB");
    window.matchMedia = ((q: string) => ({ matches: false, media: q }) as never) as never;
    two();
    await screen.findAllByText("bbb");
    await waitFor(() => expect(document.querySelector('.lrow[aria-current="true"]')).toBeTruthy());
    expect(document.querySelector(".lp")?.getAttribute("data-open")).toBe("list");
  });
});

describe("date added", () => {
  const watched = owner({ watch: [star("AAA")] });
  it("is shown by default, at the end of the row's one line", async () => {
    mount([stock("AAA", { verdict: "Buy", chance: 0.62 })], watched);
    const line = await screen.findByTestId("wl-quote");
    expect(line.textContent).toBe("Added 1 Nov");
    expect(document.querySelectorAll(".lline")).toHaveLength(1);
  });
  it("is hidden when the owner switches the section off", async () => {
    mount([stock("AAA", { verdict: "Buy", chance: 0.62 })], watched, {
      "banner.watchlist.added": true,
    });
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByTestId("wl-quote")).toBeNull());
  });
});

describe("price columns", () => {
  const watched = owner({ watch: [star("AAA")] });
  const priced = (over: Over) =>
    stock("AAA", { verdict: "Buy", chance: 0.62, delivery_pct: 54.5, ...over });
  const noDate = { "banner.watchlist.added": true }; // the date added has its own tests above
  it("maps the delivery share into the row, empty when we hold none", () => {
    const { rows } = watchedRows(
      [
        priced({}),
        priced({ symbol: "BBB", isin: "INE000BBB000", delivery_pct: null }),
        stock("CCC"),
      ] as never,
      owner({ watch: [star("AAA"), star("BBB"), star("CCC")] }) as never,
    );
    expect(rows.map((r) => r.delivery)).toEqual([54.5, null, null]);
  });
  it("shows the day move beside the price, and the delivery share inside the row", async () => {
    mount([priced({})], watched, noDate);
    const quote = await screen.findByTestId("wl-quote");
    await waitFor(() => expect(quote.textContent).toBe("Delivery 54.5%"));
    const row = quote.closest(".lrow") as HTMLElement; // the meta is inside the row, not under it
    expect(row.querySelector(".lmv")?.textContent).toBe("+2.8%");
  });
  it("shows only what we hold: no delivery share, no part of the line about it", async () => {
    mount([priced({ delivery_pct: null, rank: 12 })], watched, noDate);
    const quote = await screen.findByTestId("wl-quote");
    await waitFor(() => expect(quote.textContent).toBe("Rank 12"));
  });
  it("shows no quote line for a watched stock the screen holds no price for", async () => {
    mount([], watched, noDate);
    expect((await screen.findAllByText("AAA")).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByTestId("wl-quote")).toBeNull());
  });
});

describe("the headline sentence", () => {
  it("is left out while no watched stock has a call: no 'best chance 0%'", async () => {
    mount([stock("AAA")], owner({ watch: [star("AAA")] }));
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("close to a buy");
  });
});

describe("grouping and sort menu", () => {
  const stocks = [
    stock("BBB", { verdict: "Buy", chance: 0.55, price: 110, prev_close: 100 }),
    stock("AAA", { verdict: "Buy", chance: 0.7, price: 95, prev_close: 100 }),
    stock("DDD", { verdict: "Sell", chance: 0.3, price: 101, prev_close: 100 }),
    stock("CCC", { verdict: "Weak", chance: 0.4, price: 100, prev_close: 100 }),
    stock("EEE", { verdict: "Buy", prev_close: null }),
  ];
  const mine = () =>
    owner({
      watch: [
        star("AAA", { added_at: "2026-11-05T10:00:00+05:30" }),
        star("BBB", { added_at: "2026-11-09T10:00:00+05:30" }),
        star("CCC", { added_at: "2026-11-01T10:00:00+05:30" }),
        star("DDD", { added_at: "2026-11-02T10:00:00+05:30" }),
        star("EEE", { added_at: "2026-11-08T10:00:00+05:30" }),
      ],
    });
  afterEach(() => sessionStorage.clear());

  it("shows Sell and Weak first, then the rest, alphabetical inside each group by default", async () => {
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    expect(order()).toEqual(["ddd", "ccc", "aaa", "bbb", "eee"]);
    const opts = [...screen.getByLabelText("Sort").querySelectorAll("option")];
    expect(opts.map((o) => o.textContent)).toEqual([
      "A–Z",
      "Today's move",
      "Forecast",
      "Recently added",
    ]);
  });
  it("A–Z puts the stocks back in name order after another sort", async () => {
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    pickSort("added");
    pickSort("az");
    expect(order()).toEqual(["ddd", "ccc", "aaa", "bbb", "eee"]);
  });
  it("sorts by today's move, the biggest rise first, a stock with no move last, inside each group", async () => {
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    pickSort("move");
    expect(order()).toEqual(["ddd", "ccc", "bbb", "aaa", "eee"]);
  });
  it("sorts by forecast, the highest chance first, a stock with none last, inside each group", async () => {
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    pickSort("forecast");
    expect(order()).toEqual(["ddd", "ccc", "aaa", "bbb", "eee"]);
  });
  it("sorts by recently added, the newest first, inside each group", async () => {
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    pickSort("added");
    expect(order()).toEqual(["ddd", "ccc", "bbb", "eee", "aaa"]);
  });
  it("keeps the chosen sort when the page is opened again in the same session", async () => {
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    pickSort("added");
    cleanup();
    mount(stocks, mine());
    await screen.findAllByText("aaa");
    expect((screen.getByLabelText("Sort") as HTMLSelectElement).value).toBe("added");
    expect(order()).toEqual(["ddd", "ccc", "bbb", "eee", "aaa"]);
  });
});
