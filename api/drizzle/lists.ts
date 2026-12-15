import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const watchlist = sqliteTable("watchlist", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  name: text("name"),
  isin: text("isin"),
  addedAt: text("added_at").notNull(),
});

export const notNow = sqliteTable("not_now", {
  symbol: text("symbol").primaryKey(),
  isin: text("isin"),
  until: text("until").notNull(),
  createdAt: text("created_at").notNull(),
});

export const neverShow = sqliteTable("never_show", {
  symbol: text("symbol").primaryKey(),
  isin: text("isin"),
  createdAt: text("created_at").notNull(),
});
