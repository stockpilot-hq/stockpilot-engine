// Feedback: a note is stored as Received at once, and the owner's review moves it through the steps the page shows.
import type { FeedbackList } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

const json = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

it("a sent note shows as Received at once", async () => {
  const { app } = await makeApp();
  const sent = await app.request("/api/feedback", json({ text: "Make the numbers bigger" }));
  expect(sent.status).toBe(200);
  expect(await sent.json()).toMatchObject({ text: "Make the numbers bigger", status: "received" });
  const list = (await (await app.request("/api/feedback")).json()) as FeedbackList;
  expect(list.asks).toMatchObject([{ text: "Make the numbers bigger", status: "received" }]);
});

it("the review route moves a note through its steps and the list shows each", async () => {
  const { app } = await makeApp();
  const { id } = (await (
    await app.request("/api/feedback", json({ text: "Show X first" }))
  ).json()) as {
    id: string;
  };
  const review = (decision: string) =>
    app.request(`/api/feedback/${id}/review`, json({ understanding: "Put X first", decision }));
  const statusNow = async () =>
    ((await (await app.request("/api/feedback")).json()) as FeedbackList).asks[0]?.status;

  expect((await review("reviewed")).status).toBe(200);
  expect(await statusNow()).toBe("reviewed");
  const asked = ((await (await app.request("/api/feedback")).json()) as FeedbackList).asks[0];
  expect(asked?.understanding).toBe("Put X first");

  expect((await review("not_planned")).status).toBe(200);
  expect(await statusNow()).toBe("not_planned");
});

it("an unknown note cannot be reviewed", async () => {
  const { app } = await makeApp();
  const res = await app.request(
    "/api/feedback/nope/review",
    json({ understanding: "x", decision: "reviewed" }),
  );
  expect(res.status).toBe(404);
});
