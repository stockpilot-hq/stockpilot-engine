// C-009-1: the build fails on any fixed word without Bengali. This runs over every real words file.
import { describe, expect, it } from "vitest";
import { assertWordsComplete, missingBengali, unusedWords, type WordFiles } from "../words/core";

describe("word table", () => {
  it("flags a fixed word with no Bengali", () => {
    expect(missingBengali({ a: "A", b: "B" }, { a: "ক", b: " " })).toEqual(["b"]);
    expect(() => assertWordsComplete({ "x.en": { a: "A" }, "x.bn": {} })).toThrow(/x\.a/);
  });
  it("every shipped words file has Bengali for every English word", () => {
    const mods = import.meta.glob("../words/*.json", { eager: true }) as Record<
      string,
      { default: Record<string, string> }
    >;
    const files: WordFiles = {};
    for (const [f, m] of Object.entries(mods))
      files[(f.split("/").pop() ?? "").replace(".json", "")] = m.default;
    expect(() => assertWordsComplete(files)).not.toThrow();
  });
});

describe("unused words", () => {
  it("flags a key no screen names, by literal or by a built key prefix", () => {
    const keys = ["a.used", "a.gone", "b.kind.x", "b.kind.y", "b.other"];
    const src = `t("a.used"); t(\`b.kind.${"$"}{k}\`)`;
    expect(unusedWords(keys, [src])).toEqual(["a.gone", "b.other"]);
  });
});

describe("word keys in the screens", () => {
  const words = import.meta.glob("../words/*.en.json", { eager: true }) as Record<
    string,
    { default: Record<string, string> }
  >;
  const known = new Set<string>();
  for (const [f, m] of Object.entries(words)) {
    const area = (f.split("/").pop() ?? "").replace(".en.json", "");
    for (const k of Object.keys(m.default)) known.add(`${area}.${k}`);
  }
  const sources = import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../words/**"], {
    eager: true,
    query: "?raw",
    import: "default",
  }) as Record<string, string>;

  it("has no word file for the retired v2 screens", () => {
    expect([...known].filter((k) => /^v2\./.test(k))).toEqual([]);
  });
  it("every word key a screen names exists in English", () => {
    const area = /^(v3|shell|today|stock|pf|mk|rc|market|watchlist|ideas|search|_kit)\./;
    const missing: string[] = [];
    for (const [file, src] of Object.entries(sources))
      for (const m of src.matchAll(/["'`]([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9]*)["'`]/g)) {
        const key = m[1] ?? "";
        if (area.test(key) && !known.has(key)) missing.push(`${file}: ${key}`);
      }
    expect(missing).toEqual([]);
  });
  it("every English word is used by a screen", () => {
    expect(unusedWords([...known], Object.values(sources))).toEqual([]);
  });
});
