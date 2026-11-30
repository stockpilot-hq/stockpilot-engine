// One read of the App's `/api/status`, shared by the deploy decision (the pause flag) and the promote steps (the live
// version and the smoke check). The status answers from the controls store, so it works while the database refuses.

import type { PauseNote } from "@stockpilot/contract";

export type Status = {
  version?: string;
  paused?: boolean;
  db?: string;
  pause?: PauseNote;
};

/** One GET of `/api/status`; null when it did not answer, answered an error, or answered something that is not JSON. */
export async function fetchStatus(apiUrl: string, f: typeof fetch = fetch): Promise<Status | null> {
  try {
    const res = await f(`${apiUrl.replace(/\/$/, "")}/api/status`);
    return res.ok ? ((await res.json()) as Status) : null;
  } catch {
    return null;
  }
}
