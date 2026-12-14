// What the Events screen reads, and what Today reads of it: the filings of the last days.
import { z } from "zod";
import { IsoDate } from "../core/time";

/** The kinds of filing that become an event (the Job's `ALLOWED_SUBJECTS` names the subjects behind each). */
const EVENT_KINDS = [
  "results",
  "board_meeting",
  "orders",
  "management",
  "analyst_meet",
  "dividend",
  "buy_back",
] as const;
const EventKind = z.enum(EVENT_KINDS);

/** One filing in the Events section: what a company told the exchange that matters. */
export const EventRow = z.object({
  id: z.string().min(1),
  isin: z.string().min(1),
  source: z.enum(["nse", "bse"]),
  kind: EventKind,
  headline: z.string().min(1),
  summary: z.string(),
  /** The filing itself (a PDF on the exchange's site). */
  url: z.string(),
  /** When the exchange published it, with the Indian offset. */
  disclosed_at: z.string(),
});
export type EventRow = z.infer<typeof EventRow>;

/** `events.events`: the last three filing days, newest first, at most 300 rows; the sources that gave nothing in that window are named. */
export const EventsSection = z.object({
  as_of: IsoDate.nullable(),
  since: IsoDate.nullable(),
  missing_sources: z.array(z.enum(["nse", "bse"])),
  events: z.array(EventRow).max(300),
});
export type EventsSection = z.infer<typeof EventsSection>;
