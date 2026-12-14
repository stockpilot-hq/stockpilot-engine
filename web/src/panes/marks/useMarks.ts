// What changed: the `marks` screen (the publish stage's diff of the last runs) joined to what this person has already opened
// (`marks_seen` in the owner-data call). Opening a stock, or "mark all seen", records the newest run seen and refreshes the owner data.
import { type MarkChange, type MarksSeen, newestRun, unseenMarks } from "@stockpilot/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ownerDataKey } from "../../panekit/keys";
import { readScreenFor } from "../../panekit/readScreen";
import { useOwnerData } from "../_kit/ownerData";

export type MarkStock = { isin: string; symbol: string; name: string; marks: MarkChange[] };

/** The marks grouped by stock, the stocks with something unseen first; within a stock the newest run first. */
export function byStock(items: readonly MarkChange[], seen: MarksSeen): MarkStock[] {
  const open = new Set(unseenMarks(items, seen).map((m) => m.isin));
  const stocks = new Map<string, MarkStock>();
  for (const m of items) {
    const s = stocks.get(m.isin) ?? { isin: m.isin, symbol: m.symbol, name: m.name, marks: [] };
    s.marks.push(m);
    stocks.set(m.isin, s);
  }
  for (const s of stocks.values())
    s.marks.sort((a, b) => (a.run < b.run ? 1 : a.run > b.run ? -1 : 0));
  return [...stocks.values()].sort(
    (a, b) => Number(open.has(b.isin)) - Number(open.has(a.isin)) || a.name.localeCompare(b.name),
  );
}

/** What this person has opened; null until the owner-data call answers. */
export const useSeen = (): MarksSeen | null => useOwnerData().data?.marks_seen ?? null;

/** The unseen marks, for a strip on another screen: null while loading or when no marks screen is published (a strip shows nothing then). */
export function useUnseenMarks(): MarkChange[] | null {
  const qc = useQueryClient();
  const seen = useSeen();
  const screen = useQuery({
    queryKey: ["marks-changes"],
    queryFn: async () => (await readScreenFor(qc, "marks")).body.sections.changes.items,
    retry: false,
  });
  return seen && screen.data ? unseenMarks(screen.data, seen) : null;
}

/** Record that a stock's marks were opened, or all of them, up to the newest run among `items`. */
export function useMarkSeen() {
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: async (body: { isin: string; run: string } | { all: true; run: string }) => {
      const res = await fetch("/api/marks/seen", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ownerDataKey }),
  });
  return {
    stock: (isin: string, items: readonly MarkChange[]) => {
      const run = newestRun(items.filter((m) => m.isin === isin));
      if (run) send.mutate({ isin, run });
    },
    all: (items: readonly MarkChange[]) => {
      const run = newestRun(items);
      if (run) send.mutate({ all: true, run });
    },
  };
}
