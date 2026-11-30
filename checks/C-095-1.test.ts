// C-095-1, C-169-2: Reviewed opens one ticket quoting both texts, by the bot, by code. (The status following the ticket
// and the 24-hour nudge were Worker duties; they are gone with the duties, v3.2 #297.)

import { expect, it } from "vitest";
import { fakeGithub } from "../adapters/src/github";
import { openTicket, TICKET_REPO } from "../api/src/feedback/feedback";
import { ctxFor, makeApp } from "../api/src/testkit";

async function world(now: () => Date) {
  const t = await makeApp({ now });
  await t.app.request("/api/ping"); // first request applies the migrations
  const ctx = ctxFor(t.db, now);
  const bot = fakeGithub();
  const ask = async (id: string, at: string, over: Record<string, string> = {}) => {
    const r = {
      id,
      text: `text of ${id}`,
      status: "received",
      created_at: at,
      updated_at: at,
      understanding: null,
      ...over,
    };
    await t.db
      .prepare(
        "insert into feedback (id,text,status,created_at,updated_at,understanding) values (?,?,?,?,?,?)",
      )
      .bind(r.id, r.text, r.status, r.created_at, r.updated_at, r.understanding)
      .run();
  };
  return { ctx, bot, ask };
}
const T0 = () => new Date("2026-11-27T10:00:00Z");

it("C-095-1 Reviewed creates one issue quoting both texts", async () => {
  const { ctx, bot, ask } = await world(T0);
  await ask("a1", "2026-11-27T15:00:00+05:30", {
    understanding: "what we understood",
    status: "reviewed",
  });
  const n1 = await openTicket(ctx, bot, "a1");
  const n2 = await openTicket(ctx, bot, "a1");
  expect(n1).toBe(n2);
  expect(bot.issues).toHaveLength(1);
  const [issue] = bot.issues;
  expect(issue?.repo).toBe(TICKET_REPO);
  expect(issue?.labels).toContain("ready-for-agent");
  expect(issue?.body).toContain("text of a1");
  expect(issue?.body).toContain("what we understood");
});

it("C-169-2 feedback tickets are opened through the bot client only", async () => {
  const { ctx, bot, ask } = await world(T0);
  await ask("a3", "2026-11-26T09:00:00+05:30", { understanding: "u", status: "reviewed" });
  await openTicket(ctx, bot, "a3");
  expect(bot.issues.length).toBeGreaterThan(0);
});
