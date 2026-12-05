// The live-site check (ADR 0021, #400). Signs in with the bot key, reads the run pointer and the four tab screens at that run, and fails
// when a tab does not answer with data or, after a rerun, the pointer still names the run from before. At most six KV reads, no D1 rows.
// Usage: APP_URL=... SP_BOT_KEY=... node tools/live-check/live-check.mjs [--previous-run <run>] [--print-run]
export const TABS = ["today", "watchlist", "ideas", "market"];

/** Pure: the problems with what production answered. `screens` maps a tab to `{status, body}`. */
export function liveProblems({ botKey, pointer, screens, previousRun }) {
  if (!botKey || botKey.length < 32)
    return [
      "SP_BOT_KEY is missing or shorter than 32 characters: add it as a secret of the account2 environment (the Worker already has it)",
    ];
  if (!pointer?.run) return ["the run pointer is missing: no run has been published"];
  const out = [];
  if (previousRun && pointer.run === previousRun)
    out.push(
      `the pointer still names the old run ${previousRun}: the morning group did not publish a new run`,
    );
  for (const tab of TABS) {
    const s = screens[tab];
    if (!s || s.status !== 200)
      out.push(`tab ${tab} answered ${s?.status ?? "nothing"} at run ${pointer.run}`);
    else if (!s.body || Object.keys(s.body).length === 0)
      out.push(`tab ${tab} holds no data at run ${pointer.run}`);
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const botKey = process.env.SP_BOT_KEY ?? "";
  if (!base) throw new Error("APP_URL is not set");
  let pointer = null;
  const screens = {};
  if (botKey.length >= 32) {
    const login = await fetch(`${base}/login/bot`, {
      method: "POST",
      headers: { authorization: `Bearer ${botKey}` },
    });
    if (!login.ok) throw new Error(`bot sign-in answered ${login.status}`);
    const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    const get = async (path) => {
      const r = await fetch(`${base}${path}`, { headers: { cookie } });
      return { status: r.status, body: r.ok ? await r.json().catch(() => null) : null };
    };
    const p = await get("/api/pointer/run");
    pointer = p.status === 200 ? p.body : null;
    if (pointer?.run)
      for (const tab of TABS)
        screens[tab] = await get(`/api/screen/${encodeURIComponent(pointer.run)}/${tab}`);
  }
  if (args.includes("--print-run")) {
    console.log(pointer?.run ?? "");
    return;
  }
  const problems = liveProblems({ botKey, pointer, screens, previousRun: arg("--previous-run") });
  if (problems.length) {
    for (const p of problems) console.error(`LIVE-SITE CHECK FAILED: ${p}`);
    process.exit(1);
  }
  console.log(`live-site check passed: every tab answers at run ${pointer.run}`);
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => {
    console.error(`LIVE-SITE CHECK FAILED: ${e.message}`);
    process.exit(1);
  });
