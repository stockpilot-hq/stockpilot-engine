// readOverlay(name, schema): one overlay bundle, checked against its contract shape (ADR 0023). An overlay not written yet
// is `null`, not an error: the screen stands as it is.
import { newsMonthOverlayName, PRICES_OVERLAY, PricesOverlay } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { PaneHttpError } from "./fetchPane";
import { readOverlay } from "./overlay";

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
    await readOverlay(newsMonthOverlayName("2026-12"), PricesOverlay, fetcher);
    expect(asked[1]).toBe("/api/pointer/overlay/news.2026-12");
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
