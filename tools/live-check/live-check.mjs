// The live-site check (ADR 0021, #400). Signs in with the bot key, reads the run pointer and the four tab screens at that run, and fails
// when a tab does not answer with data or, after a rerun, the pointer still names the run from before. It then presses Analyse once on a
// fixture stock (#448) and waits for the answer to reach the stock's overlay: the Worker's dispatch, the workflow, the Job and the
// overlay write. A few KV reads for the tabs, then one pointer read every 15 seconds for the overlay (at most 40); no D1 rows.
// Usage: APP_URL=... SP_BOT_KEY=... node tools/live-check/live-check.mjs [--previous-run <run>] [--print-run] [--no-analyse]
export const TABS = ["today", "watchlist", "ideas", "market"];

/** The stock the check presses Analyse on: a fixture, never one the owners hold. */
export const ANALYSE_FIXTURE = "ARTX";
/** This machine's clock may run a little behind the Worker's: an answer stored this close before the press still counts. */
const CLOCK_SLACK_MS = 60_000;
const ANALYSE_WAIT_MS = 9 * 60_000;
const ANALYSE_POLL_MS = 15_000;

/** Pure: the problems with the Analyse press. `press` is the POST's answer, `overlay` the stock's overlay read after it (`{status, body}` or null). */
function analyseProblems({ pressedAt, press, overlay }) {
  const sym = ANALYSE_FIXTURE;
  if (press?.status !== 202)
    return [`Analyse press on ${sym} answered ${press?.status ?? "nothing"}, not 202`];
  const at = Date.parse(overlay?.body?.stored_at ?? "");
  if (overlay?.status !== 200 || !(at >= pressedAt - CLOCK_SLACK_MS))
    return [`Analyse on ${sym} gave no answer in the stock's overlay after the press`];
  if (typeof overlay.body.call !== "string") return [`Analyse overlay of ${sym} holds no call`];
  return [];
}

/** Pure: the run whose address holds screen `name` now. A publish writes only the screens that changed, so the pointer lists where each is (#502). */
export const screenRunOf = (pointer, name) => pointer?.screens?.[name] ?? pointer?.run;

/** Pure: the problems with what production answered. `screens` maps a tab to `{status, body}`; `analyse` is the press, when it was made. */
export function liveProblems({ botKey, pointer, screens, previousRun, analyse }) {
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
  if (analyse) out.push(...analyseProblems(analyse));
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Press Analyse on the fixture stock, then read its overlay until an answer stored after the press arrives or the wait ends. */
async function pressAnalyse(base, get, cookie) {
  const sym = ANALYSE_FIXTURE;
  const pressedAt = Date.now();
  // A cookie-carrying write must come from the site itself: the Worker refuses one with no matching Origin (403 cross_site).
  const r = await fetch(`${base}/api/analyse/${sym}/run`, {
    method: "POST",
    headers: { cookie, origin: new URL(base).origin },
  });
  const press = { status: r.status };
  let overlay = null;
  if (r.status === 202)
    while (Date.now() - pressedAt < ANALYSE_WAIT_MS) {
      await sleep(ANALYSE_POLL_MS);
      overlay = await get(`/api/pointer/overlay/analyse.${sym}`);
      if (analyseProblems({ pressedAt, press, overlay }).length === 0) break;
    }
  return { pressedAt, press, overlay };
}

/** Sign in with the bot key; returns the session cookie and a JSON `get(path)` that sends it. Shared with the production measurement (#415). */
export async function signIn(base, botKey) {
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
  return { cookie, get };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const botKey = process.env.SP_BOT_KEY ?? "";
  if (!base) throw new Error("APP_URL is not set");
  let pointer = null;
  let analyse;
  let cookie;
  let get;
  const screens = {};
  if (botKey.length >= 32) {
    ({ cookie, get } = await signIn(base, botKey));
    const p = await get("/api/pointer/run");
    pointer = p.status === 200 ? p.body : null;
    if (pointer?.run)
      for (const tab of TABS)
        screens[tab] = await get(
          `/api/screen/${encodeURIComponent(screenRunOf(pointer, tab))}/${tab}`,
        );
    if (!args.includes("--print-run") && !args.includes("--no-analyse"))
      analyse = await pressAnalyse(base, get, cookie);
  }
  if (args.includes("--print-run")) {
    console.log(pointer?.run ?? "");
    return;
  }
  const problems = liveProblems({
    botKey,
    pointer,
    screens,
    previousRun: arg("--previous-run"),
    analyse,
  });
  if (problems.length) {
    for (const p of problems) console.error(`LIVE-SITE CHECK FAILED: ${p}`);
    process.exit(1);
  }
  console.log(
    `live-site check passed: every tab answers at run ${pointer.run}${analyse ? `, and Analyse on ${ANALYSE_FIXTURE} reached its overlay` : ""}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => {
    console.error(`LIVE-SITE CHECK FAILED: ${e.message}`);
    process.exit(1);
  });
