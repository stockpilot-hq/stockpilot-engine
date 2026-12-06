// Marks (MARKS area): what each person has opened of the marks screen. One row per person, stock (`row_key`, an ISIN; `*` for
// "mark all seen") and run; the newest run per stock is what counts.
import { primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const markSeen = sqliteTable(
  "mark_seen",
  {
    person: text("person").notNull(),
    rowKey: text("row_key").notNull(),
    runId: text("run_id").notNull(),
    seenAt: text("seen_at").notNull(),
    isin: text("isin"),
  },
  (t) => [primaryKey({ columns: [t.person, t.rowKey, t.runId] })],
);
