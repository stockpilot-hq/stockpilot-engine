// C-149-1: new-area creates the contract file, route, schema, pane, words and a passing test, and
// the new area touches no file outside its folders and contract/.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scaffold } from "../tools/new-area/scaffold";

const AREA = "zzscaffold";
const inside = (f: string) =>
  [
    `contract/src/${AREA}/`,
    `api/src/${AREA}/`,
    `web/src/panes/${AREA}/`,
    `web/src/words/${AREA}.`,
  ].some((p) => f.startsWith(p));

describe("C-149-1 new-area", () => {
  it("creates every piece and stays inside the area's own folders", () => {
    const root = mkdtempSync(join(tmpdir(), "area-"));
    try {
      const files = scaffold(root, AREA);
      expect(files).toEqual(
        expect.arrayContaining([
          `contract/src/${AREA}/${AREA}.ts`,
          `api/src/${AREA}/routes.ts`,
          `api/src/${AREA}/schema.ts`,
          `api/src/${AREA}/${AREA}.test.ts`,
          `web/src/panes/${AREA}/index.tsx`,
          `web/src/words/${AREA}.en.json`,
          `web/src/words/${AREA}.bn.json`,
        ]),
      );
      expect(files.some((f) => f.includes("/migrations/") && f.endsWith(`_${AREA}.sql`))).toBe(
        true,
      );
      expect(files.filter((f) => !inside(f))).toEqual([]);
      expect(() => scaffold(root, AREA)).toThrow(/taken/);
      expect(() => scaffold(root, "Bad Name")).toThrow(/lowercase/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
