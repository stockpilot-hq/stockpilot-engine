import type { z } from "zod";
import { CalendarRow, calendarRowCheck } from "./calendar/calendar";
import { CallsRun, SCREEN_MIN, ScreenRow } from "./calls/calls";
import type { JobKind } from "./core/jobs";
import { PingRow } from "./core/ping";
import { FACTS_MIN, FactsRow, factsRowCheck } from "./facts/facts";
import { FeedbackRow } from "./feedback/feedback";
import { FUND_CALLS_MIN, FundCallRow, fundCallRowCheck } from "./fundcalls/fundcalls";
import {
  FUND_HOLDINGS_MIN,
  FundHoldingsRow,
  fundHoldingsRowCheck,
} from "./fundholdings/fundholdings";
import { FUNDS_MIN, FundRow, fundRowCheck } from "./funds/funds";
import { RawTrade } from "./kite/kite";
import { LISTS_MIN_TOP, ListRow, listRowCheck } from "./lists/lists";
import { DividendsRun, UsPricesRun } from "./money/money";
import { NewsItemRow } from "./news/news";
import { PayloadEnvelope, StockPartEnvelope } from "./payload/payload";
import { RecordRun } from "./record/record";
import { HistoryRun, MechanicalRun, UniverseRow, universeRowCheck } from "./stocks/stocks";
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
  /** `rows` (default): Parts. `file`: one content-hashed file per run, only its run record in D1. */
  delivery?: "rows" | "file";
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
  fund_calls: {
    name: "fund_calls",
    job: "funds",
    schedule: "every night at 21:00 IST, with the funds it is built from",
    freshnessHours: 72,
    checks: {
      row: ["a call row has a call", "a chance has its cases"],
      run: ["at least 5 rows"],
    },
    visibility: "private",
    recomputable: true,
    row: FundCallRow,
    rowCheck: fundCallRowCheck,
    runCheck: (run) => (run.rowCount < FUND_CALLS_MIN ? "fewer than 5 rows" : null),
  },
  fund_call_record: {
    name: "fund_call_record",
    job: "funds",
    table: "fund_call_days",
    schedule: "every night at 21:00 IST, with the fund calls it records",
    freshnessHours: 72,
    checks: { row: ["a call row has a call", "a chance has its cases"], run: [] },
    visibility: "private",
    recomputable: false,
    row: FundCallRow,
  },
  fund_holdings: {
    name: "fund_holdings",
    job: "fundholdings",
    schedule:
      "every night at 22:00 IST (houses publish monthly; a night with nothing new republishes the same month)",
    freshnessHours: 24 * 45,
    checks: { row: ["at least one holding"], run: ["at least 20 funds"] },
    visibility: "private",
    recomputable: true,
    row: FundHoldingsRow,
    rowCheck: fundHoldingsRowCheck,
    runCheck: (run) => (run.rowCount < FUND_HOLDINGS_MIN ? "fewer than 20 funds" : null),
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
  screen: {
    name: "screen",
    job: "screen",
    schedule: "every trading day at 22:30 IST",
    freshnessHours: 72,
    checks: { row: [], run: ["at least 100 stocks"] },
    visibility: "public",
    recomputable: true,
    row: ScreenRow,
    delivery: "file",
    runCheck: (run) => (run.rowCount < SCREEN_MIN ? "fewer than 100 stocks" : null),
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
  lists: {
    name: "lists",
    job: "lists",
    schedule: "every 30 minutes in market hours, and after the nightly screen",
    freshnessHours: 72,
    checks: {
      row: ["every row has a reason", "every reason has Bengali"],
      run: ["the Top 10 list has 10 stocks"],
    },
    visibility: "public",
    recomputable: true,
    row: ListRow,
    rowCheck: listRowCheck,
    runCheck: (run) =>
      (run.rows ?? []).filter((r) => r.list === "top10").length < LISTS_MIN_TOP
        ? "the Top 10 list has fewer than 10 stocks"
        : null,
  },
  record_runs: {
    name: "record_runs",
    job: "record",
    schedule: "every trading day at 23:30 IST",
    freshnessHours: 72,
    checks: { row: ["id is not empty"], run: [] },
    visibility: "public",
    recomputable: true,
    row: RecordRun,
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
  dividends: {
    name: "dividends",
    job: "dividends",
    schedule: "every day at 06:45 IST",
    freshnessHours: 72,
    checks: { row: ["id is not empty"], run: [] },
    visibility: "public",
    recomputable: true,
    row: DividendsRun,
  },
  usprices: {
    name: "usprices",
    job: "usprices",
    schedule: "every day at 06:30 IST",
    freshnessHours: 72,
    checks: { row: ["id is not empty"], run: [] },
    visibility: "public",
    recomputable: true,
    row: UsPricesRun,
  },
  news_items: {
    name: "news_items",
    job: "news",
    schedule: "every 15 minutes, all day",
    freshnessHours: 2,
    checks: { row: ["id, link and title are present"], run: [] },
    visibility: "public",
    recomputable: true,
    row: NewsItemRow,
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
  mechanical: {
    name: "mechanical",
    job: "mechanical",
    schedule: "every trading day at 21:30 IST",
    freshnessHours: 72,
    checks: { row: ["id is not empty"], run: [] },
    visibility: "public",
    recomputable: true,
    row: MechanicalRun,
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
