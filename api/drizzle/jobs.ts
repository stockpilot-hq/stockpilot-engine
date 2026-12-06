// The model gate's answer cache (decisions §6 Jobs).
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const modelCache = sqliteTable("model_cache", {
  key: text("key").primaryKey(),
  kind: text("kind").notNull(),
  day: text("day").notNull(),
  answer: text("answer").notNull(),
  at: text("at").notNull(),
});
