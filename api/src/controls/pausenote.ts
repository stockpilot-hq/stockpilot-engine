// The public face of a pause note. The repo, its Actions logs and `/api/status` are public, so the free-text reason is
// capped and cleaned of control characters; the pause log keeps the whole reason for Admin.
import type { PauseNote } from "@stockpilot/contract";

export const PUBLIC_REASON_MAX = 200;

/** The reason as the public may read it: control characters become spaces, at most 200 characters. */
export const publicReason = (reason: string): string =>
  reason
    .replace(/\p{Cc}+/gu, " ")
    .trim()
    .slice(0, PUBLIC_REASON_MAX);

export const publicNote = (note: PauseNote): PauseNote => ({
  ...note,
  reason: publicReason(note.reason),
});
