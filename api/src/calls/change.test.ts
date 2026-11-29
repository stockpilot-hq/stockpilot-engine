// R29: a call that changed since the one before is marked, and a snooze that ended in the last week says "back".
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

const call = (id: string, symbol: string, day: string, verdict: string, chance: number) =>
  `insert into calls values ('${id}','${symbol}','NSE','${day}','${verdict}',${chance},63,50,0.5,1,2,null,null,null,0,'[]',0,0,'m');`;

it("marks a changed call, and lists stocks back from a snooze for a week", async () => {
  const { app, db } = await makeApp({ now: () => new Date("2026-11-29T05:00:00Z") });
  await app.request("/api/watchlist");
  await db.exec(
    `insert into watchlist (id, kind, name, added_at) values
       ('AAA','stock',null,'2026-11-01T10:00:00+05:30'),('BBB','stock',null,'2026-11-01T10:00:00+05:30');
     ${call("a1", "AAA", "2026-11-21", "Hold", 0.44)}
     ${call("a2", "AAA", "2026-11-28", "Sell", 0.34)}
     ${call("b1", "BBB", "2026-11-21", "Hold", 0.5)}
     ${call("b2", "BBB", "2026-11-28", "Hold", 0.52)}
     insert into not_now (symbol, until, created_at) values
       ('BBB','2026-11-25T10:00:00+05:30','2026-10-26T10:00:00+05:30'),
       ('CCC','2026-11-10T10:00:00+05:30','2026-10-11T10:00:00+05:30'),
       ('DDD','2026-12-20T10:00:00+05:30','2026-11-20T10:00:00+05:30');`,
  );
  const w = (await (await app.request("/api/watchlist")).json()) as {
    items: { id: string; call: { change: { from_verdict: string; verdict: string } | null } }[];
    back_from_snooze: string[];
  };
  const of = (id: string) => w.items.find((i) => i.id === id)?.call.change;
  expect(of("AAA")).toMatchObject({ from_verdict: "Hold", verdict: "Sell" });
  expect(of("BBB")).toBeNull(); // chance moved two points: not a change
  expect(w.back_from_snooze).toEqual(["BBB"]); // CCC ended weeks ago, DDD is still snoozed
});
