// The morning email page: GET /api/email/owner and /api/email/reader (behind the Apps Script's shared secret) read the
// `today` screen in English and Bengali; the owner's copy names the Jobs that failed. Holdings and the published screen are invented.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { EventRow } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { writeHealth } from "../admin/controls";
import { MORNING_JOBS } from "./jobs";
import { world } from "./world";

const filing: EventRow = {
  id: "e1",
  isin: "INAAA",
  source: "nse",
  kind: "orders",
  headline: "AAA Limited wins a big order",
  summary: "",
  url: "https://example.invalid/f.pdf",
  disclosed_at: "2026-12-03T10:00:00+05:30",
};

const MARKET = {
  indices: {
    as_of: "2026-12-03",
    missing_days: [],
    breadth: { advances: 1234, declines: 800, unchanged: 66 },
    indices: [
      { name: "Nifty 50", close: 25648.5, change_pct: 1.33, pe: null, pb: null, div_yield: null },
    ],
  },
};

async function morning() {
  const w = await world({
    stocks: [
      { symbol: "AAA", close: 79, stop: 80 },
      { symbol: "BBB", close: 100 },
      { symbol: "CCC", close: 100 },
      { symbol: "DDD", close: 100 },
      { symbol: "EEE", close: 100 },
      { symbol: "FFF", close: 100 },
      { symbol: "GGG", close: 100 },
    ],
    held: [
      { symbol: "AAA", quantity: 1 },
      { symbol: "BBB", quantity: 10 },
      { symbol: "CCC", quantity: 2 },
      { symbol: "DDD", quantity: 2 },
      { symbol: "EEE", quantity: 2 },
      { symbol: "FFF", quantity: 2 },
      { symbol: "GGG", quantity: 2 },
    ],
    events: [filing],
    indices: MARKET.indices,
  });
  const page = async (who: string, lang = "") =>
    (await w.t.withSecret(`/api/email/${who}${lang}`)).text();
  return { ...w, page };
}

describe("the morning email", () => {
  it("the owner's English copy says what Today says: the line, each call with its reasons, the market, the filings", async () => {
    const { page } = await morning();
    const html = await page("owner");
    expect(html).toContain("Sell AAA. Trim BBB.");
    expect(html).toContain("AAA Limited");
    expect(html).toContain("BBB Limited");
    expect(html).toMatch(/stop of/);
    expect(html).toContain("Nifty 50 closed at 25,648.50");
    expect(html).toContain("AAA Limited wins a big order");
    expect(html).toContain("2026-12-03");
    expect(html).toContain("Holdings as of 2026-12-02");
  });

  it("the reader's English copy is plain: no Job lines, no holdings date", async () => {
    const { page, t } = await morning();
    await writeHealth({ env: t.env }, "news_tag", {
      status: "red",
      rows: 0,
      at: "2026-12-04T07:45:00+05:30",
      detail: "boom",
    });
    const html = await page("reader");
    expect(html).toContain("Sell AAA. Trim BBB.");
    expect(html).toContain("AAA Limited wins a big order");
    expect(html).not.toContain("news_tag");
    expect(html).not.toContain("Holdings as of");
  });

  it("the Bengali copies use the Bengali line, reasons and market sentence, not the English ones", async () => {
    const { page } = await morning();
    for (const who of ["owner", "reader"]) {
      const html = await page(who, "?lang=bn");
      expect(html).toContain('lang="bn"');
      expect(html).toContain("বন্ধ হয়েছে");
      expect(html).toMatch(/স্টপ/);
      expect(html).not.toContain("Sell AAA. Trim BBB.");
      expect(html).not.toContain("closed at");
    }
  });

  it("says nothing to do today when there is nothing, in both languages", async () => {
    const w = await world({ stocks: [] });
    const en = await (await w.t.withSecret("/api/email/reader")).text();
    const bn = await (await w.t.withSecret("/api/email/reader?lang=bn")).text();
    expect(en).toContain("Nothing to do today.");
    expect(bn).toContain("আজ কিছু করার নেই।");
  });

  it("the owner's copy names a Job that failed and leaves out one that ran", async () => {
    const { page, t } = await morning();
    const where = { env: t.env };
    await writeHealth(where, "news_tag", {
      status: "red",
      rows: 0,
      at: "2026-12-04T07:45:00+05:30",
      detail: "the model said no",
    });
    await writeHealth(where, "prices_nse", {
      status: "ok",
      rows: 3,
      at: "2026-12-04T07:41:00+05:30",
    });
    const html = await page("owner");
    expect(html).toContain("news_tag");
    expect(html).toContain("FAILED");
    expect(html).toContain("the model said no");
    expect(html).not.toContain("prices_nse");
  });

  it("says nothing to do before the first run is published, rather than failing", async () => {
    const w = await world({ stocks: [], unpublished: true });
    const html = await (await w.t.withSecret("/api/email/reader")).text();
    expect(html).toContain("Nothing to do today.");
  });

  it("needs the shared secret", async () => {
    const { t } = await morning();
    expect((await t.app.request("/api/email/owner")).status).toBeGreaterThanOrEqual(401);
  });

  it("the owner can preview both copies in the app without the secret", async () => {
    const { t } = await morning();
    const res = await t.app.request("/api/email/preview/reader?lang=bn");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("বন্ধ হয়েছে");
  });
});

describe("the morning run", () => {
  it("runs the registry's morning group, which the email checks in order, and each Job has a line in the daily budget", () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
    const workflow = readFileSync(resolve(root, ".github/workflows/morning.yml"), "utf8");
    expect(workflow).toContain("JOBS: morning"); // the timer runs the whole group
    expect(workflow).toContain('--jobs "${JOBS}"');
    expect(MORNING_JOBS).toContain("rank");
    const budget = JSON.parse(readFileSync(resolve(root, "config/daily-budget.json"), "utf8")) as {
      jobs: Record<string, unknown>;
    };
    for (const job of MORNING_JOBS) expect(budget.jobs, job).toHaveProperty(job);
  });

  it("answers only the two role paths: any other role is not found", async () => {
    const { t } = await morning();
    expect((await t.withSecret("/api/email/nobody")).status).toBe(404);
    expect((await t.app.request("/api/email/preview/nobody")).status).toBe(404);
  });
});
