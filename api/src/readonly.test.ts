// The database can refuse writes (the free daily limit). A read must never fail because a write did, and sign-in must
// say so plainly instead of answering a bare 500.
import { expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { makeAuthApp, OWNER } from "./auth/testkit";

const WRITE = /^\s*(insert|update|delete|replace|create|drop|alter)\b/i;

/** A database that reads fine and throws on every write, once `refuse` is switched on. */
class RefusingD1 extends SqliteD1 {
  refuse = false;
  // biome-ignore lint/suspicious/noExplicitAny: the wrapper forwards whatever the real statement takes
  prepare(sql: string): any {
    const stmt = super.prepare(sql);
    if (!WRITE.test(sql)) return stmt;
    const fail = () => {
      if (this.refuse) throw new Error("D1_ERROR: daily write limit reached");
    };
    return new Proxy(stmt, {
      get: (target, key, recv) => {
        const v = Reflect.get(target, key, recv);
        if (key === "bind")
          return (...a: unknown[]) => {
            const b = (v as (...x: unknown[]) => unknown).apply(target, a);
            return new Proxy(b as object, {
              get: (bt, bk, br) => {
                const bv = Reflect.get(bt, bk, br);
                if (bk === "run" || bk === "first" || bk === "all" || bk === "raw")
                  return (...x: unknown[]) => {
                    fail();
                    return (bv as (...y: unknown[]) => unknown).apply(bt, x);
                  };
                return typeof bv === "function" ? bv.bind(bt) : bv;
              },
            });
          };
        if (key === "run" || key === "first" || key === "all")
          return (...x: unknown[]) => {
            fail();
            return (v as (...y: unknown[]) => unknown).apply(target, x);
          };
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  }
}

it("POST /login says sign-in is unavailable until 5:30 am when writes are refused", async () => {
  const db = new RefusingD1();
  const t = await makeAuthApp({ db });
  try {
    await t.app.request("/login"); // migrations
    db.refuse = true;
    const res = await t.post("/login", { email: OWNER, next: "/" });
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    const text = await res.text();
    expect(text).toContain("unavailable until 5:30 am");
    expect(text).not.toContain("Internal Server Error");
  } finally {
    t.bridge.restore();
  }
});
