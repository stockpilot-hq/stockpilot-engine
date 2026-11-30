// Controls live in KV (brief D3, D9): the release pause, the flags and each Job's health. A database outage can then
// still deploy, roll back and show a banner. The D1 `flags` table is kept as a copy for one release (D10): every write
// goes to both, and a read falls back to the copy while KV holds nothing yet (or is not bound, as on Node and in tests
// that do not ask for it).
import {
  CONTROL_KEYS,
  type JobHealth,
  JobHealth as JobHealthSchema,
  PAUSE_RELEASES,
  type PauseLogEntry,
  PauseLogEntry as PauseLogEntrySchema,
  RELEASE_PAUSE_ON,
} from "@stockpilot/contract";
import { type Ctx, istText } from "../app";
import { noteHealthPut } from "../publish/partkv";

/** The two calls of a Workers KV namespace that the controls use; a `Map`-backed one stands in elsewhere. */
export type KvLike = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
};
export const memoryKv = (): KvLike => {
  const m = new Map<string, string>();
  return {
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => void m.set(k, v),
  };
};

type Where = Pick<Ctx, "d1" | "env" | "now">;
export const kvOf = (c: Pick<Ctx, "env">): KvLike | undefined =>
  (c.env as { CONTROLS?: KvLike }).CONTROLS;

const FLAGS_KEY = `${CONTROL_KEYS.flagPrefix}all`;

type FlagMap = Record<string, boolean>;
const parseFlags = (raw: string | null): FlagMap | null => {
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as FlagMap) : null;
  } catch {
    return null;
  }
};

async function d1Flags(c: Where): Promise<FlagMap> {
  const r = (await c.d1.prepare("select key, enabled from flags").all()) as {
    results: { key: string; enabled: number }[];
  };
  return Object.fromEntries(r.results.map((x) => [x.key, x.enabled === 1]));
}

