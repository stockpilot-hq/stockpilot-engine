import { describe, expect, it } from "vitest";
import { wordShapes, wordShapesModule } from "./shapes";

describe("word shapes", () => {
  it("reads each placeholder's name and kind from the English text", () => {
    const files = {
      "a.en": {
        plain: "Hello",
        plainFill: "Hi {name}",
        typed: "{x:money} and {y:signedPct}",
        twice: "{x:day}, {x:day}",
      },
      "a.bn": { plain: "ক" },
    };
    expect(wordShapes(files)).toEqual({
      "a.plain": {},
      "a.plainFill": { name: "text" },
      "a.typed": { x: "money", y: "signedPct" },
      "a.twice": { x: "day" },
    });
  });
  it("rejects an unknown kind, or one name given two kinds", () => {
    expect(() => wordShapes({ "a.en": { k: "{x:colour}" } })).toThrow(/a\.k.*colour/);
    expect(() => wordShapes({ "a.en": { k: "{x:day} {x:money}" } })).toThrow(/a\.k.*x/);
  });
  it("writes a module of types only", () => {
    const src = wordShapesModule({ "a.k": { x: "money" }, "a.p": {} });
    expect(src).toContain('"a.k": { "x": "money" };');
    expect(src).toContain('"a.p": {};');
    expect(src).not.toMatch(/\bconst\b/);
  });
});
