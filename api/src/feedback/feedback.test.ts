// Feedback: a note is stored as Received at once, and the owner's review moves it through the steps the page shows.
import type { FeedbackList } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { FATHER, makeAuthApp, OWNER } from "../auth/testkit";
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

// Archive, Restore and Delete: the owner tidies the list; the list tells each ask's archived state.
const mine = async (app: { request: (p: string) => Response | Promise<Response> }) =>
  ((await (await app.request("/api/feedback")).json()) as FeedbackList).asks;

it("Archive and Restore move an ask between the tabs and keep its history", async () => {
  const { app } = await makeApp();
  const sent = await app.request("/api/feedback", json({ text: "Show X first" }));
  const { id } = (await sent.json()) as { id: string };
  expect((await mine(app))[0]).toMatchObject({ id, archived: false });

  expect((await app.request(`/api/feedback/${id}/archive`, { method: "POST" })).status).toBe(200);
  expect((await mine(app))[0]).toMatchObject({ id, archived: true, status: "received" });

  expect((await app.request(`/api/feedback/${id}/restore`, { method: "POST" })).status).toBe(200);
  expect((await mine(app))[0]).toMatchObject({ id, archived: false });
});

it("Delete removes the ask for the owner and 404s on an unknown one", async () => {
  const { app } = await makeApp();
  const { id } = (await (await app.request("/api/feedback", json({ text: "Gone" }))).json()) as {
    id: string;
  };
  expect((await app.request(`/api/feedback/${id}`, { method: "DELETE" })).status).toBe(200);
  expect(await mine(app)).toEqual([]);
  expect((await app.request(`/api/feedback/${id}`, { method: "DELETE" })).status).toBe(404);
  expect((await app.request("/api/feedback/nope/archive", { method: "POST" })).status).toBe(404);
});

it("Archive, Restore and Delete are the owner's: the father gets 403, a stranger 401", async () => {
  const t = await makeAuthApp();
  const owner = await t.signIn(OWNER);
  const father = await t.signIn(FATHER);
  const asOwner = { cookie: owner?.cookie ?? "", origin: "http://localhost" };
  const posted = await t.app.request("/api/feedback", {
    method: "POST",
    headers: { ...asOwner, "content-type": "application/json" },
    body: JSON.stringify({ text: "Keep me" }),
  });
  const { id } = (await posted.json()) as { id: string };
  const asFather = { cookie: father?.cookie ?? "", origin: "http://localhost" };
  for (const [method, path] of [
    ["POST", `/api/feedback/${id}/archive`],
    ["POST", `/api/feedback/${id}/restore`],
    ["DELETE", `/api/feedback/${id}`],
  ] as const) {
    expect((await t.app.request(path, { method, headers: asFather })).status).toBe(403);
    expect((await t.app.request(path, { method })).status).toBe(401);
  }
  const list = await t.app.request("/api/feedback", { headers: asOwner });
  expect(((await list.json()) as FeedbackList).asks).toMatchObject([{ id, archived: false }]);
});
