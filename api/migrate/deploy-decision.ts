// The one deploy decision, used by both deploy paths (promote.yml and deploy-account2.yml): go, skip or fail.
// Flag on: skip. Flag off: go. Flag unreadable, including a reader that crashes: fail. It never counts as "not paused".
// The CLI at the bottom is run by the workflows after `pnpm install`, so the tool exists before it runs; it exits
// non-zero on fail and on any crash, and the shell hides neither.
import { appendFileSync } from "node:fs";

export type Decision = "go" | "skip" | "fail";

/** Pure: only a real boolean is a reading. */
export function decideDeploy(paused: unknown): Decision {
  if (paused === true) return "skip";
  if (paused === false) return "go";
  return "fail";
}

/** Read the flag with `read` (which may throw or reject) and decide. */
export async function decideFromReader(read: () => unknown): Promise<Decision> {
  try {
    return decideDeploy(await read());
  } catch {
    return "fail";
  }
}

/** The pause flag as `/api/status` reports it (read from the controls store, so it answers while the database refuses). */
export const readStatusPause =
  (apiUrl: string, f: typeof fetch = fetch) =>
  async () => {
    let last: unknown;
    for (let i = 0; i < 3; i++) {
      try {
        const res = await f(`${apiUrl.replace(/\/$/, "")}/api/status`);
        if (res.ok) return ((await res.json()) as { paused?: unknown }).paused;
        last = new Error(`status answered ${res.status}`);
      } catch (e) {
        last = e;
      }
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
    throw last;
  };

if (import.meta.url === `file://${process.argv[1]}`) {
  const apiUrl = process.env.API_URL;
  const decision = apiUrl ? await decideFromReader(readStatusPause(apiUrl)) : "fail";
  console.log(`deploy decision: ${decision}`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `decision=${decision}\n`);
  if (decision === "fail") {
    console.error("The pause flag could not be read; the run fails and nothing is uploaded.");
    process.exit(1);
  }
}
