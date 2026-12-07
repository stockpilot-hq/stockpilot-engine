// readOverlay(name, schema): one overlay bundle, checked against its contract shape (ADR 0023). An overlay not written yet
// is `null`, not an error: the screen stands as it is.
import { analyseOverlayName, PRICES_OVERLAY, PricesOverlay } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { PaneHttpError } from "./fetchPane";
import { priceNow, readOverlay } from "./overlay";

const prices = { as_of: "2026-12-04", prices: { AAA: { close: 11, prev_close: 10 } } };

describe("readOverlay", () => {
  it("reads the bundle at its own pointer path", async () => {
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      asked.push(url);
      return Response.json(prices);
    };
    expect(await readOverlay(PRICES_OVERLAY, PricesOverlay, fetcher)).toEqual(prices);
    expect(asked).toEqual(["/api/pointer/overlay/prices"]);
    await readOverlay(analyseOverlayName("M&M"), PricesOverlay, fetcher);
    expect(asked[1]).toBe("/api/pointer/overlay/analyse.M-and-M");
  });

  it("is null while nothing is written, and an error on any other failure", async () => {
    const none = async () => Response.json({ error: "not published yet" }, { status: 404 });
    expect(await readOverlay(PRICES_OVERLAY, PricesOverlay, none)).toBeNull();
    const broken = async () => new Response("x", { status: 500 });
    await expect(readOverlay(PRICES_OVERLAY, PricesOverlay, broken)).rejects.toBeInstanceOf(
      PaneHttpError,
    );
  });

  it("refuses a bundle that breaks its shape", async () => {
    const bad = async () => Response.json({ as_of: "x" });
    await expect(readOverlay(PRICES_OVERLAY, PricesOverlay, bad)).rejects.toThrow();
  });
});

describe("priceNow", () => {
  const head = { as_of: "2026-12-03", close: 10, prev_close: 9 };
  it("takes the overlay's price when it is of the same or a later day", () => {
    expect(priceNow(head, "AAA", prices)).toEqual({
      as_of: "2026-12-04",
      close: 11,
      prev_close: 10,
    });
    expect(priceNow(head, "AAA", { ...prices, as_of: "2026-12-03" })?.close).toBe(11);
  });
  it("carries the time of a live quote, so the screen can say how old it is", () => {
    const live = { ...prices, at: "2026-12-04T11:45:00+05:30" };
    expect(priceNow(head, "AAA", live)).toEqual({
      as_of: "2026-12-04",
      close: 11,
      prev_close: 10,
      at: "2026-12-04T11:45:00+05:30",
    });
    expect(priceNow(head, "AAA", prices)).not.toHaveProperty("at");
  });
  it("keeps the screen's price when the overlay is older, absent or has no such stock", () => {
    expect(priceNow(head, "AAA", { ...prices, as_of: "2026-12-02" })).toEqual(head);
    expect(priceNow(head, "AAA", null)).toEqual(head);
    expect(priceNow(head, "ZZZ", prices)).toEqual(head);
  });
});
