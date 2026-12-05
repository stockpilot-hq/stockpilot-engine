import type { z } from "zod";
import { CalendarRow, calendarRowCheck } from "./calendar/calendar";
import { CallsRun } from "./calls/calls";
import type { JobKind } from "./core/jobs";
import { PingRow } from "./core/ping";
import { FACTS_MIN, FactsRow, factsRowCheck } from "./facts/facts";
import { FeedbackRow } from "./feedback/feedback";
import { FUNDS_MIN, FundRow, fundRowCheck } from "./funds/funds";
import { RawTrade } from "./kite/kite";
import { PayloadEnvelope, StockPartEnvelope } from "./payload/payload";
import { HistoryRun, UniverseRow, universeRowCheck } from "./stocks/stocks";
import { MarketRow, marketRowCheck } from "./today/today";

/** One line per dataset (decisions §2 Publishing). Python validates rows against `row`'s generated
 * JSON Schema. */
export type Dataset = {
  /** Registry key, also the ingest door's `dataset` value. */
  name: string;
  /** The Job that produces it. */
  job: JobKind;
  /** The kept table (owner data or record) an ingest-door dataset is written to. Published data has none: it is Parts. */
  table?: string;
  /** Plain-words schedule. */
  schedule: string;
  /** How stale it may get before health turns amber. */
  freshnessHours: number;
  /** Data checks: a row check holds a row back; a run check fails the run. */
  checks: { row: string[]; run: string[] };
  /** `private` datasets (holdings, trades, tax, feedback) never leave the owner's store: previews fill them with made-up rows only. Every registry entry states it (checks/C-203-1 fails otherwise). */
  visibility?: "public" | "private";
  recomputable: boolean;
  row: z.ZodType;
  /** Extra row check beyond `row`'s schema, run over the rows of the run's Parts at its finish: rows that fail count as held back. */
  rowCheck?: (row: Record<string, unknown>) => string | null;
  /** Run check: a reason fails the run. `rows` (read back from the run's Parts) is present for a dataset that has a row or run check and is not a file. */
  runCheck?: (run: {
    rowCount: number;
    rows?: Record<string, unknown>[];
    summary: Record<string, unknown>;
  }) => string | null;
  /** Share of a run's rows that may be held back before the run fails (default 0.2). */
  heldBackLimit?: number;
};

