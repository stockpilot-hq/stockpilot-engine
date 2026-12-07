// The live-site check (ADR 0021, #400, #512): one "site is up" request to the deployed Worker's sign-in page. A merge deploys the Worker
// and applies migrations and nothing else, so the check reads no data, signs in with no key and writes nothing (no KV, no D1).
// Usage: APP_URL=... node tools/live-check/live-check.mjs

/** Pure: the problems with what the site answered. `status` is the HTTP status, `error` the failure when nothing answered. */
export function siteProblems({ status, error }) {
  if (status === 200) return [];
  return [status ? `the site answered ${status}, not 200` : `the site did not answer: ${error}`];
}

async function main() {
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  if (!base) throw new Error("APP_URL is not set");
  let answer;
  try {
    answer = { status: (await fetch(`${base}/login`, { redirect: "manual" })).status };
  } catch (e) {
    answer = { error: e.message };
  }
  const problems = siteProblems(answer);
  if (problems.length) {
    for (const p of problems) console.error(`LIVE-SITE CHECK FAILED: ${p}`);
    process.exit(1);
  }
  console.log(`live-site check passed: ${base} is up`);
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => {
    console.error(`LIVE-SITE CHECK FAILED: ${e.message}`);
    process.exit(1);
  });
