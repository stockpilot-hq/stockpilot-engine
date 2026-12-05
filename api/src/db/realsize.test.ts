// Real size: production holds ~75 holdings and watchlists of hundreds. D1 binds 100 values a statement; the test
// database refuses more, so a query that binds a whole list fails here, not on the night of the switch.
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { chunks, inChunks } from "./chunk";

it("the test database refuses more than 100 bound values, as D1 does", async () => {
  const t = await makeApp();
  expect(() => t.db.prepare("select 1").bind(...Array(101).fill(1))).toThrow(
    /too many SQL variables/,
  );
  expect(() => t.db.prepare("select 1").bind(...Array(100).fill(1))).not.toThrow();
});

it("chunks cut a list at 90 and inChunks joins the rows", async () => {
  expect(chunks(Array.from({ length: 200 }, (_, i) => i)).map((c) => c.length)).toEqual([
    90, 90, 20,
  ]);
  const out = await inChunks(
    Array.from({ length: 200 }, (_, i) => i),
    async (part) => part,
  );
  expect(out.length).toBe(200);
});