/** The pause has a key of its own (CONTROL_KEYS.releasePause): the watcher's pause and an owner's flag toggle must not share a read-modify-write. */
const pauseFromKv = async (kv: KvLike): Promise<boolean | null> => {
  try {
    const v = await kv.get(CONTROL_KEYS.releasePause);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
};

/** Every flag. KV answers when it holds the map; otherwise the D1 copy does. A KV failure also falls back to the copy. */
export async function getFlags(c: Where): Promise<FlagMap> {
  const kv = kvOf(c);
  let flags: FlagMap | null = null;
  if (kv) {
    try {
      flags = parseFlags(await kv.get(FLAGS_KEY));
    } catch {
      // KV unreachable: the copy answers
    }
  }
  if (!flags) {
    try {
      flags = await d1Flags(c);
    } catch (e) {
      if (!kv) throw e; // with KV bound, a database outage still answers the pause
      flags = {};
    }
  }
  if (!RELEASE_PAUSE_ON) return { ...flags, [PAUSE_RELEASES]: false };
  const pause = kv ? await pauseFromKv(kv) : null;
  return pause === null ? flags : { ...flags, [PAUSE_RELEASES]: pause };
}

/** KV first (it must work with the database down, brief D9); the D1 copy is best effort. Throws only if both fail. */
export async function setFlag(c: Where, key: string, enabled: boolean): Promise<void> {
  const at = istText(c.now());
  const kv = kvOf(c);
  let kvOk = false;
  if (kv) {
    try {
      if (key === PAUSE_RELEASES) await kv.put(CONTROL_KEYS.releasePause, enabled ? "1" : "0");
      else {
        // Start from the copy when KV holds no map yet, so the first write does not drop the other flags.
        const current = parseFlags(await kv.get(FLAGS_KEY)) ?? (await d1Flags(c));
        await kv.put(FLAGS_KEY, JSON.stringify({ ...current, [key]: enabled }));
      }
      kvOk = true;
    } catch {
      // fall through to the copy
    }
  }
  try {
    await c.d1
      .prepare(
        "insert into flags (key, enabled, updated_at) values (?, ?, ?) on conflict(key) do update set enabled = excluded.enabled, updated_at = excluded.updated_at",
      )
      .bind(key, enabled ? 1 : 0, at)
      .run();
  } catch (e) {
    if (!kvOk) throw e;
  }
}

/**
 * The once-only claim on a rollback of `version`, kept in KV so it holds while the database refuses. True when this call
 * made the claim (or there is no KV to hold one); false when it was already made. KV has no atomic put-if-absent, so two
 * calls in the same instant can both pass; the D1 claim in `rollBack` closes that when the database answers.
 */
export async function claimRollback(c: Where, version: string): Promise<boolean> {
  const kv = kvOf(c);
  if (!kv) return true;
  const key = `${CONTROL_KEYS.rollbackPrefix}${version}`;
  try {
    if ((await kv.get(key)) !== null) return false;
    await kv.put(key, istText(c.now()));
  } catch {
    // KV unreadable: go on, the D1 claim still stands
  }
  return true;
}

export const isReleasePaused = async (c: Where): Promise<boolean> =>
  RELEASE_PAUSE_ON && (await getFlags(c))[PAUSE_RELEASES] === true;
export const setReleasePause = (c: Where, paused: boolean) => setFlag(c, PAUSE_RELEASES, paused);

/** A Job's own result, written when it ends (spec 194 D16). Held in KV only: a database outage must not hide it. */
export async function writeHealth(c: Where, job: string, h: JobHealth): Promise<void> {
  const kv = kvOf(c);
  if (!kv) throw new Error("controls store (KV) is not bound");
  await kv.put(`${CONTROL_KEYS.healthPrefix}${job}`, JSON.stringify(JobHealthSchema.parse(h)));
  await noteHealthPut(c); // the health put shares the day's KV put budget with the Part copies (#256)
}
export async function readHealth(c: Where, job: string): Promise<JobHealth | null> {
  const raw = await kvOf(c)?.get(`${CONTROL_KEYS.healthPrefix}${job}`);
  if (!raw) return null;
  const p = JobHealthSchema.safeParse(JSON.parse(raw));
  return p.success ? p.data : null;
}

const PAUSE_LOG_KEEP = 20;

/** The last changes of the release pause, newest first. Held in KV so it reads with the database down. */
export async function readPauseLog(c: Pick<Ctx, "env">): Promise<PauseLogEntry[]> {
  try {
    const raw = await kvOf(c)?.get(CONTROL_KEYS.pauseLog);
    if (!raw) return [];
    const p = PauseLogEntrySchema.array().safeParse(JSON.parse(raw));
    return p.success ? p.data : [];
  } catch {
    return [];
  }
}

/** The public face of a pause log actor: a role, never a name. The repo and its Actions logs are public, so a
 * signed-in person (the Admin switch logs their name) reads as "owner"; the full actor stays in the log for Admin. */
export const pauseRole = (actor: string): "agent" | "bench" | "watcher" | "owner" =>
  actor === "agent" || actor === "bench" || actor === "watcher" ? actor : "owner";

const BENCH_CLAIM = "paused_releases";

/** Does the bench's claim on the pause stand (it set the pause that is on)? False when unreadable: then it lifts nothing. */
export async function hasBenchClaim(c: Pick<Ctx, "d1">): Promise<boolean> {
  try {
    const r = (await c.d1
      .prepare("select value from bench_state where key = ?")
      .bind(BENCH_CLAIM)
      .first()) as { value: string } | null;
    return r?.value === "1";
  } catch {
    return false;
  }
}

/** Record that the bench set the pause (or that it no longer owns it). Best effort: without the claim the bench lifts nothing. */
export async function setBenchClaim(c: Pick<Ctx, "d1">, on: boolean): Promise<void> {
  try {
    await c.d1
      .prepare("insert or replace into bench_state (key, value) values (?, ?)")
      .bind(BENCH_CLAIM, on ? "1" : "0")
      .run();
  } catch {
    // the database refuses or the table is not there yet
  }
}

/**
 * Set or clear the release pause and record who, when and why: the one path for the owner's switch, the agents' door,
 * the watcher and the bench. A change clears the bench's claim (the bench takes it again after its own change).
 * Returns true when the pause flipped. When it already stood as asked nothing is written or logged, so repeated
 * reports (a red bench every run) cannot flood the log or disturb the bench's claim.
 * The record is best effort once the pause itself is written; a missing store keeps the log empty.
 */
export async function changeReleasePause(
  c: Where,
  change: { paused: boolean; actor: string; reason: string },
): Promise<boolean> {
  if (!RELEASE_PAUSE_ON) return false;
  if ((await isReleasePaused(c)) === change.paused) return false;
  await setReleasePause(c, change.paused);
  await setBenchClaim(c, false);
  const kv = kvOf(c);
  if (!kv) return true;
  const entry: PauseLogEntry = {
    paused: change.paused,
    actor: change.actor,
    at: istText(c.now()),
    reason: change.reason,
  };
  try {
    const log = [entry, ...(await readPauseLog(c))].slice(0, PAUSE_LOG_KEEP);
    await kv.put(CONTROL_KEYS.pauseLog, JSON.stringify(log));
  } catch {
    // the pause is set; the log line is lost
  }
  return true;
}

/** A flag write by a named actor. The release pause goes through `changeReleasePause` (log, claim); other flags are plain. */
export async function writeFlag(
  c: Where,
  key: string,
  enabled: boolean,
  who: { actor: string; reason: string },
): Promise<void> {
  if (key === PAUSE_RELEASES) await changeReleasePause(c, { paused: enabled, ...who });
  else await setFlag(c, key, enabled);
}

/** Remember a pause-door nonce. False when it was seen already. KV has no put-if-absent, so two calls in the same instant can both pass. */
export async function claimPauseNonce(
  c: Where,
  nonce: string,
  ttlSeconds: number,
): Promise<boolean> {
  const kv = kvOf(c);
  if (!kv) throw new Error("controls store (KV) is not bound");
  const key = `${CONTROL_KEYS.pauseNoncePrefix}${nonce}`;
  if ((await kv.get(key)) !== null) return false;
  await kv.put(key, istText(c.now()), { expirationTtl: ttlSeconds });
  return true;
}
