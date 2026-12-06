import { z } from "zod";

/** What can change about a stock between two published runs (the publish stage, py/stockpilot/platform/marks.py makes them). */
export const MARK_KINDS = ["verdict", "chance", "result", "announcement", "news"] as const;
export const MarkKind = z.enum(MARK_KINDS);
export type MarkKind = z.infer<typeof MarkKind>;

/** One change: who, what kind, and from/to as text (a verdict word, a chance in percent, or for a filing or story only the new headline). */
export const MarkChange = z.object({
  isin: z.string().min(1),
  symbol: z.string().min(1),
  name: z.string().min(1),
  kind: MarkKind,
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** The published run that made it; runs sort by name, oldest first. */
  run: z.string().min(1),
});
export type MarkChange = z.infer<typeof MarkChange>;

/** What a person has opened: per ISIN the newest run seen, and `ALL_SEEN` the run they pressed "mark all seen" at. */
export const ALL_SEEN = "*";
export const MarksSeen = z.record(z.string(), z.string());
export type MarksSeen = z.infer<typeof MarksSeen>;

/** `POST /api/marks/seen`: one stock opened (`isin`), or all of them, up to `run`. */
export const SeenBody = z.union([
  z.object({ all: z.literal(true), run: z.string().min(1) }),
  z.object({ isin: z.string().min(1), run: z.string().min(1) }),
]);
export type SeenBody = z.infer<typeof SeenBody>;

/** The marks this person has not opened: a change whose run is newer than the one they saw for its stock, and than "all seen". */
export function unseenMarks(items: readonly MarkChange[], seen: MarksSeen): MarkChange[] {
  const all = seen[ALL_SEEN] ?? "";
  return items.filter((i) => i.run > all && i.run > (seen[i.isin] ?? ""));
}

/** The newest run among a stock's marks, which opening the stock marks as seen. */
export const newestRun = (items: readonly MarkChange[]): string | null =>
  items.reduce<string | null>((n, i) => (n === null || i.run > n ? i.run : n), null);
