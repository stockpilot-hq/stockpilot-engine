// C-049-3: the lists Job is scheduled by GitHub Actions (brief D15) and each list carries its updated time.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeApp } from "../api/src/testkit";
import { datasets } from "../contract/src/index";

const reasons = JSON.stringify([{ key: "rank", en: "Ranked 1.", bn: "১ নম্বরে।" }]);
const at = "2026-11-28T10:00:00+05:30";
const row = (list: string, symbol: string, position: number) => ({
  id: `${list}:${symbol}`,
  list,
  symbol,
  exchange: "NSE",
  position,
  reasons_json: reasons,
  updated_at: at,
});

describe("C-049-3 the lists Job", () => {
  it("is started by its own workflow, by hand until launch (#297)", () => {
    expect(datasets.lists.job).toBe("lists");
    const wf = readFileSync(new URL("../.github/workflows/lists.yml", import.meta.url), "utf8");
    expect(wf).toContain("workflow_dispatch:");
    expect(wf).not.toMatch(/^\s*schedule:/m);
  });

  it("each list answers with its updated time and the screen's real counts", async () => {
    const t = await makeApp();
    const top = Array.from({ length: 10 }, (_, i) => row("top10", `S${i}`, i + 1));
    const rows = [...top, row("busy_today", "S3", 1)];
    await t.signed("POST", "/api/publish/parts", {
      dataset: "lists",
      run_id: "l1",
      parts: [{ part: "all", body: { rows } }],
    });
    expect(
      (
        await t.signed("POST", "/api/publish/finish", {
          dataset: "lists",
          run_id: "l1",
          source: "test",
          fetched_at: at,
          as_of: at,
          rows: rows.length,
        })
      ).status,
    ).toBe(200);
    const sha = "ab".repeat(32);
    await t.signed("POST", "/api/publish/finish", {
      dataset: "screen",
      run_id: "s1",
      source: "test",
      fetched_at: at,
      as_of: "2026-11-27",
      file: { name: `screen.${sha.slice(0, 12)}.json`, sha256: sha, rows: 2400 },
      summary: { analysed: 2400, passed: 700 },
    });
    const r = (await (await t.app.request("/api/lists")).json()) as {
      counts: { analysed: number; passed: number } | null;
      lists: { list: string; updated_at: string | null; rows: unknown[] }[];
    };
    expect(r.lists.map((l) => l.list)).toEqual([
      "top10",
      "just_missed",
      "has_view",
      "falling",
      "busy_today",
    ]);
    expect(r.lists[0]?.updated_at).toBe(at);
    expect(r.lists[0]?.rows).toHaveLength(10);
    expect(r.lists[1]?.updated_at).toBeNull();
    expect(r.counts).toMatchObject({ analysed: 2400, passed: 700 });
  });

  it("counts a row with no reason as held back, and fails a run whose Top 10 is short", async () => {
    const t = await makeApp();
    const send = async (run_id: string, rows: unknown[]) => {
      await t.signed("POST", "/api/publish/parts", {
        dataset: "lists",
        run_id,
        parts: [{ part: "all", body: { rows } }],
      });
      return t.signed("POST", "/api/publish/finish", {
        dataset: "lists",
        run_id,
        source: "test",
        fetched_at: at,
        as_of: at,
        rows: rows.length,
      });
    };
    const noReason = await send("l2", [
      { ...row("top10", "A", 1), reasons_json: "[]" },
      row("top10", "B", 2),
    ]);
    expect(noReason.status).toBe(422);
    expect(((await noReason.json()) as { reason: string }).reason).toMatch(/held back/);
    const short = await send("l3", [row("top10", "A", 1), row("top10", "B", 2)]);
    expect(short.status).toBe(422);
    expect(((await short.json()) as { reason: string }).reason).toMatch(/fewer than 10/);
  });
});