export const datasets = {
  ping: {
    name: "ping",
    job: "ping",
    table: "ping",
    schedule: "on press, and when the Ping Job runs",
    freshnessHours: 24 * 365,
    checks: { row: ["id is not empty", "at is IST"], run: [] },
    visibility: "public",
    recomputable: false,
    row: PingRow,
  },
  documents: {
    name: "documents",
    job: "documents",
    table: "document_trades",
    schedule: "on Refresh, and when the Documents Job runs",
    freshnessHours: 24 * 365,
    checks: { row: ["account and source are present", "date is a date"], run: [] },
    visibility: "private",
    recomputable: false,
    row: RawTrade,
  },
  calendar: {
    name: "calendar",
    job: "calendar",
    schedule: "every morning at 07:00 IST",
    freshnessHours: 48,
    checks: { row: ["kind is known", "date is a date"], run: ["at least one holiday listed"] },
    visibility: "public",
    recomputable: true,
    row: CalendarRow,
    rowCheck: calendarRowCheck,
    runCheck: (run) =>
      (run.rows ?? []).some((r) => r.kind === "holiday") ? null : "no holiday listed",
  },
  funds: {
    name: "funds",
    job: "funds",
    schedule: "every night at 21:00 IST",
    freshnessHours: 72,
    checks: { row: ["at least two NAVs", "costs are not negative"], run: ["at least 100 funds"] },
    visibility: "private",
    recomputable: true,
    row: FundRow,
    rowCheck: fundRowCheck,
    runCheck: (run) => (run.rowCount < FUNDS_MIN ? "fewer than 100 funds" : null),
  },
  facts: {
    name: "facts",
    job: "facts",
    schedule: "every morning at 03:00 IST, a share of the stocks each run until all are done",
    freshnessHours: 24 * 9,
    checks: {
      row: ["symbol is present", "at least one raw figure", "every sentence has Bengali"],
      run: ["at least 100 stocks"],
    },
    visibility: "public",
    recomputable: true,
    row: FactsRow,
    rowCheck: factsRowCheck,
    runCheck: (run) => (run.rowCount < FACTS_MIN ? "fewer than 100 stocks" : null),
  },
  calls_runs: {
    name: "calls_runs",
    job: "forecast",
    schedule: "every trading day at 23:00 IST",
    freshnessHours: 72,
    checks: { row: ["id is not empty"], run: [] },
    visibility: "public",
    recomputable: true,
    row: CallsRun,
  },
  market: {
    name: "market",
    job: "market",
    schedule: "every trading day at 22:00 IST",
    freshnessHours: 72,
    checks: { row: ["at least one figure", "every sentence has Bengali"], run: [] },
    visibility: "public",
    recomputable: true,
    row: MarketRow,
    rowCheck: marketRowCheck,
  },
  payload_market: {
    name: "payload_market",
    job: "indices",
    schedule: "after each Job that feeds the Market screen, when its content changed",
    freshnessHours: 96,
    checks: { row: ["hash is present"], run: [] },
    visibility: "public",
    recomputable: true,
    row: PayloadEnvelope,
  },
  payload_events: {
    name: "payload_events",
    job: "announcements",
    schedule: "after each Job that feeds Today's Events section, when its content changed",
    freshnessHours: 96,
    checks: { row: ["hash is present"], run: [] },
    visibility: "public",
    recomputable: true,
    row: PayloadEnvelope,
  },
  payload_ideas: {
    name: "payload_ideas",
    job: "rank",
    schedule: "after the rank Job, when its content changed",
    freshnessHours: 96,
    checks: { row: ["hash is present"], run: [] },
    visibility: "public",
    recomputable: true,
    row: PayloadEnvelope,
  },
  payload_stock: {
    name: "payload_stock",
    job: "prices_nse",
    schedule:
      "after each Job that feeds a stock's payload, one run a price day; a Part holds one section of one stock",
    freshnessHours: 96,
    checks: { row: ["hash is present"], run: [] },
    visibility: "public",
    recomputable: true,
    row: StockPartEnvelope,
  },
  history: {
    name: "history",
    job: "history",
    schedule: "every trading day at 21:00 IST",
    freshnessHours: 96,
    checks: { row: ["id is not empty"], run: [] },
    visibility: "public",
    recomputable: true,
    row: HistoryRun,
  },
  universe: {
    name: "universe",
    job: "universe",
    schedule: "every morning at 07:30 IST",
    freshnessHours: 48,
    checks: {
      row: ["symbol and name are present"],
      run: ["at least 1,500 NSE stocks listed"],
    },
    visibility: "public",
    recomputable: true,
    row: UniverseRow,
    rowCheck: universeRowCheck,
    runCheck: (run) =>
      (run.rows ?? []).filter((r) => r.exchange === "NSE" && r.status === "listed").length >= 1500
        ? null
        : "fewer than 1,500 NSE stocks listed",
  },
  feedback: {
    name: "feedback",
    // Written by the Worker's Feedback box; only the one-time v2 migration posts rows through the door.
    job: "sync",
    table: "feedback",
    schedule: "on every ask in the Feedback box; the v2 asks come in once, by the migration",
    freshnessHours: 24 * 365,
    checks: { row: ["text is not empty", "status is known"], run: [] },
    visibility: "private",
    recomputable: false,
    row: FeedbackRow,
  },
} as const satisfies Record<string, Dataset>;
export type DatasetName = keyof typeof datasets;
