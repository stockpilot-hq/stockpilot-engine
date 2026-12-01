// Publishing tables (ADR 0011): each dataset's run record (the pointer to its current run) and its Parts.
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const pointers = sqliteTable("pointers", {
  dataset: text("dataset").primaryKey(),
  runId: text("run_id").notNull(),
  previousRunId: text("previous_run_id"),
  asOf: text("as_of").notNull(),
  publishedAt: text("published_at").notNull(),
  rows: integer("rows").notNull(),
  file: text("file"),
  summary: text("summary").notNull(),
});

/** Shared daily data published as parts (brief D4): one JSON body per (dataset, run, part), under 200 KB. */
export const parts = sqliteTable(
  "parts",
  {
    dataset: text("dataset").notNull(),
    runId: text("run_id").notNull(),
    part: text("part").notNull(),
    body: text("body").notNull(),
  },
  (t) => [primaryKey({ columns: [t.dataset, t.runId, t.part] })],
);
