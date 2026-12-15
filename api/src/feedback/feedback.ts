// The Feedback logic, free of HTTP: opening an ask's ticket by code, no model.

import { istText } from "@stockpilot/contract";
import { and, eq, isNull } from "drizzle-orm";
import type { GithubBot } from "../../../adapters/src/github";
import { feedback } from "../../drizzle/feedback";
import type { Ctx } from "../app";

export const TICKET_REPO = "stockpilot-hq/stockpilot";

type Row = typeof feedback.$inferSelect;

/** The ticket body quotes both texts: what was asked and the owner's understanding. */
export function ticketBody(row: Row): string {
  const quote = (s: string) =>
    s
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
  return `Opened by code from the Feedback pane. Ask ${row.id}.\n\n**What was asked**\n\n${quote(row.text)}\n\n**What we understood**\n\n${quote(row.understanding ?? "")}\n`;
}

/** Opens the ask's one ticket. A second call (or a second press) finds the number and opens nothing. */
export async function openTicket(ctx: Ctx, bot: GithubBot, id: string): Promise<number | null> {
  const [row] = await ctx.db.select().from(feedback).where(eq(feedback.id, id)).limit(1);
  if (!row || row.ticket) return row?.ticket ?? null;
  const number = await bot.openIssue({
    repo: TICKET_REPO,
    title: `Feedback: ${row.understanding?.slice(0, 80) ?? row.text.slice(0, 80)}`,
    body: ticketBody(row),
    labels: ["ready-for-agent", "feedback"],
  });
  // Only a still-empty slot is filled, so two racing presses cannot record two numbers.
  await ctx.db
    .update(feedback)
    .set({ ticket: number, updatedAt: istText(ctx.now()) })
    .where(and(eq(feedback.id, id), isNull(feedback.ticket)));
  return number;
}
