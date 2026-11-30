// The one deploy decision, used by both deploy paths (promote.yml and deploy-account2.yml): go, skip or fail.
// Flag on: skip. Flag off: go. Flag unreadable, including a reader that crashes: fail. It never counts as "not paused".
// The CLI at the bottom is run by the workflows after `pnpm install`, so the tool exists before it runs; it exits
// non-zero on fail and on any crash, and the shell hides neither.
import { appendFileSync } from "node:fs";
import type { PauseNote } from "@stockpilot/contract";
import { publicReason } from "../src/controls/pausenote";
import { fetchStatus } from "./status";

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
    for (let i = 0; i < 3; i++) {
      const s = await fetchStatus(apiUrl, f);
      if (s) return s.paused;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
    throw new Error("status did not answer");
  };

/** What a deploy skipped by the pause says: a title and one line naming who paused, when and why (from the pause log). */
export function skipNotice(note: PauseNote | undefined): { title: string; line: string } {
  const title = "Deploy skipped: releases are paused";
  const line = note
    ? `Deploy skipped: releases paused by ${note.actor} at ${note.at}: ${publicReason(note.reason)}`
    : `${title} (the pause log has no entry)`;
  return { title, line };
}

// GitHub reads a workflow command from one log line, so text that rides in it is escaped (the runner's own rules).
const escapeData = (s: string) =>
  s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** A GitHub warning annotation (amber, not a failure) for the notice. */
export const skipAnnotation = (n: { title: string; line: string }) =>
  `::warning title=${escapeProperty(n.title)}::${escapeData(n.line)}`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const apiUrl = process.env.API_URL;
  const decision = apiUrl ? await decideFromReader(readStatusPause(apiUrl)) : "fail";
  console.log(`deploy decision: ${decision}`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `decision=${decision}\n`);
  if (decision === "skip" && apiUrl) {
    // One more read for the pause log; best effort, a skip is a skip with or without the names.
    const note = (await fetchStatus(apiUrl))?.pause;
    const n = skipNotice(note);
    console.log(skipAnnotation(n));
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${n.line}\n`);
  }
  if (decision === "fail") {
    console.error("The pause flag could not be read; the run fails and nothing is uploaded.");
    process.exit(1);
  }
}
