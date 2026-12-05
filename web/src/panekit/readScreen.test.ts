// readScreen(name, run?): the one typed read of a stored screen (ADR 0020). It names the run through the pointer unless the
// caller already has it, then reads the screen at the run's address and checks it against the contract.
import { describe, expect, it } from "vitest";
import { PaneHttpError } from "./fetchPane";
import { readScreen } from "./readScreen";

const market = {
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections: {} },
};

function fakeStore(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    return url in answers
      ? Response.json(answers[url])
      : Response.json({ error: "not found" }, { status: 404 });
  };
  return { asked, fetcher };
}

describe("readScreen", () => {
  it("reads the pointer, then the screen at that run's address", async () => {
    const { asked, fetcher } = fakeStore({
      "/api/pointer/run": { run: "r7" },
      "/api/screen/r7/market": market,
    });
    const got = await readScreen("market", undefined, fetcher);
    expect(got.as_of).toBe("2026-12-04");
    expect(asked).toEqual(["/api/pointer/run", "/api/screen/r7/market"]);
  });

  it("is one request when the run is known", async () => {
    const { asked, fetcher } = fakeStore({ "/api/screen/r7/market": market });
    await readScreen("market", "r7", fetcher);
    expect(asked).toEqual(["/api/screen/r7/market"]);
  });

  it("refuses a screen that breaks its shape", async () => {
    const { fetcher } = fakeStore({
      "/api/screen/r7/market": { ...market, key: "today" },
    });
    await expect(readScreen("market", "r7", fetcher)).rejects.toThrow();
  });

  it("raises an HTTP error when the screen is not stored", async () => {
    const { fetcher } = fakeStore({ "/api/pointer/run": { run: "r7" } });
    await expect(readScreen("market", undefined, fetcher)).rejects.toBeInstanceOf(PaneHttpError);
  });
});
