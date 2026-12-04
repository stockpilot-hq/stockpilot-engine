// The storage measurement's probe (ADR 0019, ticket #330 step 1): a 100 KB JSON stored and read through `caches.default`
// keyed by URL. `.github/workflows/measure.yml` calls it on the preview Worker. Removed once the ADR holds the numbers.
import { Hono } from "hono";

const BODY = JSON.stringify({ filler: "x".repeat(100_000) });

export function probeApp(
  cache:
    | {
        match(k: string): Promise<Response | undefined>;
        put(k: string, r: Response): Promise<void>;
      }
    | undefined,
) {
  const app = new Hono();
  app.get("/api/_probe/cache", async (c) => {
    const key = c.req.url.split("?")[0] as string;
    const kept = await cache?.match(key);
    if (kept) return kept;
    const res = new Response(BODY, {
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=60, s-maxage=60",
      },
    });
    await cache?.put(key, res.clone());
    return res;
  });
  return app;
}
