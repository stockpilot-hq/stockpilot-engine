import { describe, expect, it } from "vitest";
import { discoverWords, lazyPanes } from "./areas";
import { meta as todayMeta } from "./panes/today/meta";

const meta = (id: string) => ({ meta: { id, path: `/${id}`, titleKey: `${id}.title` } });
const load = () =>
  Promise.resolve({ default: { id: "x", path: "/x", titleKey: "x", Component: () => null } });

describe("discovery by folder", () => {
  it("orders panes by folder, needs no registration, and loads a pane's code only when asked", () => {
    let loaded = 0;
    const counted = () => {
      loaded++;
      return load();
    };
    const panes = lazyPanes(
      { "./panes/zeta/meta.ts": meta("zeta"), "./panes/alpha/meta.ts": meta("alpha") },
      {
        "./panes/zeta/index.tsx": () => counted(),
        "./panes/alpha/index.tsx": () => counted(),
      },
      (f) => () => {
        void f();
        return null;
      },
    );
    expect(panes.map((p) => p.id)).toEqual(["alpha", "zeta"]);
    expect(loaded).toBe(0);
    panes[0]?.Component({});
    expect(loaded).toBe(1);
  });
  it("namespaces each words file by its area and picks one language", () => {
    const w = discoverWords(
      {
        "./words/ping.en.json": { default: { title: "Ping" } },
        "./words/ping.bn.json": { default: { title: "পিং" } },
      },
      "bn",
    );
    expect(w).toEqual({ "ping.title": "পিং" });
  });
  it("finds the real Today pane and ships both languages for it", async () => {
    const en = (await import("./words/today.en.json")).default;
    const bn = (await import("./words/today.bn.json")).default;
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort());
    expect(todayMeta.id).toBe("today");
  });
});
