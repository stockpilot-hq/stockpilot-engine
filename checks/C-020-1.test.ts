// C-020-1: every dataset has a freshness window.

import { describe, expect, it } from "vitest";
import { datasets } from "../contract/src/index";

describe("C-020-1 freshness on every pane answer", () => {
  it("every dataset has a freshness window the chip can compare against", () => {
    for (const d of Object.values(datasets)) expect(d.freshnessHours).toBeGreaterThan(0);
  });
});
