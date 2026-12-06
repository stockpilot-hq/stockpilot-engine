import { z } from "zod";

/** The owner data tables: never dropped, renamed or emptied (api/migrate/data-rule.test.ts fails if a migration does). */
export const OWNER_TABLES = [
  "watchlist",
  "not_now",
  "mark_seen",
  "holdings",
  "trades",
  "trade_tags",
  "kite_syncs",
  "document_trades",
  "corporate_actions",
  "action_terms",
  "fidelity_holdings",
  "fidelity_lots",
  "uploads",
  "upload_status",
  "feedback",
  "money_budgets",
  "money_mix",
  "layout",
] as const;

/** The record tables: never dropped, renamed or emptied, like the owner tables. Calls and their scores are not here: they are
 * the model store's history (ADR 0024). */
export const RECORD_TABLES = [
  "analyse_calls",
  "fund_analyse_calls",
  "postmortems",
  "nightly_notes",
  "news_impact",
  "news_judged",
  "bench_reports",
  "archived_days",
  "long_term_marks",
  "smallcase_orders",
  "fund_call_days",
] as const;

/** KV keys of the controls store (brief D9). Flags are `flag:<key>`; health is `health:<part>`. */
export const CONTROL_KEYS = {
  flagPrefix: "flag:",
  healthPrefix: "health:",
} as const;
export const JobHealth = z.object({
  status: z.enum(["ok", "red", "skipped"]),
  rows: z.number().int().min(0),
  at: z.string(),
  detail: z.string().optional(),
});
export type JobHealth = z.infer<typeof JobHealth>;
