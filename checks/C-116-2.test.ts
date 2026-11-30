// C-116-2: a button Job is dispatched at once, when it is pressed. Nothing dispatches on a timer (v3.2, #297).
import { expect, it } from "vitest";
import { scheduleApp } from "../api/src/schedule/testkit";

const IST = (hhmm: string, day = "2026-11-26") => new Date(`${day}T${hhmm}:00+05:30`);

it("C-116-2 a press dispatches the Job the moment it is pressed", async () => {
  const t = await scheduleApp({ now: () => IST("10:00") });
  const res = await t.press({ kind: "analyse", subject: "ABC" });
  expect(res.status).toBe(200);
  expect(t.github.dispatched).toHaveLength(1);
  expect(t.github.dispatched[0]?.inputs).toMatchObject({
    kind: "analyse",
    subject: "ABC",
    day: "2026-11-26",
  });
  expect(await res.json()).toMatchObject({ key: "analyse|ABC|2026-11-26", status: "queued" });
});

it("C-116-2 a second press of the same Job is refused and dispatches nothing more", async () => {
  const t = await scheduleApp({ now: () => IST("10:00") });
  await t.press({ kind: "analyse", subject: "ABC" });
  expect((await t.press({ kind: "analyse", subject: "ABC" })).status).toBe(409);
  expect(t.github.dispatched).toHaveLength(1);
  expect((await t.press({ kind: "analyse", subject: "XYZ" })).status).toBe(200);
});

it("C-116-2 a press while GitHub refuses is answered 502 and the person presses again", async () => {
  const t = await scheduleApp({ now: () => IST("10:00"), failDispatch: () => true });
  expect((await t.press({ kind: "analyse", subject: "ABC" })).status).toBe(502);
});

it("C-116-2 a press needs a signed-in person, and a paused kind refuses", async () => {
  const t = await scheduleApp({ now: () => IST("10:00"), env: { SP_ENV: "prod" } });
  expect((await t.press({ kind: "analyse", subject: "ABC" })).status).toBe(401);
  const u = await scheduleApp({ now: () => IST("10:00") });
  await u.db.prepare("insert into job_pauses (kind, paused_at) values ('analyse', 'x')").run();
  expect((await u.press({ kind: "analyse", subject: "ABC" })).status).toBe(423);
});

it("C-116-2 a documents Refresh is dispatched to the private repo", async () => {
  const t = await scheduleApp({ now: () => IST("10:00") });
  expect((await t.press({ kind: "documents", subject: "drive" })).status).toBe(200);
  expect(t.github.dispatched[0]).toMatchObject({
    repo: "stockpilot-hq/stockpilot",
    workflow: "documents.yml",
  });
});
