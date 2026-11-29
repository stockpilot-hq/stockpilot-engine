// R38: a `delivery: file` dataset (screen) keeps its file in the database and serves it at /data/<name>, so no release
// upload is needed. Only the newest two files of a dataset are kept.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

function file(tag: string) {
  const body = JSON.stringify({
    as_of: "2026-11-29",
    rows: [{ symbol: tag, exchange: "NSE", rank: 1, excluded: null }],
  });
  const sha = createHash("sha256").update(body).digest("hex");
  return {
    name: `screen.${sha.slice(0, 12)}.json`,
    sha256: sha,
    body,
    gz_b64: gzipSync(body).toString("base64"),
  };
}

it("stores the screen file, serves it gzip with year-long caching, and keeps the newest two", async () => {
  let minute = 0;
  const t = await makeApp({ now: () => new Date(Date.UTC(2026, 10, 29, 17, minute)) });
  await t.app.request("/api/ping");
  const names: string[] = [];
  for (const id of ["a", "b", "c"]) {
    minute += 1;
    const f = file(id);
    names.push(f.name);
    const put = await t.signed("POST", "/api/publish/file", {
      dataset: "screen",
      name: f.name,
      sha256: f.sha256,
      run_id: `screen-${id}`,
      gz_b64: f.gz_b64,
    });
    expect(put.status).toBe(200);
  }
  const res = await t.app.request(`/data/${names[2]}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-encoding")).toBe("gzip");
  expect(res.headers.get("cache-control")).toContain("immutable");
  expect((await t.app.request(`/data/${names[0]}`)).status).toBe(404);
});

it("refuses a wrong hash, a wrong name, a rows dataset and an unknown dataset", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-29T17:00:00Z") });
  await t.app.request("/api/ping");
  const f = file("a");
  const post = (b: Record<string, unknown>) =>
    t.signed("POST", "/api/publish/file", { dataset: "screen", run_id: "r", ...b });
  expect((await post({ name: f.name, sha256: f.sha256, gz_b64: file("z").gz_b64 })).status).toBe(
    400,
  );
  expect(
    (await post({ name: "screen.000000000000.json", sha256: f.sha256, gz_b64: f.gz_b64 })).status,
  ).toBe(400);
  expect(
    (await post({ dataset: "facts", name: f.name, sha256: f.sha256, gz_b64: f.gz_b64 })).status,
  ).toBe(422);
  expect(
    (await post({ dataset: "nope", name: f.name, sha256: f.sha256, gz_b64: f.gz_b64 })).status,
  ).toBe(403);
});
